import { type FieldType, fieldTypes } from '../globals.js';
import type { TypedArray } from '../types.js';

/** Decoded value produced by {@link readFieldValues}. */
export type FieldReadResult = TypedArray | string | number | bigint;

const utf8Decoder = new TextDecoder('utf-8');

/**
 * Decodes a TIFF `ASCII` byte sequence as UTF-8, stripping a single trailing NUL terminator.
 */
function decodeAsciiBytes(bytes: Uint8Array): string {
  const end = bytes.length > 0 && bytes[bytes.length - 1] === 0 ? bytes.length - 1 : bytes.length;
  return utf8Decoder.decode(bytes.subarray(0, end));
}

/**
 * Allocates a `TypedArray` appropriate for storing `count` values of the given TIFF field type.
 *
 * @param fieldType - TIFF field type code.
 * @param count - Number of field entries (`RATIONAL`/`SRATIONAL` allocate `count * 2` elements).
 * @returns Newly allocated `TypedArray`.
 * @throws {@link RangeError} If `fieldType` is not recognized.
 */
export function createSampleArray(fieldType: FieldType, count: number): TypedArray {
  switch (fieldType) {
    case fieldTypes.BYTE:
    case fieldTypes.ASCII:
    case fieldTypes.UNDEFINED:
      return new Uint8Array(count);
    case fieldTypes.SBYTE:
      return new Int8Array(count);
    case fieldTypes.SHORT:
      return new Uint16Array(count);
    case fieldTypes.SSHORT:
      return new Int16Array(count);
    case fieldTypes.LONG:
    case fieldTypes.IFD:
      return new Uint32Array(count);
    case fieldTypes.SLONG:
      return new Int32Array(count);
    case fieldTypes.LONG8:
    case fieldTypes.IFD8:
      return new BigUint64Array(count);
    case fieldTypes.SLONG8:
      return new BigInt64Array(count);
    case fieldTypes.RATIONAL:
      return new Uint32Array(count * 2);
    case fieldTypes.SRATIONAL:
      return new Int32Array(count * 2);
    case fieldTypes.FLOAT:
      return new Float32Array(count);
    case fieldTypes.DOUBLE:
      return new Float64Array(count);
    default:
      throw new RangeError(`Invalid field type: ${fieldType}`);
  }
}

/**
 * Reads a single scalar value of `fieldType` from `view` at `localOffset`.
 *
 * @param view - Source `DataView`.
 * @param fieldType - TIFF field type code.
 * @param localOffset - Byte offset relative to `view`.
 * @param littleEndian - Byte order of the TIFF file.
 * @returns Decoded numeric or `bigint` scalar.
 * @throws {@link RangeError} If `fieldType` is not recognized.
 */
export function readScalarValue(
  view: DataView,
  fieldType: FieldType,
  localOffset: number,
  littleEndian: boolean,
): number | bigint {
  switch (fieldType) {
    case fieldTypes.BYTE:
    case fieldTypes.ASCII:
    case fieldTypes.UNDEFINED:
      return view.getUint8(localOffset);
    case fieldTypes.SBYTE:
      return view.getInt8(localOffset);
    case fieldTypes.SHORT:
      return view.getUint16(localOffset, littleEndian);
    case fieldTypes.SSHORT:
      return view.getInt16(localOffset, littleEndian);
    case fieldTypes.LONG:
    case fieldTypes.IFD:
    case fieldTypes.RATIONAL:
      return view.getUint32(localOffset, littleEndian);
    case fieldTypes.SLONG:
    case fieldTypes.SRATIONAL:
      return view.getInt32(localOffset, littleEndian);
    case fieldTypes.LONG8:
    case fieldTypes.IFD8:
      return view.getBigUint64(localOffset, littleEndian);
    case fieldTypes.SLONG8:
      return view.getBigInt64(localOffset, littleEndian);
    case fieldTypes.FLOAT:
      return view.getFloat32(localOffset, littleEndian);
    case fieldTypes.DOUBLE:
      return view.getFloat64(localOffset, littleEndian);
    default:
      throw new RangeError(`Invalid field type: ${fieldType}`);
  }
}

