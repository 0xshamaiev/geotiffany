import type BaseDecoder from './compression/basedecoder.js';
import { getDecoder, getDecoderParameters } from './compression/index.js';
import { ExtraSamplesValues, type GeoKeyName, photometricInterpretations } from './globals.js';
import type { ImageFileDirectory } from './imagefiledirectory.js';
import type Pool from './pool.js';
import { resample, resampleInterleaved } from './resample.js';
import {
  fromBlackIsZero,
  fromCIELab,
  fromCMYK,
  fromPalette,
  fromWhiteIsZero,
  fromYCbCr,
} from './rgb.js';
import type { BaseSource } from './source/basesource.js';
import type {
  BigIntTypedArray,
  NumericTypedArray,
  ReadRasterResult,
  TypedArray,
  TypedArrayWithDimensions,
} from './types.js';
import { isBigIntTypedArray, safeNumber, toBigInt } from './utils.js';
import type { DecoderWorker } from './worker/types.js';
import { findTagsByName, getAttribute } from './xml.js';

export type TypedArrayArrayWithDimensions = TypedArray[] & { width: number; height: number };

export interface ReadRastersOptions {
  window?: number[];
  samples?: number[];
  pool?: Pool | null;
  width?: number;
  height?: number;
  resampleMethod?: string;
  signal?: AbortSignal;
  fillValue?: number | bigint | Array<number | bigint>;
  interleave?: boolean;
}

export interface ReadRGBOptions {
  window?: number[];
  pool?: Pool | null;
  width?: number;
  height?: number;
  resampleMethod?: string;
  enableAlpha?: boolean;
  signal?: AbortSignal;
  interleave?: boolean;
}

export interface TiePoint {
  i: number;
  j: number;
  k: number;
  x: number;
  y: number;
  z: number;
}

type SampleReader = (this: DataView, byteOffset: number, littleEndian?: boolean) => number | bigint;

const HOST_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function resolveTileStrideWidth(
  byteLength: number,
  tileWidth: number,
  blockHeight: number,
  clippedWidth: number,
  clippedHeight: number,
  bytesPerPixel: number,
): number {
  if (clippedWidth < tileWidth && byteLength < tileWidth * blockHeight * bytesPerPixel) {
    if (byteLength === clippedWidth * clippedHeight * bytesPerPixel) {
      return clippedWidth;
    }
    if (byteLength === tileWidth * clippedHeight * bytesPerPixel) {
      return tileWidth;
    }
    if (byteLength === clippedWidth * blockHeight * bytesPerPixel) {
      return clippedWidth;
    }
    if (byteLength < tileWidth * clippedHeight * bytesPerPixel) {
      return clippedWidth;
    }
  }
  return tileWidth;
}

function copyContiguousRows(
  srcBuffer: ArrayBuffer,
  dstBuffer: ArrayBufferLike,
  dstBufferByteOffset: number,
  srcRowStrideBytes: number,
  dstRowStrideBytes: number,
  srcXStartBytes: number,
  dstXStartBytes: number,
  rowCopyBytes: number,
  yStart: number,
  ymax: number,
  yDstOffset: number,
): void {
  if (rowCopyBytes <= 0 || yStart >= ymax) {
    return;
  }
  const src = new Uint8Array(srcBuffer);
  const dst = new Uint8Array(dstBuffer, dstBufferByteOffset);
  for (let y = yStart; y < ymax; ++y) {
    const srcStart = y * srcRowStrideBytes + srcXStartBytes;
    const dstStart = (y + yDstOffset) * dstRowStrideBytes + dstXStartBytes;
    dst.set(src.subarray(srcStart, srcStart + rowCopyBytes), dstStart);
  }
}

function copyStrided8(
  srcBuffer: ArrayBuffer,
  dstBuffer: ArrayBufferLike,
  dstBufferByteOffset: number,
  tileWidth: number,
  windowWidth: number,
  srcElemStride: number,
  srcSampleElemOffset: number,
  dstElemStride: number,
  dstSampleElemOffset: number,
  xStart: number,
  xmax: number,
  yStart: number,
  ymax: number,
  xDstOffset: number,
  yDstOffset: number,
): void {
  const src = new Uint8Array(srcBuffer);
  const dst = new Uint8Array(dstBuffer, dstBufferByteOffset);
  if (dstElemStride === 1) {
    for (let y = yStart; y < ymax; ++y) {
      let srcIdx = (y * tileWidth + xStart) * srcElemStride + srcSampleElemOffset;
      let dstIdx = (y + yDstOffset) * windowWidth + xStart + xDstOffset;
      for (let x = xStart; x < xmax; ++x, srcIdx += srcElemStride, ++dstIdx) {
        dst[dstIdx] = src[srcIdx];
      }
    }
  } else {
    for (let y = yStart; y < ymax; ++y) {
      let srcIdx = (y * tileWidth + xStart) * srcElemStride + srcSampleElemOffset;
      let dstIdx =
        ((y + yDstOffset) * windowWidth + xStart + xDstOffset) * dstElemStride +
        dstSampleElemOffset;
      for (let x = xStart; x < xmax; ++x, srcIdx += srcElemStride, dstIdx += dstElemStride) {
        dst[dstIdx] = src[srcIdx];
      }
    }
  }
}

function copyStrided16(
  srcBuffer: ArrayBuffer,
  dstBuffer: ArrayBufferLike,
  dstBufferByteOffset: number,
  tileWidth: number,
  windowWidth: number,
  srcElemStride: number,
  srcSampleElemOffset: number,
  dstElemStride: number,
  dstSampleElemOffset: number,
  xStart: number,
  xmax: number,
  yStart: number,
  ymax: number,
  xDstOffset: number,
  yDstOffset: number,
): void {
  const src = new Uint16Array(srcBuffer, 0, srcBuffer.byteLength >> 1);
  const dst = new Uint16Array(
    dstBuffer,
    dstBufferByteOffset,
    (dstBuffer.byteLength - dstBufferByteOffset) >> 1,
  );
  if (dstElemStride === 1) {
    for (let y = yStart; y < ymax; ++y) {
      let srcIdx = (y * tileWidth + xStart) * srcElemStride + srcSampleElemOffset;
      let dstIdx = (y + yDstOffset) * windowWidth + xStart + xDstOffset;
      for (let x = xStart; x < xmax; ++x, srcIdx += srcElemStride, ++dstIdx) {
        dst[dstIdx] = src[srcIdx];
      }
    }
  } else {
    for (let y = yStart; y < ymax; ++y) {
      let srcIdx = (y * tileWidth + xStart) * srcElemStride + srcSampleElemOffset;
      let dstIdx =
        ((y + yDstOffset) * windowWidth + xStart + xDstOffset) * dstElemStride +
        dstSampleElemOffset;
      for (let x = xStart; x < xmax; ++x, srcIdx += srcElemStride, dstIdx += dstElemStride) {
        dst[dstIdx] = src[srcIdx];
      }
    }
  }
}

