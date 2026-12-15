/*
 * Based in part on UTIF.js (MIT License):
 * https://github.com/photopea/UTIF.js/blob/master/LICENSE
 */
import { typeMap } from '../binary/utils.js';
import { type FieldTypeName, fieldTagTypes, fieldTypes, getFieldTypeSize } from '../globals.js';
import type { TypedArray } from '../types.js';

const TIFF_HEADER_SIZE = 8;
const IFD_ENTRY_SIZE = 12;
const INLINE_DATA_LIMIT = 4;

/**
 * Ensures an ASCII tag value (string or string array) is NUL-terminated per the TIFF specification.
 */
export function normalizeAsciiValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        const str = String(entry);
        return str.endsWith('\u0000') ? str : `${str}\u0000`;
      })
      .join('');
  }
  const str = String(value);
  return str.endsWith('\u0000') ? str : `${str}\u0000`;
}

function resolveWriteTagType(tagCode: number, value: unknown): FieldTypeName {
  const typeName = fieldTagTypes[tagCode];
  if (!typeName) {
    throw new Error(`unknown type of tag: ${tagCode}`);
  }
  if (typeName === 'SHORT' && (tagCode === 256 || tagCode === 257)) {
    if ((value as number[]).some((v) => v > 0xffff)) {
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

/**
 * Computes the word-aligned byte offset immediately following a serialized IFD
 * and all of its out-of-line tag values.
 *
 * @param startOffset - Byte offset where the IFD begins.
 * @param ifd - Map of numeric TIFF tag codes to tag values.
 * @returns Byte offset immediately after the IFD payload.
 */
export function measureIfdEndOffset(startOffset: number, ifd: Record<number, unknown>): number {
  const keys = getSortedIfdKeys(ifd);
  let outOfLineOffset = startOffset + 2 + IFD_ENTRY_SIZE * keys.length + 4;

  for (const tagCode of keys) {
    let value = ifd[tagCode];
    if (value === undefined) {
      throw new Error(`failed to get value for key ${tagCode}`);
    }
    const typeName = resolveWriteTagType(tagCode, value);
    if (typeName === 'ASCII') {
      value = normalizeAsciiValue(value);
    }
    const byteLength =
      getFieldTypeSize(fieldTypes[typeName]) * (value as ArrayLike<unknown>).length;
    if (byteLength > INLINE_DATA_LIMIT) {
      outOfLineOffset += byteLength + (byteLength & 1);
    }
  }

  return outOfLineOffset;
}

function writeIfd(
  data: Uint8Array,
  view: DataView,
  startOffset: number,
  ifd: Record<number, unknown>,
): [nextIfdPointerOffset: number, endOffset: number] {
  const keys = getSortedIfdKeys(ifd);
  let cursor = startOffset;

  view.setUint16(cursor, keys.length, false);
  cursor += 2;

  let outOfLineOffset = cursor + IFD_ENTRY_SIZE * keys.length + 4;

  for (const tagCode of keys) {
    let value = ifd[tagCode];
    if (value === undefined) {
      throw new Error(`failed to get value for key ${tagCode}`);
    }

    const typeName = resolveWriteTagType(tagCode, value);
    const typeCode = fieldTypes[typeName];
    if (typeName === 'ASCII') {
      value = normalizeAsciiValue(value);
    }

    const count = (value as ArrayLike<unknown>).length;
    view.setUint16(cursor, tagCode, false);
    view.setUint16(cursor + 2, typeCode, false);
    view.setUint32(cursor + 4, count, false);
    cursor += 8;

    const byteLength = getFieldTypeSize(typeCode) * count;
    let targetOffset = cursor;
    if (byteLength > INLINE_DATA_LIMIT) {
      view.setUint32(cursor, outOfLineOffset, false);
      targetOffset = outOfLineOffset;
    }

    if (typeName === 'ASCII') {
      const str = value as string;
      for (let i = 0; i < str.length; i++) {
        data[targetOffset + i] = str.charCodeAt(i);
      }
    } else if (typeName === 'SHORT') {
      const arr = value as number[];
      for (let i = 0; i < count; i++) {
        view.setUint16(targetOffset + 2 * i, arr[i], false);
      }
    } else if (typeName === 'LONG') {
      const arr = value as number[];
      for (let i = 0; i < count; i++) {
        view.setUint32(targetOffset + 4 * i, arr[i], false);
      }
    } else if (typeName === 'RATIONAL') {
      const arr = value as number[];
      for (let i = 0; i < count; i++) {
        view.setUint32(targetOffset + 8 * i, Math.round(arr[i] * 10000), false);
        view.setUint32(targetOffset + 8 * i + 4, 10000, false);
      }
    } else if (typeName === 'DOUBLE') {
      const arr = value as number[];
      for (let i = 0; i < count; i++) {
        view.setFloat64(targetOffset + 8 * i, arr[i], false);
      }
    }

    if (byteLength > INLINE_DATA_LIMIT) {
      outOfLineOffset += byteLength + (byteLength & 1);
    }
    cursor += 4;
  }

  return [cursor, outOfLineOffset];
}

function writeHeaderAndIfds(data: Uint8Array, ifds: Array<Record<number, unknown>>): number {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // Classic big-endian TIFF header: 'MM' (0x4d4d), magic 42, first IFD at byte 8
  data[0] = 0x4d;
  data[1] = 0x4d;
  data[3] = 42;
  view.setUint32(4, TIFF_HEADER_SIZE, false);

  let ifdOffset = TIFF_HEADER_SIZE;
  for (let i = 0; i < ifds.length; i++) {
    const [nextPtrOffset, endOffset] = writeIfd(data, view, ifdOffset, ifds[i]);
    ifdOffset = endOffset;
    if (i < ifds.length - 1) {
      view.setUint32(nextPtrOffset, ifdOffset, false);
    }
  }
  return ifdOffset;
}

function countsToOffsets(counts: number[], baseOffset: number): number[] {
  let running = 0;
  return counts.map((count) => {
    const offset = baseOffset + running;
    running += count;
    return offset;
  });
}

function writePixelData(
  values: number[] | TypedArray,
  data: Uint8Array,
  dataOffset: number,
  hasTypedCtor: boolean,
): void {
  if (!hasTypedCtor) {
    const arr = values as number[];
    for (let i = 0; i < arr.length; i++) {
      data[dataOffset + i] = arr[i];
    }
    return;
  }
  if (values instanceof Uint8Array || values instanceof Uint8ClampedArray) {
    data.set(values, dataOffset);
    return;
  }
  if (values instanceof Int8Array) {
    data.set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), dataOffset);
    return;
  }

  const view = new DataView(data.buffer, dataOffset);
  if (values instanceof Float64Array) {
    for (let i = 0; i < values.length; i++) view.setFloat64(i * 8, values[i], false);
  } else if (values instanceof Float32Array) {
    for (let i = 0; i < values.length; i++) view.setFloat32(i * 4, values[i], false);
  } else if (values instanceof Float16Array) {
    for (let i = 0; i < values.length; i++) view.setFloat16(i * 2, values[i], false);
  } else if (values instanceof Uint32Array) {
    for (let i = 0; i < values.length; i++) view.setUint32(i * 4, values[i], false);
  } else if (values instanceof Int32Array) {
    for (let i = 0; i < values.length; i++) view.setInt32(i * 4, values[i], false);
  } else if (values instanceof Uint16Array) {
    for (let i = 0; i < values.length; i++) view.setUint16(i * 2, values[i], false);
  } else if (values instanceof Int16Array) {
    for (let i = 0; i < values.length; i++) view.setInt16(i * 2, values[i], false);
  } else if (values instanceof BigUint64Array) {
    for (let i = 0; i < values.length; i++) view.setBigUint64(i * 8, values[i], false);
  } else if (values instanceof BigInt64Array) {
    for (let i = 0; i < values.length; i++) view.setBigInt64(i * 8, values[i], false);
  }
}

/**
 * Encodes a single-image big-endian Classic TIFF `ArrayBuffer` using a two-pass layout:
 * pass 1 measures the exact word-aligned IFD size so strip/tile offsets point directly
 * after the IFD; pass 2 writes the header, IFD, and big-endian pixel buffer.
 */
export function encodeImage(
  values: number[] | TypedArray,
  width: number,
  height: number,
  metadata: Record<number, unknown>,
): ArrayBuffer {
  if (height === undefined || height === null) {
    throw new Error(`you passed into encodeImage a height of type ${height}`);
  }
  if (width === undefined || width === null) {
    throw new Error(`you passed into encodeImage a width of type ${width}`);
  }

  const ifd: Record<number, unknown> = {
    256: [width],
    257: [height],
    305: 'geotiffany',
  };

  const stripByteCounts = metadata[279] as number[] | undefined;
  const tileByteCounts = metadata[325] as number[] | undefined;
  if (tileByteCounts) {
    ifd[324] = countsToOffsets(tileByteCounts, 0);
  } else if (stripByteCounts) {
    ifd[273] = countsToOffsets(stripByteCounts, 0);
    ifd[278] = [height];
  }

  for (const [k, v] of Object.entries(metadata)) {
    ifd[Number(k)] = v;
  }

  const dataOffset = measureIfdEndOffset(TIFF_HEADER_SIZE, ifd);

  if (tileByteCounts && metadata[324] === undefined) {
    ifd[324] = countsToOffsets(tileByteCounts, dataOffset);
  } else if (stripByteCounts && !tileByteCounts) {
    ifd[273] = countsToOffsets(stripByteCounts, dataOffset);
  }

  const TypedArrayCtor = typeMap[values.constructor.name as keyof typeof typeMap];
  const elementSize = TypedArrayCtor ? TypedArrayCtor.BYTES_PER_ELEMENT : 8;
  const data = new Uint8Array(dataOffset + values.length * elementSize);

  writeHeaderAndIfds(data, [ifd]);
  writePixelData(values, data, dataOffset, Boolean(TypedArrayCtor));
  return data.buffer;
}