/**
 * Reads one or more TIFF IFD field values from `view` at `localOffset`.
 *
 * @param outValues - Optional pre-allocated destination `TypedArray` (forces array output).
 * @param view - Source `DataView`.
 * @param littleEndian - Byte order of the TIFF file.
 * @param fieldType - TIFF field type code.
 * @param count - Number of elements to decode.
 * @param localOffset - Byte offset relative to `view`.
 * @param isArray - When `true`, single-element non-ASCII tags stay wrapped in a `TypedArray`.
 * @returns Decoded scalar, string, or `TypedArray`.
 */
export function readFieldValues(
  outValues: TypedArray | null,
  view: DataView,
  littleEndian: boolean,
  fieldType: FieldType,
  count: number,
  localOffset: number,
  isArray: true,
): TypedArray;
export function readFieldValues(
  outValues: TypedArray | null,
  view: DataView,
  littleEndian: boolean,
  fieldType: FieldType,
  count: number,
  localOffset: number,
  isArray?: boolean,
): FieldReadResult;
export function readFieldValues(
  outValues: TypedArray | null,
  view: DataView,
  littleEndian: boolean,
  fieldType: FieldType,
  count: number,
  localOffset: number,
  isArray = false,
): FieldReadResult {
  if (fieldType === fieldTypes.ASCII && outValues === null) {
    return decodeAsciiBytes(new Uint8Array(view.buffer, view.byteOffset + localOffset, count));
  }

  const isRational = fieldType === fieldTypes.RATIONAL || fieldType === fieldTypes.SRATIONAL;
  if (
    count === 1 &&
    !isArray &&
    !isRational &&
    fieldType !== fieldTypes.ASCII &&
    outValues === null
  ) {
    return readScalarValue(view, fieldType, localOffset, littleEndian);
  }

  const values = outValues ?? createSampleArray(fieldType, count);
  switch (fieldType) {
    case fieldTypes.BYTE:
    case fieldTypes.ASCII:
    case fieldTypes.UNDEFINED: {
      (values as Uint8Array).set(new Uint8Array(view.buffer, view.byteOffset + localOffset, count));
      break;
    }
    case fieldTypes.SBYTE: {
      (values as Int8Array).set(new Int8Array(view.buffer, view.byteOffset + localOffset, count));
      break;
    }
    case fieldTypes.SHORT: {
      const out = values as Uint16Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 2) {
        out[i] = view.getUint16(off, littleEndian);
      }
      break;
    }
    case fieldTypes.SSHORT: {
      const out = values as Int16Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 2) {
        out[i] = view.getInt16(off, littleEndian);
      }
      break;
    }
    case fieldTypes.LONG:
    case fieldTypes.IFD: {
      const out = values as Uint32Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 4) {
        out[i] = view.getUint32(off, littleEndian);
      }
      break;
    }
    case fieldTypes.SLONG: {
      const out = values as Int32Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 4) {
        out[i] = view.getInt32(off, littleEndian);
      }
      break;
    }
    case fieldTypes.LONG8:
    case fieldTypes.IFD8: {
      const out = values as BigUint64Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 8) {
        out[i] = view.getBigUint64(off, littleEndian);
      }
      break;
    }
    case fieldTypes.SLONG8: {
      const out = values as BigInt64Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 8) {
        out[i] = view.getBigInt64(off, littleEndian);
      }
      break;
    }
    case fieldTypes.RATIONAL: {
      const out = values as Uint32Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 8) {
        out[i * 2] = view.getUint32(off, littleEndian);
        out[i * 2 + 1] = view.getUint32(off + 4, littleEndian);
      }
      break;
    }
    case fieldTypes.SRATIONAL: {
      const out = values as Int32Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 8) {
        out[i * 2] = view.getInt32(off, littleEndian);
        out[i * 2 + 1] = view.getInt32(off + 4, littleEndian);
      }
      break;
    }
    case fieldTypes.FLOAT: {
      const out = values as Float32Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 4) {
        out[i] = view.getFloat32(off, littleEndian);
      }
      break;
    }
    case fieldTypes.DOUBLE: {
      const out = values as Float64Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 8) {
        out[i] = view.getFloat64(off, littleEndian);
      }
      break;
    }
    default:
      throw new RangeError(`Invalid field type: ${fieldType}`);
  }

  if (fieldType === fieldTypes.ASCII) {
    return decodeAsciiBytes(values as Uint8Array);
  }
  return count === 1 && !isArray && !isRational ? values[0] : values;
}
