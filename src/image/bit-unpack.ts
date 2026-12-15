import type { BigIntTypedArray, NumericTypedArray } from '../types.js';
import { arrayForType } from './sample-format.js';

/**
 * Reads an unsigned `bitsPerSample`-bit (1..32) integer starting at `bitOffset`
 * from a big-endian bit-packed byte stream, handling values that span up to 5 bytes.
 */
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

/**
 * Unpacks a bit-packed tile/strip buffer (non-byte-aligned integer bit depths)
 * into a host-endian byte-aligned `ArrayBuffer` backed by a native `TypedArray`.
 *
 * @remarks
 * TIFF scanlines are padded to byte boundaries at the end of each row.
 * Signed (`format === 2`) samples are two's-complement sign-extended to the target container width.
 *
 * @param inBuffer - Raw decoded bit-packed tile or strip bytes.
 * @param format - TIFF `SampleFormat` (`1` = unsigned, `2` = signed, `3` = float).
 * @param planarConfiguration - `1` for chunky (interleaved) or `2` for planar.
 * @param samplesPerPixel - Total samples per pixel in the image.
 * @param bitsPerSample - Packed bit width per sample.
 * @param tileWidth - Width of the tile/strip in pixels.
 * @param tileHeight - Height of the tile/strip in pixels.
 * @returns Host-endian `ArrayBuffer` with each sample aligned to its native `TypedArray` slot.
 */
export function normalizeArray(
  inBuffer: ArrayBuffer,
  format: 1 | 2 | 3,
  planarConfiguration: 1 | 2,
  samplesPerPixel: number,
  bitsPerSample: number,
  tileWidth: number,
  tileHeight: number,
): ArrayBuffer {
  const src = new Uint8Array(inBuffer);
  const samplesToTransfer = planarConfiguration === 2 ? 1 : samplesPerPixel;
  const outArray = arrayForType(format, bitsPerSample, tileHeight * tileWidth * samplesToTransfer);

  if (format === 1 || format === 2) {
    const pixelBitSkip = samplesToTransfer * bitsPerSample;
    const rawBitsPerLine = tileWidth * pixelBitSkip;
    const bitsPerLine = (rawBitsPerLine & 7) !== 0 ? (rawBitsPerLine + 7) & ~7 : rawBitsPerLine;
    const isSigned = format === 2;

    if (bitsPerSample <= 32) {
      const target = outArray as NumericTypedArray;
      const bitMask = bitsPerSample === 32 ? 0xffffffff : ((1 << bitsPerSample) - 1) >>> 0;
      const signShift = 32 - bitsPerSample;

      for (let y = 0; y < tileHeight; ++y) {
        const lineBitOffset = y * bitsPerLine;
        for (let x = 0; x < tileWidth; ++x) {
          const pixelBitOffset = lineBitOffset + x * pixelBitSkip;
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

      for (let y = 0; y < tileHeight; ++y) {
        const lineBitOffset = y * bitsPerLine;
        for (let x = 0; x < tileWidth; ++x) {
          const pixelBitOffset = lineBitOffset + x * pixelBitSkip;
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
