import { isBigIntTypedArray } from '../binary/utils.js';
import type { NumericTypedArray, TypedArray } from '../types.js';
import type { SampleReader } from './sample-format.js';

/**
 * Clipped intersection geometry between a decoded tile/strip and the requested image window.
 */
export interface TileWindowRegion {
  readonly xStart: number;
  readonly xEnd: number;
  readonly yStart: number;
  readonly yEnd: number;
  readonly xDstOffset: number;
  readonly yDstOffset: number;
  readonly effectiveTileWidth: number;
}

/**
 * Resolves the actual row pixel stride of a decoded edge tile/strip.
 *
 * @remarks
 * Some encoders (e.g. WebP/JPEG edge tiles) omit right-edge padding and return a buffer
 * sized to `clippedWidth` rather than the nominal `tileWidth`.
 */
export function resolveTileStrideWidth(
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
    if (
      byteLength === clippedWidth * blockHeight * bytesPerPixel ||
      byteLength < tileWidth * clippedHeight * bytesPerPixel
    ) {
      return clippedWidth;
    }
  }
  return tileWidth;
}

/**
 * Computes the clipped copy bounds for a tile/strip intersecting `imageWindow`,
 * or returns `null` if the intersection is empty.
 */
export function computeTileWindowRegion(
  tileX: number,
  tileY: number,
  tileWidth: number,
  tileHeight: number,
  blockHeight: number,
  imageWidth: number,
  imageHeight: number,
  imageWindow: number[],
  bufferByteLength: number,
  bytesPerPixel: number,
): TileWindowRegion | null {
  const firstLine = tileY * tileHeight;
  const firstCol = tileX * tileWidth;
  const lastLine = firstLine + blockHeight;
  const lastCol = firstCol + tileWidth;

  const yEnd = Math.min(
    blockHeight,
    blockHeight - (lastLine - imageWindow[3]),
    imageHeight - firstLine,
  );
  const xEnd = Math.min(tileWidth, tileWidth - (lastCol - imageWindow[2]), imageWidth - firstCol);
  const yStart = Math.max(0, imageWindow[1] - firstLine);
  const xStart = Math.max(0, imageWindow[0] - firstCol);

  if (xStart >= xEnd || yStart >= yEnd) {
    return null;
  }

  const clippedWidth = Math.min(tileWidth, imageWidth - firstCol);
  const clippedHeight = Math.min(blockHeight, imageHeight - firstLine);
  const effectiveTileWidth = resolveTileStrideWidth(
    bufferByteLength,
    tileWidth,
    blockHeight,
    clippedWidth,
    clippedHeight,
    bytesPerPixel,
  );

  return {
    xStart,
    xEnd,
    yStart,
    yEnd,
    xDstOffset: firstCol - imageWindow[0],
    yDstOffset: firstLine - imageWindow[1],
    effectiveTileWidth,
  };
}

/**
 * Copies contiguous pixel rows directly via `Uint8Array.prototype.set`.
 */
export function copyContiguousRows(
  srcBuffer: ArrayBuffer,
  dstBuffer: ArrayBufferLike,
  dstBufferByteOffset: number,
  srcRowStrideBytes: number,
  dstRowStrideBytes: number,
  srcXStartBytes: number,
  dstXStartBytes: number,
  rowCopyBytes: number,
  yStart: number,
  yEnd: number,
  yDstOffset: number,
): void {
  if (rowCopyBytes <= 0 || yStart >= yEnd) {
    return;
  }
  const src = new Uint8Array(srcBuffer);
  const dst = new Uint8Array(dstBuffer, dstBufferByteOffset);
  for (let y = yStart; y < yEnd; ++y) {
    const srcStart = y * srcRowStrideBytes + srcXStartBytes;
    const dstStart = (y + yDstOffset) * dstRowStrideBytes + dstXStartBytes;
    dst.set(src.subarray(srcStart, srcStart + rowCopyBytes), dstStart);
  }
}

function copyStridedElements(
  src: Uint8Array | Uint16Array | Uint32Array,
  dst: Uint8Array | Uint16Array | Uint32Array,
  region: TileWindowRegion,
  windowWidth: number,
  srcElemStride: number,
  srcSampleElemOffset: number,
  dstElemStride: number,
  dstSampleElemOffset: number,
): void {
  const { xStart, xEnd, yStart, yEnd, xDstOffset, yDstOffset, effectiveTileWidth } = region;
  if (dstElemStride === 1) {
    for (let y = yStart; y < yEnd; ++y) {
      let srcIdx = (y * effectiveTileWidth + xStart) * srcElemStride + srcSampleElemOffset;
      let dstIdx = (y + yDstOffset) * windowWidth + xStart + xDstOffset;
      for (let x = xStart; x < xEnd; ++x, srcIdx += srcElemStride, ++dstIdx) {
        dst[dstIdx] = src[srcIdx];
      }
    }
    return;
  }
  for (let y = yStart; y < yEnd; ++y) {
    let srcIdx = (y * effectiveTileWidth + xStart) * srcElemStride + srcSampleElemOffset;
    let dstIdx =
      ((y + yDstOffset) * windowWidth + xStart + xDstOffset) * dstElemStride + dstSampleElemOffset;
    for (let x = xStart; x < xEnd; ++x, srcIdx += srcElemStride, dstIdx += dstElemStride) {
      dst[dstIdx] = src[srcIdx];
    }
  }
}