function copyStrided32(
  srcBuffer: ArrayBuffer,
  dstBuffer: ArrayBufferLike,
  dstBufferByteOffset: number,
  tileWidth: number,
  windowWidth: number,
  srcElemStride: number,
  srcSampleElemOffset: number,
  dstElemStride: number,
  dstSampleElemOffset: number,
  xStart: number,
  xmax: number,
  yStart: number,
  ymax: number,
  xDstOffset: number,
  yDstOffset: number,
): void {
  const src = new Uint32Array(srcBuffer, 0, srcBuffer.byteLength >> 2);
  const dst = new Uint32Array(
    dstBuffer,
    dstBufferByteOffset,
    (dstBuffer.byteLength - dstBufferByteOffset) >> 2,
  );
  if (dstElemStride === 1) {
    for (let y = yStart; y < ymax; ++y) {
      let srcIdx = (y * tileWidth + xStart) * srcElemStride + srcSampleElemOffset;
      let dstIdx = (y + yDstOffset) * windowWidth + xStart + xDstOffset;
      for (let x = xStart; x < xmax; ++x, srcIdx += srcElemStride, ++dstIdx) {
        dst[dstIdx] = src[srcIdx];
      }
    }
  } else {
    for (let y = yStart; y < ymax; ++y) {
      let srcIdx = (y * tileWidth + xStart) * srcElemStride + srcSampleElemOffset;
      let dstIdx =
        ((y + yDstOffset) * windowWidth + xStart + xDstOffset) * dstElemStride +
        dstSampleElemOffset;
      for (let x = xStart; x < xmax; ++x, srcIdx += srcElemStride, dstIdx += dstElemStride) {
        dst[dstIdx] = src[srcIdx];
      }
    }
  }
}

function copyStrided64(
  srcBuffer: ArrayBuffer,
  dstBuffer: ArrayBufferLike,
  dstBufferByteOffset: number,
  tileWidth: number,
  windowWidth: number,
  srcElemStride: number,
  srcSampleElemOffset: number,
  dstElemStride: number,
  dstSampleElemOffset: number,
  xStart: number,
  xmax: number,
  yStart: number,
  ymax: number,
  xDstOffset: number,
  yDstOffset: number,
): void {
  const src = new Uint32Array(srcBuffer, 0, srcBuffer.byteLength >> 2);
  const dst = new Uint32Array(
    dstBuffer,
    dstBufferByteOffset,
    (dstBuffer.byteLength - dstBufferByteOffset) >> 2,
  );
  const srcU32Stride = srcElemStride * 2;
  const srcU32Offset = srcSampleElemOffset * 2;
  const dstU32Stride = dstElemStride * 2;
  const dstU32Offset = dstSampleElemOffset * 2;
  for (let y = yStart; y < ymax; ++y) {
    let srcIdx = (y * tileWidth + xStart) * srcU32Stride + srcU32Offset;
    let dstIdx =
      ((y + yDstOffset) * windowWidth + xStart + xDstOffset) * dstU32Stride + dstU32Offset;
    for (let x = xStart; x < xmax; ++x, srcIdx += srcU32Stride, dstIdx += dstU32Stride) {
      dst[dstIdx] = src[srcIdx];
      dst[dstIdx + 1] = src[srcIdx + 1];
    }
  }
}

function copyStridedByWidth(
  byteWidth: number,
  srcBuffer: ArrayBuffer,
  dstBuffer: ArrayBufferLike,
  dstBufferByteOffset: number,
  tileWidth: number,
  windowWidth: number,
  srcElemStride: number,
  srcSampleElemOffset: number,
  dstElemStride: number,
  dstSampleElemOffset: number,
  xStart: number,
  xmax: number,
  yStart: number,
  ymax: number,
  xDstOffset: number,
  yDstOffset: number,
): void {
  switch (byteWidth) {
    case 1:
      copyStrided8(
        srcBuffer,
        dstBuffer,
        dstBufferByteOffset,
        tileWidth,
        windowWidth,
        srcElemStride,
        srcSampleElemOffset,
        dstElemStride,
        dstSampleElemOffset,
        xStart,
        xmax,
        yStart,
        ymax,
        xDstOffset,
        yDstOffset,
      );
      break;
    case 2:
      copyStrided16(
        srcBuffer,
        dstBuffer,
        dstBufferByteOffset,
        tileWidth,
        windowWidth,
        srcElemStride,
        srcSampleElemOffset,
        dstElemStride,
        dstSampleElemOffset,
        xStart,
        xmax,
        yStart,
        ymax,
        xDstOffset,
        yDstOffset,
      );
      break;
    case 4:
      copyStrided32(
        srcBuffer,
        dstBuffer,
        dstBufferByteOffset,
        tileWidth,
        windowWidth,
        srcElemStride,
        srcSampleElemOffset,
        dstElemStride,
        dstSampleElemOffset,
        xStart,
        xmax,
        yStart,
        ymax,
        xDstOffset,
        yDstOffset,
      );
      break;
    case 8:
      copyStrided64(
        srcBuffer,
        dstBuffer,
        dstBufferByteOffset,
        tileWidth,
        windowWidth,
        srcElemStride,
        srcSampleElemOffset,
        dstElemStride,
        dstSampleElemOffset,
        xStart,
        xmax,
        yStart,
        ymax,
        xDstOffset,
        yDstOffset,
      );
      break;
    default:
      throw new Error(`Unsupported sample byte width: ${byteWidth}`);
  }
}

function sum(array: ArrayLike<number | bigint>, start: number, end: number): number {
  let s = 0;
  for (let i = start; i < end; ++i) {
    s += Number(array[i]);
  }
  return s;
}

type SampleTypedArrayConstructor =
  | typeof Uint8Array
  | typeof Uint16Array
  | typeof Uint32Array
  | typeof BigUint64Array
  | typeof Int8Array
  | typeof Int16Array
  | typeof Int32Array
  | typeof BigInt64Array
  | typeof Float16Array
  | typeof Float32Array
  | typeof Float64Array;

function arrayForType(
  format: 1 | 2 | 3,
  bitsPerSample: number,
  sizeOrData: number | ArrayBuffer,
): TypedArray {
  let TypedArrayConstructor: SampleTypedArrayConstructor | undefined;
  switch (format) {
    case 1: // unsigned integer data
      if (bitsPerSample <= 8) {
        TypedArrayConstructor = Uint8Array;
      } else if (bitsPerSample <= 16) {
        TypedArrayConstructor = Uint16Array;
      } else if (bitsPerSample <= 32) {
        TypedArrayConstructor = Uint32Array;
      } else if (bitsPerSample <= 64) {
        TypedArrayConstructor = BigUint64Array;
      }
      break;
    case 2: // twos complement signed integer data
      if (bitsPerSample <= 8) {
        TypedArrayConstructor = Int8Array;
      } else if (bitsPerSample <= 16) {
        TypedArrayConstructor = Int16Array;
      } else if (bitsPerSample <= 32) {
        TypedArrayConstructor = Int32Array;
      } else if (bitsPerSample <= 64) {
        TypedArrayConstructor = BigInt64Array;
      }
      break;
    case 3: // floating point data
      switch (bitsPerSample) {
        case 16:
          TypedArrayConstructor = Float16Array;
          break;
        case 32:
          TypedArrayConstructor = Float32Array;
          break;
        case 64:
          TypedArrayConstructor = Float64Array;
          break;
        default:
          break;
      }
      break;
    default:
      break;
  }

  if (TypedArrayConstructor) {
    if (typeof sizeOrData === 'number') {
      return new TypedArrayConstructor(sizeOrData);
    }
    if (sizeOrData instanceof ArrayBuffer) {
      return new TypedArrayConstructor(sizeOrData);
    }
  }
  throw new Error(`Unsupported data format/bitsPerSample: format=${format}, bits=${bitsPerSample}`);
}

