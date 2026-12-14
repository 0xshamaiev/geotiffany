/*
  Some parts of this file are based on UTIF.js,
  which was released under the MIT License.
  You can view that here:
  https://github.com/photopea/UTIF.js/blob/master/LICENSE
*/
import { fieldTagTypes, fieldTypes, geoKeyNames, tags } from './globals.js';
import type { TypedArray } from './types.js';
import {
  assign,
  endsWith,
  forEach,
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
  GeoAsciiParams?: string;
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
const numBytesInIfd = 1000;

const ui8 = new Uint8Array(8);
const fl64 = new Float64Array(ui8.buffer);

const binBE = {
  writeUshort: (buff: Uint8Array, p: number, n: number): void => {
    buff[p] = (n >> 8) & 255;
    buff[p + 1] = n & 255;
  },
  writeUint: (buff: Uint8Array, p: number, n: number): void => {
    buff[p] = (n >> 24) & 255;
    buff[p + 1] = (n >> 16) & 255;
    buff[p + 2] = (n >> 8) & 255;
    buff[p + 3] = (n >> 0) & 255;
  },
  writeASCII: (buff: Uint8Array, p: number, s: string): void => {
    times(s.length, (i) => {
      buff[p + i] = s.charCodeAt(i);
    });
  },
  writeDouble: (buff: Uint8Array, p: number, n: number): void => {
    fl64[0] = n;
    times(8, (i) => {
      buff[p + i] = ui8[7 - i];
    });
  },
};

const writeIFD = (
  data: Uint8Array,
  startOffset: number,
  ifd: Record<number, unknown>,
): [number, number] => {
  let offset = startOffset;
  const keys = Object.keys(ifd)
    .filter((key) => key !== undefined && key !== null && key !== 'undefined')
    .map(Number);

  binBE.writeUshort(data, offset, keys.length);
  offset += 2;

  let eoff = offset + 12 * keys.length + 4;

  for (const key of keys) {
    const typeName = fieldTagTypes[key];
    if (!typeName) {
      throw new Error(`unknown type of tag: ${key}`);
    }
    const typeNum = typeName2byte[typeName];

    let val = ifd[key];
    if (val === undefined) {
      throw new Error(`failed to get value for key ${key}`);
    }

    if (typeName === 'ASCII' && typeof val === 'string' && !endsWith(val, '\u0000')) {
      val += '\u0000';
    }

    const num = (val as ArrayLike<unknown>).length;

    binBE.writeUshort(data, offset, key);
    offset += 2;

    binBE.writeUshort(data, offset, typeNum);
    offset += 2;

    binBE.writeUint(data, offset, num);
    offset += 4;

    let dlen = [-1, 1, 1, 2, 4, 8, 0, 0, 0, 0, 0, 0, 8][typeNum] * num;
    let toff = offset;

    if (dlen > 4) {
      binBE.writeUint(data, offset, eoff);
      toff = eoff;
    }

    if (typeName === 'ASCII') {
      binBE.writeASCII(data, toff, val as string);
    } else if (typeName === 'SHORT') {
      const arr = val as number[];
      times(num, (i) => {
        binBE.writeUshort(data, toff + 2 * i, arr[i]);
      });
    } else if (typeName === 'LONG') {
      const arr = val as number[];
      times(num, (i) => {
        binBE.writeUint(data, toff + 4 * i, arr[i]);
      });
    } else if (typeName === 'RATIONAL') {
      const arr = val as number[];
      times(num, (i) => {
        binBE.writeUint(data, toff + 8 * i, Math.round(arr[i] * 10000));
        binBE.writeUint(data, toff + 8 * i + 4, 10000);
      });
    } else if (typeName === 'DOUBLE') {
      const arr = val as number[];
      times(num, (i) => {
        binBE.writeDouble(data, toff + 8 * i, arr[i]);
      });
    }

    if (dlen > 4) {
      dlen += dlen & 1;
      eoff += dlen;
    }

    offset += 4;
  }

  return [offset, eoff];
};

const encodeIfds = (ifds: Array<Record<number, unknown>>): ArrayBuffer => {
  const data = new Uint8Array(numBytesInIfd);
  let offset = 4;

  // Big-endian byte order ('MM')
  data[0] = 77;
  data[1] = 77;
  // Classic TIFF magic number (42)
  data[3] = 42;

  let ifdo = 8;
  binBE.writeUint(data, offset, ifdo);
  offset += 4;

  ifds.forEach((ifd, i) => {
    const noffs = writeIFD(data, ifdo, ifd);
    if (noffs[1] > numBytesInIfd) {
      throw new Error('Writing of IFDs with more than 1000 bytes is not supported');
    }
    ifdo = noffs[1];
    if (i < ifds.length - 1) {
      binBE.writeUint(data, noffs[0], ifdo);
    }
  });

  return data.slice(0, ifdo).buffer;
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

  function countsToOffsets(counts: number[]): number[] {
    let total = 0;
    return counts.map((count) => {
      const value = numBytesInIfd + total;
      total += count;
      return value;
    });
  }

  const stripByteCounts = metadata[279] as number[] | undefined;
  const tileByteCounts = metadata[325] as number[] | undefined;
  if (tileByteCounts) {
    ifd[324] = countsToOffsets(tileByteCounts); // TileOffsets
  } else if (stripByteCounts) {
    ifd[273] = countsToOffsets(stripByteCounts); // StripOffsets
    ifd[278] = [height]; // RowsPerStrip
  }

  for (const [k, v] of Object.entries(metadata)) {
    ifd[Number(k)] = v;
  }

  const prfx = new Uint8Array(encodeIfds([ifd]));

  const dataType = values.constructor.name as keyof typeof typeMap;
  const TypedArrayCtor = typeMap[dataType];

  let elementSize = 8;
  if (TypedArrayCtor) {
    elementSize = TypedArrayCtor.BYTES_PER_ELEMENT;
  }

  const data = new Uint8Array(numBytesInIfd + values.length * elementSize);

  times(prfx.length, (i) => {
    data[i] = prfx[i];
  });

  const scratchBuffer = new ArrayBuffer(elementSize);
  const scratchView = new DataView(scratchBuffer);
  const scratchBytes = new Uint8Array(scratchBuffer);

  forEach(values as ArrayLike<number | bigint>, (value, i) => {
    if (!TypedArrayCtor) {
      data[numBytesInIfd + i] = Number(value);
      return;
    }

    if (dataType === 'Float64Array') {
      scratchView.setFloat64(0, Number(value), false);
    } else if (dataType === 'Float32Array') {
      scratchView.setFloat32(0, Number(value), false);
    } else if (dataType === 'Float16Array') {
      scratchView.setFloat16(0, Number(value), false);
    } else if (dataType === 'Uint32Array') {
      scratchView.setUint32(0, Number(value), false);
    } else if (dataType === 'Uint16Array') {
      scratchView.setUint16(0, Number(value), false);
    } else if (dataType === 'Uint8Array') {
      scratchView.setUint8(0, Number(value));
    } else if (dataType === 'BigUint64Array') {
      scratchView.setBigUint64(0, BigInt(value), false);
    } else if (dataType === 'BigInt64Array') {
      scratchView.setBigInt64(0, BigInt(value), false);
    }

    const idx = numBytesInIfd + i * elementSize;
    for (let j = 0; j < elementSize; j++) {
      data[idx + j] = scratchBytes[j];
    }
  });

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
  const isFlattened = typeof data[0] === 'number' || typeof data[0] === 'bigint';
  const isTiled = metadata.TileByteCounts !== undefined;

  let height: number;
  let numBands: number;
  let width: number;
  let flattenedValues: number[] | TypedArray;

  if (isFlattened) {
    const arrayFlat = data as number[] | TypedArray;
    const metaHeight = metadata.height || metadata.ImageLength;
    if (metaHeight === undefined || typeof metaHeight !== 'number') {
      throw new Error('height is required to be a number in metadata if data is a flat array');
    }
    height = metaHeight;
    const metaWidth = metadata.width || metadata.ImageWidth;
    if (metaWidth === undefined || typeof metaWidth !== 'number') {
      throw new Error('width is required to be a number in metadata if data is a flat array');
    }
    width = metaWidth;
    numBands = metadata.SamplesPerPixel
      ? (metadata.SamplesPerPixel as number)
      : arrayFlat.length / (height * width);
    flattenedValues = arrayFlat;
  } else {
    const array3d = data as number[][][];
    numBands = metadata.SamplesPerPixel ? (metadata.SamplesPerPixel as number) : array3d.length;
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

  metadata.ImageLength = height;
  delete metadata.height;
  metadata.ImageWidth = width;
  delete metadata.width;

  if (isTiled) {
    if (metadata.SamplesPerPixel === undefined) {
      throw new Error('SamplesPerPixel must be specified when writing tiled images');
    }
    if (metadata.TileWidth === undefined || metadata.TileLength === undefined) {
      throw new Error('Both TileWidth and TileLength must be specified when writing tiled images');
    }
  }

  if (!metadata.BitsPerSample) {
    let bitsPerSample = 8;
    if (ArrayBuffer.isView(flattenedValues)) {
      bitsPerSample = 8 * (flattenedValues as TypedArray).BYTES_PER_ELEMENT;
    }
    metadata.BitsPerSample = times(numBands, () => bitsPerSample);
  }

  const finalMetadata = metadata;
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
    if (!finalMetadata.ModelTransformation) {
      finalMetadata.ModelTiepoint = [0, 0, 0, -180, 90, 0];
    }
    finalMetadata.GeogCitationGeoKey = 'WGS 84';
    finalMetadata.GTModelTypeGeoKey = 2;
  }

  const geoKeys = Object.keys(finalMetadata)
    .filter((key) => endsWith(key, 'GeoKey'))
    .sort((a, b) => name2code[a] - name2code[b]);

  if (!finalMetadata.GeoKeyDirectory) {
    let geoAsciiParams = finalMetadata.GeoAsciiParams || '';
    if (typeof geoAsciiParams !== 'string') {
      throw new Error('GeoAsciiParams must be a string if provided');
    }
    let currentAsciiOffset = geoAsciiParams.length;
    const geoDoubleParams = finalMetadata.GeoDoubleParams || [];
    if (!Array.isArray(geoDoubleParams)) {
      throw new Error('GeoDoubleParams must be an array if provided');
    }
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
    metadata.TileByteCounts = wrapArray(metadata.TileByteCounts as number | number[]);
  } else if (metadata.RowsPerStrip) {
    metadata.RowsPerStrip = wrapArray(metadata.RowsPerStrip);
  }

  const encodedMetadata = convertToTids(metadata);
  return encodeImage(flattenedValues, width, height, encodedMetadata);
}
