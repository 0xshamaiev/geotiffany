import { isTypedFloatArray, isTypedIntArray, isTypedUintArray } from '../binary/utils.js';
import type { TypedArray } from '../types.js';
import { populateGeoKeyDirectory, resolveWriterTagCode } from './geokeys.js';
import { encodeImage } from './ifd-encoder.js';

/**
 * Metadata tags and GeoKey shorthands accepted by {@link writeGeotiff} and `writeArrayBuffer`.
 */
export interface GeotiffWriterMetadata {
  ImageWidth?: number | number[];
  ImageLength?: number | number[];
  /** Shorthand alias for `ImageWidth` when writing flattened pixel arrays. */
  width?: number;
  /** Shorthand alias for `ImageLength` when writing flattened pixel arrays. */
  height?: number;
  BitsPerSample?: number | number[];
  Compression?: number | number[];
  PlanarConfiguration?: number | number[];
  ExtraSamples?: number | number[];
  PhotometricInterpretation?: number | number[];
  SamplesPerPixel?: number | number[];
  StripByteCounts?: number | number[];
  ModelPixelScale?: number[];
  ModelTransformation?: number[];
  ModelTiepoint?: number[];
  GeoKeyDirectory?: number[];
  GeoAsciiParams?: string | string[];
  GeoDoubleParams?: number[];
  Orientation?: number | number[];
  ResolutionUnit?: number | number[];
  XPosition?: number | number[];
  YPosition?: number | number[];
  RowsPerStrip?: number | number[];
  SampleFormat?: number[];
  TileWidth?: number | number[];
  TileLength?: number | number[];
  TileOffsets?: number[];
  TileByteCounts?: number | number[];
  GDAL_METADATA?: string;
  GDAL_NODATA?: string;
  GeographicTypeGeoKey?: number | number[];
  ProjectedCSTypeGeoKey?: number | number[];
  GeogCitationGeoKey?: string;
  GTCitationGeoKey?: string;
  GTModelTypeGeoKey?: number | number[];
  GTRasterTypeGeoKey?: number | number[];
  [key: string]: unknown;
}

const ARRAY_META_FIELDS = [
  'Compression',
  'ExtraSamples',
  'GeographicTypeGeoKey',
  'GTModelTypeGeoKey',
  'GTRasterTypeGeoKey',
  'ImageLength',
  'ImageWidth',
  'Orientation',
  'PhotometricInterpretation',
  'ProjectedCSTypeGeoKey',
  'PlanarConfiguration',
  'ResolutionUnit',
  'SamplesPerPixel',
  'XPosition',
  'YPosition',
  'TileWidth',
  'TileLength',
] as const;

function wrapArray<T>(input: T | T[]): T[] {
  return Array.isArray(input) ? input : [input];
}

function normalizeInputPixels(
  data: number[] | number[][][] | TypedArray,
  metadata: GeotiffWriterMetadata,
): { values: number[] | TypedArray; width: number; height: number; numBands: number } {
  if (typeof data[0] === 'number' || typeof data[0] === 'bigint') {
    const flat = data as number[] | TypedArray;
    const height = metadata.height || metadata.ImageLength;
    if (height === undefined || typeof height !== 'number') {
      throw new Error('height is required to be a number in metadata if data is a flat array');
    }
    const width = metadata.width || metadata.ImageWidth;
    if (width === undefined || typeof width !== 'number') {
      throw new Error('width is required to be a number in metadata if data is a flat array');
    }
    const numBands = metadata.SamplesPerPixel
      ? (metadata.SamplesPerPixel as number)
      : flat.length / (height * width);
    return { values: flat, width, height, numBands };
  }

  const array3d = data as number[][][];
  const numBands = metadata.SamplesPerPixel ? (metadata.SamplesPerPixel as number) : array3d.length;
  const height = array3d[0].length;
  const width = array3d[0][0].length;
  const values: number[] = [];
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      for (let band = 0; band < numBands; band++) {
        values.push(array3d[band][row][col]);
      }
    }
  }
  return { values, width, height, numBands };
}

function convertMetadataToTagIds(input: Record<string, unknown>): Record<number, unknown> {
  const result: Record<number, unknown> = {};
  for (const key of Object.keys(input)) {
    if (key === 'StripOffsets') {
      continue;
    }
    const code = resolveWriterTagCode(key);
    if (!code) {
      console.error(key, 'is not a known TIFF tag or GeoKey');
    }
    result[code] = input[key];
  }
  return result;
}