function fillTypedArray(array: TypedArray, value: number | bigint): void {
  if (isBigIntTypedArray(array)) {
    const bigVal = typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
    array.fill(bigVal);
  } else {
    array.fill(Number(value));
  }
}

function needsNormalization(format: number, bitsPerSample: number): boolean {
  if (
    (format === 1 || format === 2) &&
    (bitsPerSample === 8 || bitsPerSample === 16 || bitsPerSample === 32 || bitsPerSample === 64)
  ) {
    return false;
  }
  if (format === 3 && (bitsPerSample === 16 || bitsPerSample === 32 || bitsPerSample === 64)) {
    return false;
  }
  return true;
}

function readUnsignedBits32(
  src: Uint8Array,
  bitOffset: number,
  bitsPerSample: number,
  bitMask: number,
): number {
  const byteOffset = Math.floor(bitOffset / 8);
  const innerBitOffset = bitOffset & 7;
  const totalBits = innerBitOffset + bitsPerSample;

  if (totalBits <= 8) {
    return (src[byteOffset] >>> (8 - totalBits)) & bitMask;
  }
  if (totalBits <= 16) {
    const raw = (src[byteOffset] << 8) | src[byteOffset + 1];
    return (raw >>> (16 - totalBits)) & bitMask;
  }
  if (totalBits <= 24) {
    const raw = (src[byteOffset] << 16) | (src[byteOffset + 1] << 8) | src[byteOffset + 2];
    return (raw >>> (24 - totalBits)) & bitMask;
  }
  if (totalBits <= 32) {
    const raw =
      (src[byteOffset] << 24) |
      (src[byteOffset + 1] << 16) |
      (src[byteOffset + 2] << 8) |
      src[byteOffset + 3];
    return ((raw >>> (32 - totalBits)) & bitMask) >>> 0;
  }
  const extraBits = totalBits - 32;
  const hi =
    (((src[byteOffset] << 24) |
      (src[byteOffset + 1] << 16) |
      (src[byteOffset + 2] << 8) |
      src[byteOffset + 3]) <<
      extraBits) >>>
    0;
  const lo = src[byteOffset + 4] >>> (8 - extraBits);
  return ((hi | lo) & bitMask) >>> 0;
}

function normalizeArray(
  inBuffer: ArrayBuffer,
  format: 1 | 2 | 3,
  planarConfiguration: 1 | 2,
  samplesPerPixel: number,
  bitsPerSample: number,
  tileWidth: number,
  tileHeight: number,
): ArrayBuffer {
  const src = new Uint8Array(inBuffer);
  const outSize =
    planarConfiguration === 2 ? tileHeight * tileWidth : tileHeight * tileWidth * samplesPerPixel;
  const samplesToTransfer = planarConfiguration === 2 ? 1 : samplesPerPixel;
  const outArray = arrayForType(format, bitsPerSample, outSize);

  if (format === 1 || format === 2) {
    const pixelBitSkip =
      planarConfiguration === 1 ? samplesPerPixel * bitsPerSample : bitsPerSample;

    let bitsPerLine = tileWidth * pixelBitSkip;
    if ((bitsPerLine & 7) !== 0) {
      bitsPerLine = (bitsPerLine + 7) & ~7;
    }

    if (bitsPerSample <= 32) {
      const target = outArray as NumericTypedArray;
      const bitMask = bitsPerSample === 32 ? 0xffffffff : ((1 << bitsPerSample) - 1) >>> 0;
      const signShift = 32 - bitsPerSample;
      const isSigned = format === 2;

      for (let y = 0; y < tileHeight; ++y) {
        const lineBitOffset = y * bitsPerLine;
        for (let x = 0; x < tileWidth; ++x) {
          const pixelBitOffset = lineBitOffset + x * samplesToTransfer * bitsPerSample;
          for (let i = 0; i < samplesToTransfer; ++i) {
            const bitOffset = pixelBitOffset + i * bitsPerSample;
            const outIndex = (y * tileWidth + x) * samplesToTransfer + i;
            const raw = readUnsignedBits32(src, bitOffset, bitsPerSample, bitMask);
            target[outIndex] = isSigned ? (raw << signShift) >> signShift : raw;
          }
        }
      }
    } else {
      const target = outArray as BigIntTypedArray;
      const bigMask = (1n << BigInt(bitsPerSample)) - 1n;
      const isSigned = format === 2;

      for (let y = 0; y < tileHeight; ++y) {
        const lineBitOffset = y * bitsPerLine;
        for (let x = 0; x < tileWidth; ++x) {
          const pixelBitOffset = lineBitOffset + x * samplesToTransfer * bitsPerSample;
          for (let i = 0; i < samplesToTransfer; ++i) {
            const bitOffset = pixelBitOffset + i * bitsPerSample;
            const outIndex = (y * tileWidth + x) * samplesToTransfer + i;
            const startByte = Math.floor(bitOffset / 8);
            const innerBitOffset = bitOffset & 7;
            const endByte = Math.floor((bitOffset + bitsPerSample - 1) / 8);
            let acc = 0n;
            for (let b = startByte; b <= endByte; ++b) {
              acc = (acc << 8n) | BigInt(src[b]);
            }
            const trailingBits = (endByte - startByte + 1) * 8 - innerBitOffset - bitsPerSample;
            const raw = (acc >> BigInt(trailingBits)) & bigMask;
            target[outIndex] = isSigned ? BigInt.asIntN(bitsPerSample, raw) : raw;
          }
        }
      }
    }
  }

  return outArray.buffer as ArrayBuffer;
}

export class GeoTIFFImage {
  readonly fileDirectory: ImageFileDirectory;
  readonly littleEndian: boolean;
  readonly tiles: Array<Promise<ArrayBuffer> | undefined> | null;
  readonly isTiled: boolean;
  readonly planarConfiguration: 1 | 2;
  readonly source: BaseSource;

  constructor(
    fileDirectory: ImageFileDirectory,
    littleEndian: boolean,
    cache: boolean,
    source: BaseSource,
  ) {
    this.fileDirectory = fileDirectory;
    this.littleEndian = littleEndian;
    this.tiles = cache ? [] : null;
    this.isTiled = !fileDirectory.hasTag('StripOffsets');
    const planarConfiguration = fileDirectory.getValue('PlanarConfiguration') ?? 1;
    if (planarConfiguration !== 1 && planarConfiguration !== 2) {
      throw new Error('Invalid planar configuration.');
    }
    this.planarConfiguration = planarConfiguration;
    this.source = source;
  }

