import { isBigIntTypedArray } from '../binary/utils.js';
import type { TypedArray } from '../types.js';

/** Bound `DataView` getter function used to read a single sample value. */
export type SampleReader = (
  this: DataView,
  byteOffset: number,
  littleEndian?: boolean,
) => number | bigint;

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

/**
 * Returns the power-of-two container byte width needed to store a sample of `bits` bit depth.
 *
 * @param bits - Sample bit depth (`BitsPerSample[i]`).
 * @returns Container byte width (`1`, `2`, `4`, `8`, or `Math.ceil(bits / 8)`).
 */
export function getSampleByteWidth(bits: number): number {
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

/**
 * Allocates or wraps a `TypedArray` matching a TIFF `SampleFormat` and `BitsPerSample`.
 *
 * @param format - TIFF `SampleFormat` (`1` = unsigned int, `2` = signed int, `3` = IEEE float).
 * @param bitsPerSample - Bit depth of the sample.
 * @param sizeOrData - Element count to allocate, or an existing `ArrayBuffer` to view.
 * @returns A matching `TypedArray`.
 * @throws {@link Error} If the format / bit-depth combination is unsupported.
 */
export function arrayForType(
  format: 1 | 2 | 3,
  bitsPerSample: number,
  sizeOrData: number | ArrayBuffer,
): TypedArray {
  let Ctor: SampleTypedArrayConstructor | undefined;
  switch (format) {
    case 1:
      if (bitsPerSample <= 8) Ctor = Uint8Array;
      else if (bitsPerSample <= 16) Ctor = Uint16Array;
      else if (bitsPerSample <= 32) Ctor = Uint32Array;
      else if (bitsPerSample <= 64) Ctor = BigUint64Array;
      break;
    case 2:
      if (bitsPerSample <= 8) Ctor = Int8Array;
      else if (bitsPerSample <= 16) Ctor = Int16Array;
      else if (bitsPerSample <= 32) Ctor = Int32Array;
      else if (bitsPerSample <= 64) Ctor = BigInt64Array;
      break;
    case 3:
      if (bitsPerSample === 16) Ctor = Float16Array;
      else if (bitsPerSample === 32) Ctor = Float32Array;
      else if (bitsPerSample === 64) Ctor = Float64Array;
      break;
  }

  if (Ctor) {
    if (typeof sizeOrData === 'number') {
      return new Ctor(sizeOrData);
    }
    if (sizeOrData instanceof ArrayBuffer) {
      return new Ctor(sizeOrData);
    }
  }
  throw new Error(`Unsupported data format/bitsPerSample: format=${format}, bits=${bitsPerSample}`);
}

/**
 * Returns the `DataView` prototype method that reads a single sample of the given format and width.
 *
 * @param format - TIFF `SampleFormat` (`1`, `2`, or `3`).
 * @param bitsPerSample - Bit depth of the sample.
 * @returns Matching `DataView.prototype.get*` method.
 * @throws {@link Error} If the format / bit-depth combination is unsupported.
 */
export function getDataViewReader(format: number, bitsPerSample: number): SampleReader {
  switch (format) {
    case 1:
      if (bitsPerSample <= 8) return DataView.prototype.getUint8;
      if (bitsPerSample <= 16) return DataView.prototype.getUint16;
      if (bitsPerSample <= 32) return DataView.prototype.getUint32;
      if (bitsPerSample <= 64) return DataView.prototype.getBigUint64;
      break;
    case 2:
      if (bitsPerSample <= 8) return DataView.prototype.getInt8;
      if (bitsPerSample <= 16) return DataView.prototype.getInt16;
      if (bitsPerSample <= 32) return DataView.prototype.getInt32;
      if (bitsPerSample <= 64) return DataView.prototype.getBigInt64;
      break;
    case 3:
      if (bitsPerSample === 16) return DataView.prototype.getFloat16;
      if (bitsPerSample === 32) return DataView.prototype.getFloat32;
      if (bitsPerSample === 64) return DataView.prototype.getFloat64;
      break;
  }
  throw new Error(`Unsupported data format/bitsPerSample: format=${format}, bits=${bitsPerSample}`);
}

/**
 * Fills either a numeric or `BigInt` `TypedArray` with a uniform fill value.
 *
 * @param array - Destination `TypedArray`.
 * @param value - Value to broadcast across all elements.
 */
export function fillTypedArray(array: TypedArray, value: number | bigint): void {
  if (isBigIntTypedArray(array)) {
    array.fill(typeof value === 'bigint' ? value : BigInt(Math.trunc(value)));
  } else {
    array.fill(Number(value));
  }
}

/**
 * Returns `true` when samples are packed at a non-native bit width (e.g. 1..7, 10, 12, 14, 24 bits)
 * and must be unpacked into byte-aligned `TypedArray` containers before pixel extraction.
 *
 * @param format - TIFF `SampleFormat` (`1`, `2`, or `3`).
 * @param bitsPerSample - Sample bit depth.
 */
export function needsNormalization(format: number, bitsPerSample: number): boolean {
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
