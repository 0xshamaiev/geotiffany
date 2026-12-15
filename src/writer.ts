/*
  Some parts of this file are based on UTIF.js,
  which was released under the MIT License.
  You can view that here:
  https://github.com/photopea/UTIF.js/blob/master/LICENSE
*/
import {
  type FieldTypeName,
  fieldTagTypes,
  fieldTypes,
  geoKeyNames,
  getFieldTypeSize,
  tags,
} from './globals.js';
import type { TypedArray } from './types.js';
import {
  assign,
  endsWith,
  invert,
  isTypedFloatArray,
  isTypedIntArray,
  isTypedUintArray,
  times,
  typeMap,
} from './utils.js';

export interface GeotiffWriterMetadata {
  ImageWidth?: number | number[];
  ImageLength?: number | number[];
  width?: number;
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

const tagName2Code = tags;
const geoKeyName2Code = invert(geoKeyNames as unknown as Record<string, string>);
const name2code: Record<string, number> = {};
assign(name2code, tagName2Code);
for (const [key, val] of Object.entries(geoKeyName2Code)) {
  name2code[key] = Number(val);
}

const typeName2byte = fieldTypes;

const ui8 = new Uint8Array(8);
const fl64 = new Float64Array(ui8.buffer);

const binBE = {
  writeUshort: (buff: Uint8Array, p: number, n: number): void => {
    buff[p] = (n >> 8) & 255;
    buff[p + 1] = n & 255;
  },
  writeUint: (buff: Uint8Array, p: number, n: number): void => {
    buff[p] = (n >>> 24) & 255;
    buff[p + 1] = (n >>> 16) & 255;
    buff[p + 2] = (n >>> 8) & 255;
    buff[p + 3] = n & 255;
  },
  writeASCII: (buff: Uint8Array, p: number, s: string): void => {
    for (let i = 0; i < s.length; i++) {
      buff[p + i] = s.charCodeAt(i);
    }
  },
  writeDouble: (buff: Uint8Array, p: number, n: number): void => {
    fl64[0] = n;
    for (let i = 0; i < 8; i++) {
      buff[p + i] = ui8[7 - i];
    }
  },
};

function normalizeAsciiValue(val: unknown): string {
  if (Array.isArray(val)) {
    return val
      .map((entry) => {
        const str = String(entry);
        return str.endsWith('\u0000') ? str : `${str}\u0000`;
      })
      .join('');
  }
  const str = String(val);
  return str.endsWith('\u0000') ? str : `${str}\u0000`;
}

function resolveWriteTagType(key: number, val: unknown): FieldTypeName {
  const typeName = fieldTagTypes[key];
  if (!typeName) {
    throw new Error(`unknown type of tag: ${key}`);
  }
  if (typeName === 'SHORT' && (key === 256 || key === 257)) {
    const arr = val as number[];
    if (arr.some((v) => v > 0xffff)) {
      return 'LONG';
    }
  }
  return typeName;
}

function getSortedIfdKeys(ifd: Record<number, unknown>): number[] {
  return Object.keys(ifd)
    .filter((key) => key !== undefined && key !== null && key !== 'undefined')
    .map(Number)
    .sort((a, b) => a - b);
}

function measureIFD(startOffset: number, ifd: Record<number, unknown>): number {
  const keys = getSortedIfdKeys(ifd);
  let eoff = startOffset + 2 + 12 * keys.length + 4;

  for (const key of keys) {
    let val = ifd[key];
    if (val === undefined) {
      throw new Error(`failed to get value for key ${key}`);
    }
    const typeName = resolveWriteTagType(key, val);
    const typeNum = typeName2byte[typeName];
    if (typeName === 'ASCII') {
      val = normalizeAsciiValue(val);
    }
    const num = (val as ArrayLike<unknown>).length;
    const dlen = getFieldTypeSize(typeNum) * num;
    if (dlen > 4) {
      eoff += dlen + (dlen & 1);
    }
  }

  return eoff;
}

const writeIFD = (
  data: Uint8Array,
  startOffset: number,
  ifd: Record<number, unknown>,
): [number, number] => {
  let offset = startOffset;
  const keys = getSortedIfdKeys(ifd);

  binBE.writeUshort(data, offset, keys.length);
  offset += 2;

  let eoff = offset + 12 * keys.length + 4;

  for (const key of keys) {
    let val = ifd[key];
    if (val === undefined) {
      throw new Error(`failed to get value for key ${key}`);
    }

    const typeName = resolveWriteTagType(key, val);
    const typeNum = typeName2byte[typeName];

    if (typeName === 'ASCII') {
      val = normalizeAsciiValue(val);
    }

    const num = (val as ArrayLike<unknown>).length;

    binBE.writeUshort(data, offset, key);
    offset += 2;

    binBE.writeUshort(data, offset, typeNum);
    offset += 2;

    binBE.writeUint(data, offset, num);
    offset += 4;

    let dlen = getFieldTypeSize(typeNum) * num;
    let toff = offset;

    if (dlen > 4) {
      binBE.writeUint(data, offset, eoff);
      toff = eoff;
    }

    if (typeName === 'ASCII') {
      binBE.writeASCII(data, toff, val as string);
    } else if (typeName === 'SHORT') {
      const arr = val as number[];
      for (let i = 0; i < num; i++) {
        binBE.writeUshort(data, toff + 2 * i, arr[i]);
      }
    } else if (typeName === 'LONG') {
      const arr = val as number[];
      for (let i = 0; i < num; i++) {
        binBE.writeUint(data, toff + 4 * i, arr[i]);
      }
    } else if (typeName === 'RATIONAL') {
      const arr = val as number[];
      for (let i = 0; i < num; i++) {
        binBE.writeUint(data, toff + 8 * i, Math.round(arr[i] * 10000));
        binBE.writeUint(data, toff + 8 * i + 4, 10000);
      }
    } else if (typeName === 'DOUBLE') {
      const arr = val as number[];
      for (let i = 0; i < num; i++) {
        binBE.writeDouble(data, toff + 8 * i, arr[i]);
      }
    }

    if (dlen > 4) {
      dlen += dlen & 1;
      eoff += dlen;
    }

    offset += 4;
  }

  return [offset, eoff];
};

const writeHeaderAndIfds = (data: Uint8Array, ifds: Array<Record<number, unknown>>): number => {
  // Big-endian byte order ('MM')
  data[0] = 77;
  data[1] = 77;
  // Classic TIFF magic number (42)
  data[3] = 42;

  let ifdo = 8;
  binBE.writeUint(data, 4, ifdo);

  for (let i = 0; i < ifds.length; i++) {
    const noffs = writeIFD(data, ifdo, ifds[i]);
    ifdo = noffs[1];
    if (i < ifds.length - 1) {
      binBE.writeUint(data, noffs[0], ifdo);
    }
  }

  return ifdo;
};

const encodeImage = (
  values: number[] | TypedArray,
  width: number,
  height: number,
  metadata: Record<number, unknown>,
): ArrayBuffer => {
  if (height === undefined || height === null) {
    throw new Error(`you passed into encodeImage a height of type ${height}`);
  }
  if (width === undefined || width === null) {
    throw new Error(`you passed into encodeImage a width of type ${width}`);
  }

  const ifd: Record<number, unknown> = {
    256: [width], // ImageWidth
    257: [height], // ImageLength
    305: 'geotiffany',
  };

  function countsToOffsets(counts: number[], baseOffset: number): number[] {
    let total = 0;
    return counts.map((count) => {
      const value = baseOffset + total;
      total += count;
      return value;
    });
  }

  const stripByteCounts = metadata[279] as number[] | undefined;
  const tileByteCounts = metadata[325] as number[] | undefined;
  if (tileByteCounts) {
    ifd[324] = countsToOffsets(tileByteCounts, 0); // TileOffsets placeholder for sizing
  } else if (stripByteCounts) {
    ifd[273] = countsToOffsets(stripByteCounts, 0); // StripOffsets placeholder for sizing
    ifd[278] = [height]; // RowsPerStrip
  }

  for (const [k, v] of Object.entries(metadata)) {
    ifd[Number(k)] = v;
  }

  // Pass 1: measure exact word-aligned IFD size so pixel data starts immediately after
  const dataOffset = measureIFD(8, ifd);

  // Fill real StripOffsets / TileOffsets unless caller explicitly provided TileOffsets
  if (tileByteCounts && metadata[324] === undefined) {
    ifd[324] = countsToOffsets(tileByteCounts, dataOffset);
  } else if (stripByteCounts && !tileByteCounts) {
    ifd[273] = countsToOffsets(stripByteCounts, dataOffset);
  }

  const dataType = values.constructor.name as keyof typeof typeMap;
  const TypedArrayCtor = typeMap[dataType];

  let elementSize = 8;
  if (TypedArrayCtor) {
    elementSize = TypedArrayCtor.BYTES_PER_ELEMENT;
  }

  const data = new Uint8Array(dataOffset + values.length * elementSize);

  // Pass 2: serialize TIFF header and IFD directly into the output buffer
  writeHeaderAndIfds(data, [ifd]);

  if (!TypedArrayCtor) {
    const arr = values as number[];
    for (let i = 0; i < arr.length; i++) {
      data[dataOffset + i] = arr[i];
    }
    return data.buffer;
  }

  if (values instanceof Uint8Array || values instanceof Uint8ClampedArray) {
    data.set(values, dataOffset);
    return data.buffer;
  }

  if (values instanceof Int8Array) {
    data.set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), dataOffset);
    return data.buffer;
  }

  const view = new DataView(data.buffer, dataOffset);
  if (values instanceof Float64Array) {
    for (let i = 0; i < values.length; i++) {
      view.setFloat64(i * 8, values[i], false);
    }
  } else if (values instanceof Float32Array) {
    for (let i = 0; i < values.length; i++) {
      view.setFloat32(i * 4, values[i], false);
    }
  } else if (values instanceof Float16Array) {
    for (let i = 0; i < values.length; i++) {
      view.setFloat16(i * 2, values[i], false);
    }
  } else if (values instanceof Uint32Array) {
    for (let i = 0; i < values.length; i++) {
      view.setUint32(i * 4, values[i], false);
    }
  } else if (values instanceof Int32Array) {
    for (let i = 0; i < values.length; i++) {
      view.setInt32(i * 4, values[i], false);
    }
  } else if (values instanceof Uint16Array) {
    for (let i = 0; i < values.length; i++) {
      view.setUint16(i * 2, values[i], false);
    }
  } else if (values instanceof Int16Array) {
    for (let i = 0; i < values.length; i++) {
      view.setInt16(i * 2, values[i], false);
    }
  } else if (values instanceof BigUint64Array) {
    for (let i = 0; i < values.length; i++) {
      view.setBigUint64(i * 8, values[i], false);
    }
  } else if (values instanceof BigInt64Array) {
    for (let i = 0; i < values.length; i++) {
      view.setBigInt64(i * 8, values[i], false);
    }
  }

  return data.buffer;
};