/**
 * Serializes pixel data and GeoTIFF metadata into an uncompressed Classic TIFF `ArrayBuffer`.
 *
 * @remarks
 * Does not mutate the caller-provided `metadata` object. Applies sensible WGS 84 georeferencing
 * and baseline TIFF defaults for any omitted tags.
 *
 * @param data - Flattened interleaved pixel array (`number[]` or `TypedArray`) or 3D `[band][row][col]` array.
 * @param metadata - TIFF tags and GeoKey properties describing the image.
 * @returns Encoded GeoTIFF `ArrayBuffer`.
 */
export function writeGeotiff(
  data: number[] | number[][][] | TypedArray,
  metadata: GeotiffWriterMetadata,
): ArrayBuffer {
  const finalMetadata: GeotiffWriterMetadata = { ...metadata };
  const isTiled = finalMetadata.TileByteCounts !== undefined;
  const { values, width, height, numBands } = normalizeInputPixels(data, finalMetadata);

  finalMetadata.ImageLength = height;
  delete finalMetadata.height;
  finalMetadata.ImageWidth = width;
  delete finalMetadata.width;

  if (isTiled) {
    if (finalMetadata.SamplesPerPixel === undefined) {
      throw new Error('SamplesPerPixel must be specified when writing tiled images');
    }
    if (finalMetadata.TileWidth === undefined || finalMetadata.TileLength === undefined) {
      throw new Error('Both TileWidth and TileLength must be specified when writing tiled images');
    }
  }

  if (!finalMetadata.BitsPerSample) {
    const bitsPerSample = ArrayBuffer.isView(values)
      ? 8 * (values as TypedArray).BYTES_PER_ELEMENT
      : 8;
    finalMetadata.BitsPerSample = Array.from({ length: numBands }, () => bitsPerSample);
  }

  finalMetadata.Compression ??= 1;
  finalMetadata.PlanarConfiguration ??= 1;
  finalMetadata.ExtraSamples ??= 0;

  if (!finalMetadata.PhotometricInterpretation) {
    if (!Array.isArray(finalMetadata.BitsPerSample)) {
      throw new Error(
        'BitsPerSample must be an array when PhotometricInterpretation is not provided',
      );
    }
    finalMetadata.PhotometricInterpretation = finalMetadata.BitsPerSample.length === 3 ? 2 : 1;
  }

  finalMetadata.SamplesPerPixel ??= [numBands];

  if (!finalMetadata.StripByteCounts && !isTiled) {
    const elementSize = ArrayBuffer.isView(values) ? (values as TypedArray).BYTES_PER_ELEMENT : 8;
    finalMetadata.StripByteCounts = [numBands * elementSize * height * width];
  }

  if (!finalMetadata.ModelPixelScale && !finalMetadata.ModelTransformation) {
    finalMetadata.ModelPixelScale = [360 / width, 180 / height, 0];
  }

  if (!finalMetadata.SampleFormat) {
    let sampleFormat = 1;
    if (isTypedFloatArray(values)) {
      sampleFormat = 3;
    } else if (isTypedIntArray(values)) {
      sampleFormat = 2;
    } else if (isTypedUintArray(values)) {
      sampleFormat = 1;
    }
    finalMetadata.SampleFormat = Array.from({ length: numBands }, () => sampleFormat);
  }

  if (
    !Object.hasOwn(finalMetadata, 'GeographicTypeGeoKey') &&
    !Object.hasOwn(finalMetadata, 'ProjectedCSTypeGeoKey')
  ) {
    finalMetadata.GeographicTypeGeoKey = 4326;
    if (!finalMetadata.ModelTransformation && !finalMetadata.ModelTiepoint) {
      finalMetadata.ModelTiepoint = [0, 0, 0, -180, 90, 0];
    }
    finalMetadata.GeogCitationGeoKey = 'WGS 84';
    finalMetadata.GTModelTypeGeoKey = 2;
  }

  populateGeoKeyDirectory(finalMetadata);

  for (const name of ARRAY_META_FIELDS) {
    if (finalMetadata[name]) {
      finalMetadata[name] = wrapArray(finalMetadata[name] as number | number[]);
    }
  }

  if (isTiled) {
    finalMetadata.TileByteCounts = wrapArray(finalMetadata.TileByteCounts as number | number[]);
  } else if (finalMetadata.RowsPerStrip) {
    finalMetadata.RowsPerStrip = wrapArray(finalMetadata.RowsPerStrip);
  }

  return encodeImage(values, width, height, convertMetadataToTagIds(finalMetadata));
}