  getFileDirectory(): ImageFileDirectory {
    return this.fileDirectory;
  }

  getGeoKeys(): Partial<Record<GeoKeyName, unknown>> | null {
    return this.fileDirectory.parseGeoKeyDirectory();
  }

  getWidth(): number {
    return Number(this.fileDirectory.getValue('ImageWidth') || 0);
  }

  getHeight(): number {
    return Number(this.fileDirectory.getValue('ImageLength') || 0);
  }

  getSamplesPerPixel(): number {
    return Number(this.fileDirectory.getValue('SamplesPerPixel') ?? 1);
  }

  getTileWidth(): number {
    return this.isTiled ? Number(this.fileDirectory.getValue('TileWidth') || 0) : this.getWidth();
  }

  getTileHeight(): number {
    if (this.isTiled) {
      return Number(this.fileDirectory.getValue('TileLength') || 0);
    }
    const rowsPerStrip =
      this.fileDirectory.hasTag('RowsPerStrip') && this.fileDirectory.getValue('RowsPerStrip');
    if (rowsPerStrip) {
      return Math.min(Number(rowsPerStrip), this.getHeight());
    }
    return this.getHeight();
  }

  getBlockWidth(): number {
    return this.getTileWidth();
  }

  getBlockHeight(y: number): number {
    if (this.isTiled || (y + 1) * this.getTileHeight() <= this.getHeight()) {
      return this.getTileHeight();
    }
    return this.getHeight() - y * this.getTileHeight();
  }

  getBytesPerPixel(): number {
    let bytes = 0;
    const bitsPerSample = (this.fileDirectory.getValue('BitsPerSample') || []) as ArrayLike<number>;
    for (let i = 0; i < bitsPerSample.length; ++i) {
      bytes += this.getSampleByteSize(i);
    }
    return bytes;
  }

  getSampleByteSize(i: number): number {
    const bitsPerSample = (this.fileDirectory.getValue('BitsPerSample') || []) as ArrayLike<number>;
    if (i >= bitsPerSample.length) {
      throw new RangeError(`Sample index ${i} is out of range.`);
    }
    const bits = bitsPerSample[i];
    if (bits <= 8) {
      return 1;
    }
    if (bits <= 16) {
      return 2;
    }
    if (bits <= 32) {
      return 4;
    }
    if (bits <= 64) {
      return 8;
    }
    return Math.ceil(bits / 8);
  }

  getReaderForSample(sampleIndex: number): SampleReader {
    const format = this.getSampleFormat(sampleIndex);
    const bitsPerSample = (
      (this.fileDirectory.getValue('BitsPerSample') || []) as ArrayLike<number>
    )[sampleIndex];
    switch (format) {
      case 1:
        if (bitsPerSample <= 8) {
          return DataView.prototype.getUint8;
        }
        if (bitsPerSample <= 16) {
          return DataView.prototype.getUint16;
        }
        if (bitsPerSample <= 32) {
          return DataView.prototype.getUint32;
        }
        if (bitsPerSample <= 64) {
          return DataView.prototype.getBigUint64;
        }
        break;
      case 2:
        if (bitsPerSample <= 8) {
          return DataView.prototype.getInt8;
        }
        if (bitsPerSample <= 16) {
          return DataView.prototype.getInt16;
        }
        if (bitsPerSample <= 32) {
          return DataView.prototype.getInt32;
        }
        if (bitsPerSample <= 64) {
          return DataView.prototype.getBigInt64;
        }
        break;
      case 3:
        switch (bitsPerSample) {
          case 16:
            return DataView.prototype.getFloat16;
          case 32:
            return DataView.prototype.getFloat32;
          case 64:
            return DataView.prototype.getFloat64;
          default:
            break;
        }
        break;
      default:
        break;
    }
    throw new Error(
      `Unsupported data format/bitsPerSample: format=${format}, bits=${bitsPerSample}`,
    );
  }

  getSampleFormat(sampleIndex = 0): number {
    const sampleFormat = this.fileDirectory.getValue('SampleFormat') as
      | ArrayLike<number>
      | number
      | undefined;
    if (sampleFormat === undefined) {
      return 1;
    }
    if (typeof sampleFormat === 'number') {
      return sampleFormat;
    }
    if (sampleIndex < sampleFormat.length && sampleFormat[sampleIndex] !== undefined) {
      return sampleFormat[sampleIndex];
    }
    if (sampleFormat.length === 1 && sampleFormat[0] !== undefined) {
      return sampleFormat[0];
    }
    return 1;
  }

  getBitsPerSample(sampleIndex = 0): number {
    const bitsPerSample = this.fileDirectory.getValue('BitsPerSample') as
      | ArrayLike<number>
      | undefined;
    return bitsPerSample ? bitsPerSample[sampleIndex] : 0;
  }

  getArrayForSample(sampleIndex: number, sizeOrData: number | ArrayBuffer): TypedArray {
    const format = this.getSampleFormat(sampleIndex) as 1 | 2 | 3;
    const bitsPerSample = this.getBitsPerSample(sampleIndex);
    return arrayForType(format, bitsPerSample, sizeOrData);
  }

  async getTileOrStrip(
    x: number,
    y: number,
    sample: number,
    poolOrDecoder: DecoderWorker | BaseDecoder,
    signal?: AbortSignal,
  ): Promise<{ x: number; y: number; sample: number; data: ArrayBuffer }> {
    const numTilesPerRow = Math.ceil(this.getWidth() / this.getTileWidth());
    const numTilesPerCol = Math.ceil(this.getHeight() / this.getTileHeight());
    let index: number;
    const { tiles } = this;
    if (this.planarConfiguration === 1) {
      index = y * numTilesPerRow + x;
    } else {
      index = sample * numTilesPerRow * numTilesPerCol + y * numTilesPerRow + x;
    }

    const cached = tiles?.[index];
    if (cached) {
      return { x, y, sample, data: await cached };
    }

    let rawOffset: number | string | bigint | undefined;
    let rawByteCount: number | string | bigint | undefined;
    if (this.isTiled) {
      rawOffset = await this.fileDirectory.loadValueIndexed('TileOffsets', index);
      rawByteCount = await this.fileDirectory.loadValueIndexed('TileByteCounts', index);
    } else {
      rawOffset = await this.fileDirectory.loadValueIndexed('StripOffsets', index);
      rawByteCount = await this.fileDirectory.loadValueIndexed('StripByteCounts', index);
    }

    const offset = toBigInt(rawOffset as number | bigint);
    const byteCount = safeNumber(rawByteCount as number | bigint);

    if (byteCount === 0) {
      const nPixels = this.getBlockHeight(y) * this.getTileWidth();
      const bytesPerPixel =
        this.planarConfiguration === 2 ? this.getSampleByteSize(sample) : this.getBytesPerPixel();
      const data = new ArrayBuffer(nPixels * bytesPerPixel);
      const view = this.getArrayForSample(sample, data);
      fillTypedArray(view, this.getGDALNoData() ?? 0);
      return { x, y, sample, data };
    }

    const slice = (await this.source.fetch([{ offset, length: byteCount }], signal))[0];

    let request: Promise<ArrayBuffer>;
    const cachedAfterFetch = tiles?.[index];
    if (!cachedAfterFetch) {
      request = (async () => {
        let data = await poolOrDecoder.decode(slice);
        const sampleFormat = this.getSampleFormat() as 1 | 2 | 3;
        const bitsPerSample = this.getBitsPerSample();
        if (needsNormalization(sampleFormat, bitsPerSample)) {
          data = normalizeArray(
            data,
            sampleFormat,
            this.planarConfiguration,
            this.getSamplesPerPixel(),
            bitsPerSample,
            this.getTileWidth(),
            this.getBlockHeight(y),
          );
        }
        return data;
      })();

      if (tiles !== null) {
        tiles[index] = request;
      }
    } else {
      request = cachedAfterFetch;
    }

    return { x, y, sample, data: await request };
  }