/**
 * Copies strided host-endian 1-, 2-, 4-, or 8-byte sample elements from a tile buffer
 * into the target raster `TypedArray` buffer without per-sample `DataView` overhead.
 */
export function copyStridedByWidth(
  byteWidth: number,
  srcBuffer: ArrayBuffer,
  dstBuffer: ArrayBufferLike,
  dstBufferByteOffset: number,
  region: TileWindowRegion,
  windowWidth: number,
  srcElemStride: number,
  srcSampleElemOffset: number,
  dstElemStride: number,
  dstSampleElemOffset: number,
): void {
  const dstBytes = dstBuffer.byteLength - dstBufferByteOffset;
  switch (byteWidth) {
    case 1:
      copyStridedElements(
        new Uint8Array(srcBuffer),
        new Uint8Array(dstBuffer, dstBufferByteOffset),
        region,
        windowWidth,
        srcElemStride,
        srcSampleElemOffset,
        dstElemStride,
        dstSampleElemOffset,
      );
      break;
    case 2:
      copyStridedElements(
        new Uint16Array(srcBuffer, 0, srcBuffer.byteLength >> 1),
        new Uint16Array(dstBuffer, dstBufferByteOffset, dstBytes >> 1),
        region,
        windowWidth,
        srcElemStride,
        srcSampleElemOffset,
        dstElemStride,
        dstSampleElemOffset,
      );
      break;
    case 4:
      copyStridedElements(
        new Uint32Array(srcBuffer, 0, srcBuffer.byteLength >> 2),
        new Uint32Array(dstBuffer, dstBufferByteOffset, dstBytes >> 2),
        region,
        windowWidth,
        srcElemStride,
        srcSampleElemOffset,
        dstElemStride,
        dstSampleElemOffset,
      );
      break;
    case 8: {
      const src = new Uint32Array(srcBuffer, 0, srcBuffer.byteLength >> 2);
      const dst = new Uint32Array(dstBuffer, dstBufferByteOffset, dstBytes >> 2);
      const { xStart, xEnd, yStart, yEnd, xDstOffset, yDstOffset, effectiveTileWidth } = region;
      const srcU32Stride = srcElemStride * 2;
      const srcU32Offset = srcSampleElemOffset * 2;
      const dstU32Stride = dstElemStride * 2;
      const dstU32Offset = dstSampleElemOffset * 2;
      for (let y = yStart; y < yEnd; ++y) {
        let srcIdx = (y * effectiveTileWidth + xStart) * srcU32Stride + srcU32Offset;
        let dstIdx =
          ((y + yDstOffset) * windowWidth + xStart + xDstOffset) * dstU32Stride + dstU32Offset;
        for (let x = xStart; x < xEnd; ++x, srcIdx += srcU32Stride, dstIdx += dstU32Stride) {
          dst[dstIdx] = src[srcIdx];
          dst[dstIdx + 1] = src[srcIdx + 1];
        }
      }
      break;
    }
    default:
      throw new Error(`Unsupported sample byte width: ${byteWidth}`);
  }
}

/**
 * General-purpose endian-converting fallback that copies one sample channel from a tile
 * using a `DataView` reader (handles cross-endianness, mixed sample widths, and type widening).
 */
export function copyWithDataView(
  buffer: ArrayBuffer,
  target: TypedArray,
  reader: SampleReader,
  littleEndian: boolean,
  region: TileWindowRegion,
  windowWidth: number,
  sampleBytesPerPixel: number,
  sampleOffset: number,
  dstStride: number,
  dstSampleOffset: number,
): void {
  const dataView = new DataView(buffer);
  const { xStart, xEnd, yStart, yEnd, xDstOffset, yDstOffset, effectiveTileWidth } = region;

  if (isBigIntTypedArray(target)) {
    for (let y = yStart; y < yEnd; ++y) {
      const dstRowBase = (y + yDstOffset) * windowWidth * dstStride;
      for (let x = xStart; x < xEnd; ++x) {
        const pixelOffset = (y * effectiveTileWidth + x) * sampleBytesPerPixel;
        const value = reader.call(dataView, pixelOffset + sampleOffset, littleEndian);
        const dstIdx = dstRowBase + (x + xDstOffset) * dstStride + dstSampleOffset;
        target[dstIdx] = typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
      }
    }
    return;
  }

  const numTarget = target as NumericTypedArray;
  for (let y = yStart; y < yEnd; ++y) {
    const dstRowBase = (y + yDstOffset) * windowWidth * dstStride;
    for (let x = xStart; x < xEnd; ++x) {
      const pixelOffset = (y * effectiveTileWidth + x) * sampleBytesPerPixel;
      const value = reader.call(dataView, pixelOffset + sampleOffset, littleEndian);
      const dstIdx = dstRowBase + (x + xDstOffset) * dstStride + dstSampleOffset;
      numTarget[dstIdx] = Number(value);
    }
  }
}