const convertToTids = (input: Record<string, unknown>): Record<number, unknown> => {
  const result: Record<number, unknown> = {};
  for (const key of Object.keys(input)) {
    if (key !== 'StripOffsets') {
      if (!name2code[key]) {
        console.error(key, 'not in name2code:', Object.keys(name2code));
      }
      result[name2code[key]] = input[key];
    }
  }
  return result;
};

const wrapArray = <T>(input: T | T[]): T[] => (Array.isArray(input) ? input : [input]);

const metadataDefaults = {
  Compression: 1,
  PlanarConfiguration: 1,
  ExtraSamples: 0,
};

export function writeGeotiff(
  data: number[] | number[][][] | TypedArray,
  metadata: GeotiffWriterMetadata,
): ArrayBuffer {
  const finalMetadata: GeotiffWriterMetadata = { ...metadata };
  const isFlattened = typeof data[0] === 'number' || typeof data[0] === 'bigint';
  const isTiled = finalMetadata.TileByteCounts !== undefined;

  let height: number;
  let numBands: number;
  let width: number;
  let flattenedValues: number[] | TypedArray;

  if (isFlattened) {
    const arrayFlat = data as number[] | TypedArray;
    const metaHeight = finalMetadata.height || finalMetadata.ImageLength;
    if (metaHeight === undefined || typeof metaHeight !== 'number') {
      throw new Error('height is required to be a number in metadata if data is a flat array');
    }
    height = metaHeight;
    const metaWidth = finalMetadata.width || finalMetadata.ImageWidth;
    if (metaWidth === undefined || typeof metaWidth !== 'number') {
      throw new Error('width is required to be a number in metadata if data is a flat array');
    }
    width = metaWidth;
    numBands = finalMetadata.SamplesPerPixel
      ? (finalMetadata.SamplesPerPixel as number)
      : arrayFlat.length / (height * width);
    flattenedValues = arrayFlat;
  } else {
    const array3d = data as number[][][];
    numBands = finalMetadata.SamplesPerPixel
      ? (finalMetadata.SamplesPerPixel as number)
      : array3d.length;
    height = array3d[0].length;
    width = array3d[0][0].length;
    const flat: number[] = [];
    times(height, (rowIndex) => {
      times(width, (columnIndex) => {
        times(numBands, (bandIndex) => {
          flat.push(array3d[bandIndex][rowIndex][columnIndex]);
        });
      });
    });
    flattenedValues = flat;
  }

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
    let bitsPerSample = 8;
    if (ArrayBuffer.isView(flattenedValues)) {
      bitsPerSample = 8 * (flattenedValues as TypedArray).BYTES_PER_ELEMENT;
    }
    finalMetadata.BitsPerSample = times(numBands, () => bitsPerSample);
  }

  if (!('Compression' in finalMetadata)) {
    finalMetadata.Compression = metadataDefaults.Compression;
  }
  if (!('PlanarConfiguration' in finalMetadata)) {
    finalMetadata.PlanarConfiguration = metadataDefaults.PlanarConfiguration;
  }
  if (!('ExtraSamples' in finalMetadata)) {
    finalMetadata.ExtraSamples = metadataDefaults.ExtraSamples;
  }

  if (!finalMetadata.PhotometricInterpretation) {
    if (!Array.isArray(finalMetadata.BitsPerSample)) {
      throw new Error(
        'BitsPerSample must be an array when PhotometricInterpretation is not provided',
      );
    }
    finalMetadata.PhotometricInterpretation = finalMetadata.BitsPerSample.length === 3 ? 2 : 1;
  }

  if (!finalMetadata.SamplesPerPixel) {
    finalMetadata.SamplesPerPixel = [numBands];
  }

  if (!finalMetadata.StripByteCounts && !isTiled) {
    let elementSize = 8;
    if (ArrayBuffer.isView(flattenedValues)) {
      elementSize = (flattenedValues as TypedArray).BYTES_PER_ELEMENT;
    }
    finalMetadata.StripByteCounts = [numBands * elementSize * height * width];
  }

  if (!finalMetadata.ModelPixelScale && !finalMetadata.ModelTransformation) {
    finalMetadata.ModelPixelScale = [360 / width, 180 / height, 0];
  }

  if (!finalMetadata.SampleFormat) {
    let sampleFormat = 1;
    if (isTypedFloatArray(flattenedValues)) {
      sampleFormat = 3;
    }
    if (isTypedIntArray(flattenedValues)) {
      sampleFormat = 2;
    }
    if (isTypedUintArray(flattenedValues)) {
      sampleFormat = 1;
    }
    finalMetadata.SampleFormat = times(numBands, () => sampleFormat);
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

  const geoKeys = Object.keys(finalMetadata)
    .filter((key) => endsWith(key, 'GeoKey'))
    .sort((a, b) => name2code[a] - name2code[b]);

  if (!finalMetadata.GeoKeyDirectory) {
    let geoAsciiParams = '';
    if (finalMetadata.GeoAsciiParams !== undefined) {
      if (
        typeof finalMetadata.GeoAsciiParams !== 'string' &&
        !Array.isArray(finalMetadata.GeoAsciiParams)
      ) {
        throw new Error('GeoAsciiParams must be a string or string[] if provided');
      }
      geoAsciiParams = Array.isArray(finalMetadata.GeoAsciiParams)
        ? normalizeAsciiValue(finalMetadata.GeoAsciiParams)
        : finalMetadata.GeoAsciiParams;
    }
    let currentAsciiOffset = geoAsciiParams.length;
    if (
      finalMetadata.GeoDoubleParams !== undefined &&
      !Array.isArray(finalMetadata.GeoDoubleParams)
    ) {
      throw new Error('GeoDoubleParams must be an array if provided');
    }
    const geoDoubleParams = finalMetadata.GeoDoubleParams ? [...finalMetadata.GeoDoubleParams] : [];
    let currentDoubleIndex = geoDoubleParams.length;

    const GeoKeyDirectory = [1, 1, 0, 0];
    let validKeys = 0;
    for (const geoKey of geoKeys) {
      const KeyID = name2code[geoKey];
      const tagType = fieldTagTypes[KeyID];
      const val = finalMetadata[geoKey];
      if (val === undefined) {
        continue;
      }

      let Count: number;
      let TIFFTagLocation: number;
      let valueOffset: number;
      if (tagType === 'SHORT') {
        Count = 1;
        TIFFTagLocation = 0;
        if (typeof val !== 'number') {
          throw new Error(`GeoKey ${geoKey} with type SHORT must have a number value`);
        }
        valueOffset = val;
      } else if (tagType === 'ASCII') {
        if (!finalMetadata.GeoAsciiParams) {
          const valStr = `${String(val)}\u0000`;
          TIFFTagLocation = Number(name2code.GeoAsciiParams);
          valueOffset = currentAsciiOffset;
          Count = valStr.length;
          geoAsciiParams += valStr;
          currentAsciiOffset += valStr.length;
        } else {
          continue;
        }
      } else if (tagType === 'DOUBLE') {
        if (!finalMetadata.GeoDoubleParams) {
          const arr = wrapArray(val);
          TIFFTagLocation = Number(name2code.GeoDoubleParams);
          valueOffset = currentDoubleIndex;
          Count = arr.length;
          for (const v of arr) {
            geoDoubleParams.push(Number(v));
            currentDoubleIndex++;
          }
        } else {
          continue;
        }
      } else {
        console.warn(`[geotiffany] couldn't get TIFFTagLocation for ${geoKey}`);
        continue;
      }

      GeoKeyDirectory.push(KeyID, TIFFTagLocation, Count, valueOffset);
      validKeys++;
    }

    GeoKeyDirectory[3] = validKeys;
    finalMetadata.GeoKeyDirectory = GeoKeyDirectory;
    if (!finalMetadata.GeoAsciiParams && geoAsciiParams.length > 0) {
      finalMetadata.GeoAsciiParams = geoAsciiParams;
    }
    if (!finalMetadata.GeoDoubleParams && geoDoubleParams.length > 0) {
      finalMetadata.GeoDoubleParams = geoDoubleParams;
    }
  }

  for (const geoKey of geoKeys) {
    if (Object.hasOwn(finalMetadata, geoKey)) {
      delete finalMetadata[geoKey];
    }
  }

  const arrayMetaFields = [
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

  for (const name of arrayMetaFields) {
    if (finalMetadata[name]) {
      finalMetadata[name] = wrapArray(finalMetadata[name] as number | number[]);
    }
  }

  if (isTiled) {
    finalMetadata.TileByteCounts = wrapArray(finalMetadata.TileByteCounts as number | number[]);
  } else if (finalMetadata.RowsPerStrip) {
    finalMetadata.RowsPerStrip = wrapArray(finalMetadata.RowsPerStrip);
  }

  const encodedMetadata = convertToTids(finalMetadata);
  return encodeImage(flattenedValues, width, height, encodedMetadata);
}