  private async _readRaster(
    imageWindow: number[],
    samples: number[],
    valueArrays: TypedArray | TypedArray[],
    interleave: boolean,
    poolOrDecoder: DecoderWorker | BaseDecoder,
    width?: number,
    height?: number,
    resampleMethod?: string,
    signal?: AbortSignal,
  ): Promise<ReadRasterResult> {
    const tileWidth = this.getTileWidth();
    const tileHeight = this.getTileHeight();
    const imageWidth = this.getWidth();
    const imageHeight = this.getHeight();

    const minXTile = Math.max(Math.floor(imageWindow[0] / tileWidth), 0);
    const maxXTile = Math.min(
      Math.ceil(imageWindow[2] / tileWidth),
      Math.ceil(imageWidth / tileWidth),
    );
    const minYTile = Math.max(Math.floor(imageWindow[1] / tileHeight), 0);
    const maxYTile = Math.min(
      Math.ceil(imageWindow[3] / tileHeight),
      Math.ceil(imageHeight / tileHeight),
    );
    const windowWidth = imageWindow[2] - imageWindow[0];

    let bytesPerPixel = this.getBytesPerPixel();

    const srcSampleOffsets: number[] = [];
    const sampleReaders: SampleReader[] = [];
    const sampleByteSizes: number[] = [];
    const bitsPerSampleArr =
      this.planarConfiguration === 1
        ? ((await this.fileDirectory.loadValue('BitsPerSample')) as ArrayLike<number> | undefined)
        : undefined;
    if (
      this.planarConfiguration === 1 &&
      (!bitsPerSampleArr || typeof bitsPerSampleArr !== 'object')
    ) {
      throw new Error('Expected BitsPerSample to be an array or typed array.');
    }

    const sampleFormat0 = this.getSampleFormat(0);
    const bitsPerSample0 = this.getBitsPerSample(0);
    const normalizedBuffer = needsNormalization(sampleFormat0, bitsPerSample0);
    // normalizeArray() writes host-endian TypedArrays; otherwise decoded buffers use TIFF endianness.
    const bufferIsHostEndian = normalizedBuffer || this.littleEndian === HOST_LITTLE_ENDIAN;

    let uniformSamples = true;
    for (let i = 0; i < samples.length; ++i) {
      const sample = samples[i];
      const byteSize = this.getSampleByteSize(sample);
      sampleByteSizes.push(byteSize);
      if (this.planarConfiguration === 1) {
        if (normalizedBuffer) {
          let offsetBytes = 0;
          for (let k = 0; k < sample; ++k) {
            offsetBytes += this.getSampleByteSize(k);
          }
          srcSampleOffsets.push(offsetBytes);
        } else {
          srcSampleOffsets.push(sum(bitsPerSampleArr as ArrayLike<number>, 0, sample) / 8);
        }
      } else {
        srcSampleOffsets.push(0);
      }
      if (
        this.getSampleFormat(sample) !== sampleFormat0 ||
        this.getBitsPerSample(sample) !== bitsPerSample0
      ) {
        uniformSamples = false;
      }
      sampleReaders.push(this.getReaderForSample(sample));
    }

    // Check if all samples in the image are requested in exact order for a single contiguous row copy.
    const samplesPerPixel = this.getSamplesPerPixel();
    const allSamplesInOrder =
      samples.length === samplesPerPixel && samples.every((s, idx) => s === idx);
    const canFastInterleaveContiguous =
      interleave &&
      this.planarConfiguration === 1 &&
      allSamplesInOrder &&
      uniformSamples &&
      (sampleByteSizes[0] === 1 || bufferIsHostEndian) &&
      (valueArrays as TypedArray).BYTES_PER_ELEMENT === sampleByteSizes[0] &&
      bytesPerPixel === sampleByteSizes[0] * samplesPerPixel;

    const promises: Promise<void>[] = [];
    const { littleEndian } = this;
    const effectiveLittleEndian = normalizedBuffer ? HOST_LITTLE_ENDIAN : littleEndian;

    for (let yTile = minYTile; yTile < maxYTile; ++yTile) {
      for (let xTile = minXTile; xTile < maxXTile; ++xTile) {
        if (canFastInterleaveContiguous) {
          const target = valueArrays as TypedArray;
          const getPromise = this.getTileOrStrip(xTile, yTile, 0, poolOrDecoder, signal);
          promises.push(
            getPromise.then((tile) => {
              const blockHeight = this.getBlockHeight(tile.y);
              const firstLine = tile.y * tileHeight;
              const firstCol = tile.x * tileWidth;
              const lastLine = firstLine + blockHeight;
              const lastCol = (tile.x + 1) * tileWidth;

              const ymax = Math.min(
                blockHeight,
                blockHeight - (lastLine - imageWindow[3]),
                imageHeight - firstLine,
              );
              const xmax = Math.min(
                tileWidth,
                tileWidth - (lastCol - imageWindow[2]),
                imageWidth - firstCol,
              );
              const yStart = Math.max(0, imageWindow[1] - firstLine);
              const xStart = Math.max(0, imageWindow[0] - firstCol);
              if (xStart >= xmax || yStart >= ymax) {
                return;
              }
              const clippedWidth = Math.min(tileWidth, imageWidth - firstCol);
              const clippedHeight = Math.min(blockHeight, imageHeight - firstLine);
              const effectiveTileWidth = resolveTileStrideWidth(
                tile.data.byteLength,
                tileWidth,
                blockHeight,
                clippedWidth,
                clippedHeight,
                bytesPerPixel,
              );

              copyContiguousRows(
                tile.data,
                target.buffer,
                target.byteOffset,
                effectiveTileWidth * bytesPerPixel,
                windowWidth * bytesPerPixel,
                xStart * bytesPerPixel,
                (xStart + firstCol - imageWindow[0]) * bytesPerPixel,
                (xmax - xStart) * bytesPerPixel,
                yStart,
                ymax,
                firstLine - imageWindow[1],
              );
            }),
          );
          continue;
        }

        let getPromise:
          | Promise<{ x: number; y: number; sample: number; data: ArrayBuffer }>
          | undefined;
        if (this.planarConfiguration === 1) {
          getPromise = this.getTileOrStrip(xTile, yTile, 0, poolOrDecoder, signal);
        }
        for (let sampleIndex = 0; sampleIndex < samples.length; ++sampleIndex) {
          const si = sampleIndex;
          const sample = samples[sampleIndex];
          const byteSize = sampleByteSizes[si];
          const sampleBytesPerPixel = this.planarConfiguration === 2 ? byteSize : bytesPerPixel;
          if (this.planarConfiguration === 2) {
            bytesPerPixel = sampleBytesPerPixel;
            getPromise = this.getTileOrStrip(xTile, yTile, sample, poolOrDecoder, signal);
          }
          if (!getPromise) {
            throw new Error('Could not get tile or strip data.');
          }
          const sampleOffset = srcSampleOffsets[si];
          const target = interleave
            ? (valueArrays as TypedArray)
            : (valueArrays as TypedArray[])[si];
          const canBitCopy =
            (byteSize === 1 || bufferIsHostEndian) &&
            target.BYTES_PER_ELEMENT === byteSize &&
            (!interleave || uniformSamples) &&
            sampleOffset % byteSize === 0 &&
            sampleBytesPerPixel % byteSize === 0 &&
            (byteSize === 1 || byteSize === 2 || byteSize === 4 || byteSize === 8);

          const promise = getPromise.then((tile) => {
            const buffer = tile.data;
            const blockHeight = this.getBlockHeight(tile.y);
            const firstLine = tile.y * tileHeight;
            const firstCol = tile.x * tileWidth;
            const lastLine = firstLine + blockHeight;
            const lastCol = (tile.x + 1) * tileWidth;

            const ymax = Math.min(
              blockHeight,
              blockHeight - (lastLine - imageWindow[3]),
              imageHeight - firstLine,
            );
            const xmax = Math.min(
              tileWidth,
              tileWidth - (lastCol - imageWindow[2]),
              imageWidth - firstCol,
            );

            const yStart = Math.max(0, imageWindow[1] - firstLine);
            const xStart = Math.max(0, imageWindow[0] - firstCol);
            if (xStart >= xmax || yStart >= ymax) {
              return;
            }
            const clippedWidth = Math.min(tileWidth, imageWidth - firstCol);
            const clippedHeight = Math.min(blockHeight, imageHeight - firstLine);
            const effectiveTileWidth = resolveTileStrideWidth(
              buffer.byteLength,
              tileWidth,
              blockHeight,
              clippedWidth,
              clippedHeight,
              sampleBytesPerPixel,
            );

            if (canBitCopy) {
              if (!interleave && sampleBytesPerPixel === byteSize && sampleOffset === 0) {
                copyContiguousRows(
                  buffer,
                  target.buffer,
                  target.byteOffset,
                  effectiveTileWidth * byteSize,
                  windowWidth * byteSize,
                  xStart * byteSize,
                  (xStart + firstCol - imageWindow[0]) * byteSize,
                  (xmax - xStart) * byteSize,
                  yStart,
                  ymax,
                  firstLine - imageWindow[1],
                );
              } else {
                copyStridedByWidth(
                  byteSize,
                  buffer,
                  target.buffer,
                  target.byteOffset,
                  effectiveTileWidth,
                  windowWidth,
                  sampleBytesPerPixel / byteSize,
                  sampleOffset / byteSize,
                  interleave ? samples.length : 1,
                  interleave ? si : 0,
                  xStart,
                  xmax,
                  yStart,
                  ymax,
                  firstCol - imageWindow[0],
                  firstLine - imageWindow[1],
                );
              }
              return;
            }

            const dataView = new DataView(buffer);
            const reader = sampleReaders[si];

            if (interleave) {
              if (isBigIntTypedArray(target)) {
                for (let y = yStart; y < ymax; ++y) {
                  for (let x = xStart; x < xmax; ++x) {
                    const pixelOffset = (y * effectiveTileWidth + x) * sampleBytesPerPixel;
                    const value = reader.call(
                      dataView,
                      pixelOffset + sampleOffset,
                      effectiveLittleEndian,
                    );
                    const windowCoordinate =
                      (y + firstLine - imageWindow[1]) * windowWidth * samples.length +
                      (x + firstCol - imageWindow[0]) * samples.length +
                      si;
                    target[windowCoordinate] =
                      typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
                  }
                }
              } else {
                const numTarget = target as NumericTypedArray;
                for (let y = yStart; y < ymax; ++y) {
                  for (let x = xStart; x < xmax; ++x) {
                    const pixelOffset = (y * effectiveTileWidth + x) * sampleBytesPerPixel;
                    const value = reader.call(
                      dataView,
                      pixelOffset + sampleOffset,
                      effectiveLittleEndian,
                    );
                    const windowCoordinate =
                      (y + firstLine - imageWindow[1]) * windowWidth * samples.length +
                      (x + firstCol - imageWindow[0]) * samples.length +
                      si;
                    numTarget[windowCoordinate] = Number(value);
                  }
                }
              }
            } else if (isBigIntTypedArray(target)) {
              for (let y = yStart; y < ymax; ++y) {
                for (let x = xStart; x < xmax; ++x) {
                  const pixelOffset = (y * effectiveTileWidth + x) * sampleBytesPerPixel;
                  const value = reader.call(
                    dataView,
                    pixelOffset + sampleOffset,
                    effectiveLittleEndian,
                  );
                  const windowCoordinate =
                    (y + firstLine - imageWindow[1]) * windowWidth + x + firstCol - imageWindow[0];
                  (target as BigIntTypedArray)[windowCoordinate] =
                    typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
                }
              }
            } else {
              const numTarget = target as NumericTypedArray;
              for (let y = yStart; y < ymax; ++y) {
                for (let x = xStart; x < xmax; ++x) {
                  const pixelOffset = (y * effectiveTileWidth + x) * sampleBytesPerPixel;
                  const value = reader.call(
                    dataView,
                    pixelOffset + sampleOffset,
                    effectiveLittleEndian,
                  );
                  const windowCoordinate =
                    (y + firstLine - imageWindow[1]) * windowWidth + x + firstCol - imageWindow[0];
                  numTarget[windowCoordinate] = Number(value);
                }
              }
            }
          });
          promises.push(promise);
        }
      }
    }
    await Promise.all(promises);

    if (
      (width && imageWindow[2] - imageWindow[0] !== width) ||
      (height && imageWindow[3] - imageWindow[1] !== height)
    ) {
      const targetWidth = width ?? imageWindow[2] - imageWindow[0];
      const targetHeight = height ?? imageWindow[3] - imageWindow[1];
      const noData = this.getGDALNoData();
      const resampled = interleave
        ? resampleInterleaved(
            valueArrays as TypedArray,
            imageWindow[2] - imageWindow[0],
            imageWindow[3] - imageWindow[1],
            targetWidth,
            targetHeight,
            samples.length,
            resampleMethod,
            noData,
          )
        : resample(
            valueArrays as TypedArray[],
            imageWindow[2] - imageWindow[0],
            imageWindow[3] - imageWindow[1],
            targetWidth,
            targetHeight,
            resampleMethod,
            noData,
          );

      const resampledWithDimensions = resampled as ReadRasterResult;
      resampledWithDimensions.width = targetWidth;
      resampledWithDimensions.height = targetHeight;
      return resampledWithDimensions;
    }

    const valueArraysWithDimensions = valueArrays as ReadRasterResult;
    valueArraysWithDimensions.width = width || imageWindow[2] - imageWindow[0];
    valueArraysWithDimensions.height = height || imageWindow[3] - imageWindow[1];
    return valueArraysWithDimensions;
  }

  readRasters(
    options: ReadRastersOptions & { interleave: true },
  ): Promise<TypedArrayWithDimensions>;
  readRasters(
    options: ReadRastersOptions & { interleave: false },
  ): Promise<TypedArrayArrayWithDimensions>;
  readRasters(options: ReadRastersOptions & { interleave: boolean }): Promise<ReadRasterResult>;
  readRasters(options?: ReadRastersOptions): Promise<TypedArrayArrayWithDimensions>;
  async readRasters(options: ReadRastersOptions = {}): Promise<ReadRasterResult> {
    const {
      window: wnd,
      samples: inputSamples,
      pool = null,
      width,
      height,
      resampleMethod,
      fillValue,
      signal,
    } = options;
    const samples = inputSamples ? [...inputSamples] : [];
    const interleave = Boolean('interleave' in options && options.interleave);
    const imageWindow = wnd || [0, 0, this.getWidth(), this.getHeight()];

    if (imageWindow[0] > imageWindow[2] || imageWindow[1] > imageWindow[3]) {
      throw new Error('Invalid subsets');
    }

    const imageWindowWidth = imageWindow[2] - imageWindow[0];
    const imageWindowHeight = imageWindow[3] - imageWindow[1];
    const numPixels = imageWindowWidth * imageWindowHeight;
    const samplesPerPixel = this.getSamplesPerPixel();

    if (samples.length === 0) {
      for (let i = 0; i < samplesPerPixel; ++i) {
        samples.push(i);
      }
    } else {
      for (let i = 0; i < samples.length; ++i) {
        if (samples[i] >= samplesPerPixel) {
          throw new RangeError(`Invalid sample index '${samples[i]}'.`);
        }
      }
    }

    let valueArrays: TypedArray | TypedArray[];
    if (interleave) {
      const { fileDirectory } = this;
      const sampleFormat = fileDirectory.getValue('SampleFormat') as
        | ArrayLike<number>
        | number
        | undefined;
      const format =
        typeof sampleFormat === 'number'
          ? sampleFormat
          : sampleFormat && sampleFormat.length > 0
            ? Math.max(...Array.from(sampleFormat, Number))
            : 1;
      if (format !== 1 && format !== 2 && format !== 3) {
        throw new Error('Unsupported sample format for interleaved data. Must be 1, 2, or 3.');
      }
      const bitsPerSampleRaw = fileDirectory.getValue('BitsPerSample') as
        | ArrayLike<number>
        | undefined;
      const bitsPerSample = bitsPerSampleRaw
        ? Math.max(...Array.from(bitsPerSampleRaw, Number))
        : 8;
      valueArrays = arrayForType(format, bitsPerSample, numPixels * samples.length);
      if (fillValue !== undefined && fillValue !== 0 && fillValue !== 0n) {
        if (Array.isArray(fillValue)) {
          throw new Error('When reading interleaved data, fillValue must be a single value.');
        }
        fillTypedArray(valueArrays, fillValue);
      }
    } else {
      valueArrays = [];
      for (let i = 0; i < samples.length; ++i) {
        const valueArray = this.getArrayForSample(samples[i], numPixels);
        if (Array.isArray(fillValue) && i < fillValue.length) {
          fillTypedArray(valueArray, fillValue[i]);
        } else if (
          fillValue !== undefined &&
          !Array.isArray(fillValue) &&
          fillValue !== 0 &&
          fillValue !== 0n
        ) {
          fillTypedArray(valueArray, fillValue);
        }
        valueArrays.push(valueArray);
      }
    }

    const compression = Number(this.fileDirectory.getValue('Compression') || 1);
    const decoderParameters = await getDecoderParameters(
      compression,
      this.fileDirectory,
      this.littleEndian,
    );
    const poolOrDecoder = pool
      ? pool.bindParameters(compression, decoderParameters)
      : await getDecoder(compression, decoderParameters);

    return this._readRaster(
      imageWindow,
      samples,
      valueArrays,
      interleave,
      poolOrDecoder,
      width,
      height,
      resampleMethod,
      signal,
    );
  }

  readRGB(options: ReadRGBOptions & { interleave: true }): Promise<TypedArrayWithDimensions>;
  readRGB(options: ReadRGBOptions & { interleave: false }): Promise<TypedArrayArrayWithDimensions>;
  readRGB(options: ReadRGBOptions & { interleave: boolean }): Promise<ReadRasterResult>;
  readRGB(options?: ReadRGBOptions): Promise<TypedArrayArrayWithDimensions>;
  async readRGB(options: ReadRGBOptions = {}): Promise<ReadRasterResult> {
    const {
      window,
      pool = null,
      width,
      height,
      resampleMethod,
      enableAlpha = false,
      signal,
    } = options;
    const interleave = ('interleave' in options && options.interleave) ?? false;
    const imageWindow = window || [0, 0, this.getWidth(), this.getHeight()];

    if (imageWindow[0] > imageWindow[2] || imageWindow[1] > imageWindow[3]) {
      throw new Error('Invalid subsets');
    }

    const pi = this.fileDirectory.getValue('PhotometricInterpretation');

    if (pi === photometricInterpretations.RGB) {
      let s = [0, 1, 2];
      const extraSamples = this.fileDirectory.getValue('ExtraSamples') as
        | ArrayLike<number>
        | undefined;
      if (extraSamples && extraSamples[0] !== ExtraSamplesValues.Unspecified && enableAlpha) {
        s = [];
        const bitsPerSample = (this.fileDirectory.getValue('BitsPerSample') ||
          []) as ArrayLike<number>;
        for (let i = 0; i < bitsPerSample.length; i += 1) {
          s.push(i);
        }
      }
      return this.readRasters({
        window,
        interleave,
        samples: s,
        pool,
        width,
        height,
        resampleMethod,
        signal,
      });
    }

    let samples: number[];
    switch (pi) {
      case photometricInterpretations.WhiteIsZero:
      case photometricInterpretations.BlackIsZero:
      case photometricInterpretations.Palette:
        samples = [0];
        break;
      case photometricInterpretations.CMYK:
        samples = [0, 1, 2, 3];
        break;
      case photometricInterpretations.YCbCr:
      case photometricInterpretations.CIELab:
        samples = [0, 1, 2];
        break;
      default:
        throw new Error('Invalid or unsupported photometric interpretation.');
    }

    const { fileDirectory } = this;
    const raster = await this.readRasters({
      window: imageWindow,
      interleave: true,
      samples,
      pool,
      width,
      height,
      resampleMethod,
      signal,
    });

    const max = 2 ** this.getBitsPerSample(0) - 1;
    let data: Uint8Array | Uint8ClampedArray | TypedArray[];
    switch (pi) {
      case photometricInterpretations.WhiteIsZero:
        data = fromWhiteIsZero(raster, max);
        break;
      case photometricInterpretations.BlackIsZero:
        data = fromBlackIsZero(raster, max);
        break;
      case photometricInterpretations.Palette:
        data = fromPalette(raster, (await fileDirectory.loadValue('ColorMap')) as Uint16Array);
        break;
      case photometricInterpretations.CMYK:
        data = fromCMYK(raster);
        break;
      case photometricInterpretations.YCbCr:
        data = fromYCbCr(raster);
        break;
      case photometricInterpretations.CIELab:
        data = fromCIELab(raster);
        break;
      default:
        throw new Error('Unsupported photometric interpretation.');
    }

    if (!interleave) {
      const rgb = data as Uint8Array | Uint8ClampedArray;
      const red = new Uint8Array(rgb.length / 3);
      const green = new Uint8Array(rgb.length / 3);
      const blue = new Uint8Array(rgb.length / 3);
      for (let i = 0, j = 0; i < rgb.length; i += 3, ++j) {
        red[j] = rgb[i];
        green[j] = rgb[i + 1];
        blue[j] = rgb[i + 2];
      }
      data = [red, green, blue];
    }

    const dataWithDimensions = data as ReadRasterResult;
    dataWithDimensions.width = raster.width;
    dataWithDimensions.height = raster.height;
    return dataWithDimensions;
  }

  async getTiePoints(): Promise<TiePoint[]> {
    if (!this.fileDirectory.hasTag('ModelTiepoint')) {
      return [];
    }
    const modelTiePoint = (await this.fileDirectory.loadValue('ModelTiepoint')) as
      | ArrayLike<number>
      | undefined;
    if (!modelTiePoint || typeof modelTiePoint !== 'object') {
      throw new Error('Expected ModelTiepoint to be an array or typed array.');
    }

    const tiePoints: TiePoint[] = [];
    for (let i = 0; i < modelTiePoint.length; i += 6) {
      tiePoints.push({
        i: modelTiePoint[i],
        j: modelTiePoint[i + 1],
        k: modelTiePoint[i + 2],
        x: modelTiePoint[i + 3],
        y: modelTiePoint[i + 4],
        z: modelTiePoint[i + 5],
      });
    }
    return tiePoints;
  }

  async getGDALMetadata(sample: number | null = null): Promise<Record<string, string> | null> {
    const metadata: Record<string, string> = {};
    if (!this.fileDirectory.hasTag('GDAL_METADATA')) {
      return null;
    }
    const rawXml = (await this.fileDirectory.loadValue('GDAL_METADATA')) as string;
    let items = findTagsByName(rawXml, 'Item');

    if (sample === null) {
      items = items.filter((item) => getAttribute(item, 'sample') === undefined);
    } else {
      items = items.filter((item) => Number(getAttribute(item, 'sample')) === sample);
    }

    for (const item of items) {
      const name = getAttribute(item, 'name');
      if (name !== undefined) {
        metadata[name] = item.inner;
      }
    }
    return metadata;
  }

  getGDALNoData(): number | null {
    const str =
      this.fileDirectory.hasTag('GDAL_NODATA') &&
      (this.fileDirectory.getValue('GDAL_NODATA') as string | undefined);
    if (!str) {
      return null;
    }
    const clean = str.endsWith('\u0000') ? str.slice(0, -1) : str;
    if (!clean) {
      return null;
    }
    return Number(clean);
  }

  getOrigin(): [number, number, number] {
    const tiePoints = this.fileDirectory.getValue('ModelTiepoint') as ArrayLike<number> | undefined;
    const modelPixelScale = this.fileDirectory.getValue('ModelPixelScale') as
      | ArrayLike<number>
      | undefined;
    const modelTransformation = this.fileDirectory.getValue('ModelTransformation') as
      | ArrayLike<number>
      | undefined;
    if (tiePoints && tiePoints.length === 6 && modelPixelScale) {
      return [
        tiePoints[3] - tiePoints[0] * modelPixelScale[0],
        tiePoints[4] + tiePoints[1] * modelPixelScale[1],
        tiePoints[5] - tiePoints[2] * (modelPixelScale[2] || 0),
      ];
    }
    if (
      tiePoints &&
      tiePoints.length === 6 &&
      tiePoints[0] === 0 &&
      tiePoints[1] === 0 &&
      tiePoints[2] === 0
    ) {
      return [tiePoints[3], tiePoints[4], tiePoints[5]];
    }
    if (modelTransformation) {
      return [modelTransformation[3], modelTransformation[7], modelTransformation[11]];
    }
    throw new Error('The image does not have an affine transformation.');
  }

  getResolution(referenceImage: GeoTIFFImage | null = null): [number, number, number] {
    const modelPixelScale = this.fileDirectory.getValue('ModelPixelScale') as
      | ArrayLike<number>
      | undefined;
    const modelTransformation = this.fileDirectory.getValue('ModelTransformation') as
      | ArrayLike<number>
      | undefined;

    if (modelPixelScale) {
      return [modelPixelScale[0], -modelPixelScale[1], modelPixelScale[2]];
    }
    if (modelTransformation) {
      if (modelTransformation[1] === 0 && modelTransformation[4] === 0) {
        return [modelTransformation[0], modelTransformation[5], modelTransformation[10]];
      }
      return [
        Math.sqrt(
          modelTransformation[0] * modelTransformation[0] +
            modelTransformation[4] * modelTransformation[4],
        ),
        -Math.sqrt(
          modelTransformation[1] * modelTransformation[1] +
            modelTransformation[5] * modelTransformation[5],
        ),
        modelTransformation[10],
      ];
    }

    if (referenceImage) {
      const [refResX, refResY, refResZ] = referenceImage.getResolution();
      return [
        (refResX * referenceImage.getWidth()) / this.getWidth(),
        (refResY * referenceImage.getHeight()) / this.getHeight(),
        (refResZ * referenceImage.getWidth()) / this.getWidth(),
      ];
    }

    throw new Error('The image does not have an affine transformation.');
  }

  pixelIsArea(): boolean {
    return this.getGeoKeys()?.GTRasterTypeGeoKey === 1;
  }

  getBoundingBox(tilegrid = false): [number, number, number, number] {
    const height = this.getHeight();
    const width = this.getWidth();

    const modelTransformation = this.fileDirectory.getValue('ModelTransformation') as
      | ArrayLike<number>
      | undefined;
    if (modelTransformation && !tilegrid) {
      const [a, b, , d, e, f, , h] = Array.from(modelTransformation);

      const corners: Array<[number, number]> = [
        [0, 0],
        [0, height],
        [width, 0],
        [width, height],
      ];

      const projected = corners.map(([I, J]) => [d + a * I + b * J, h + e * I + f * J]);
      const xs = projected.map((pt) => pt[0]);
      const ys = projected.map((pt) => pt[1]);

      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }

    const origin = this.getOrigin();
    const resolution = this.getResolution();

    const x1 = origin[0];
    const y1 = origin[1];

    const x2 = x1 + resolution[0] * width;
    const y2 = y1 + resolution[1] * height;

    return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
  }
}

export default GeoTIFFImage;
