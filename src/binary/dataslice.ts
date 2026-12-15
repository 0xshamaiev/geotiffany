import { toBigInt } from './utils.js';

/**
 * Endian-aware reader over a contiguous byte slice of a TIFF or BigTIFF file,
 * indexed by absolute 64-bit file offsets.
 */
export default class DataSlice {
  private readonly _dataView: DataView;
  private readonly _sliceOffset: bigint;
  private readonly _littleEndian: boolean;
  private readonly _bigTiff: boolean;

  /**
   * Creates a `DataSlice` backed by the provided `ArrayBuffer`.
   *
   * @param arrayBuffer - Raw bytes starting at `sliceOffset`.
   * @param sliceOffset - Absolute file byte offset corresponding to byte 0 of `arrayBuffer`.
   * @param littleEndian - `true` for little-endian (`II`) TIFF byte order, `false` for big-endian (`MM`).
   * @param bigTiff - `true` for BigTIFF (64-bit offsets), `false` for Classic TIFF (32-bit offsets).
   */
  constructor(
    arrayBuffer: ArrayBufferLike,
    sliceOffset: bigint | number,
    littleEndian: boolean,
    bigTiff: boolean,
  ) {
    this._dataView = new DataView(arrayBuffer);
    this._sliceOffset = toBigInt(sliceOffset);
    this._littleEndian = littleEndian;
    this._bigTiff = bigTiff;
  }

  /** Absolute file offset of the first byte in this slice. */
  get sliceOffset(): bigint {
    return this._sliceOffset;
  }

  /** Exclusive upper file offset covered by this slice (`sliceOffset + byteLength`). */
  get sliceTop(): bigint {
    return this._sliceOffset + BigInt(this.buffer.byteLength);
  }

  /** Whether multi-byte values are read in little-endian byte order. */
  get littleEndian(): boolean {
    return this._littleEndian;
  }

  /** Whether this slice belongs to a BigTIFF file. */
  get bigTiff(): boolean {
    return this._bigTiff;
  }

  /** Underlying buffer backing this slice. */
  get buffer(): ArrayBufferLike {
    return this._dataView.buffer;
  }

  /** Underlying `DataView` over the slice buffer. */
  get dataView(): DataView {
    return this._dataView;
  }

  private localOffset(offset: bigint | number): number {
    return Number(toBigInt(offset) - this._sliceOffset);
  }

  /**
   * Checks whether the byte range `[offset, offset + length)` lies completely within this slice.
   *
   * @param offset - Absolute file byte offset.
   * @param length - Number of bytes required.
   * @returns `true` if the entire range is covered by this slice.
   */
  covers(offset: bigint | number, length: number): boolean {
    const start = toBigInt(offset);
    return this._sliceOffset <= start && this.sliceTop >= start + BigInt(length);
  }

  /** Reads an unsigned 8-bit integer at the given absolute file offset. */
  readUint8(offset: bigint | number): number {
    return this._dataView.getUint8(this.localOffset(offset));
  }

  /** Reads a signed 8-bit integer at the given absolute file offset. */
  readInt8(offset: bigint | number): number {
    return this._dataView.getInt8(this.localOffset(offset));
  }

  /** Reads an unsigned 16-bit integer at the given absolute file offset. */
  readUint16(offset: bigint | number): number {
    return this._dataView.getUint16(this.localOffset(offset), this._littleEndian);
  }

  /** Reads a signed 16-bit integer at the given absolute file offset. */
  readInt16(offset: bigint | number): number {
    return this._dataView.getInt16(this.localOffset(offset), this._littleEndian);
  }

  /** Reads an unsigned 32-bit integer at the given absolute file offset. */
  readUint32(offset: bigint | number): number {
    return this._dataView.getUint32(this.localOffset(offset), this._littleEndian);
  }

  /** Reads a signed 32-bit integer at the given absolute file offset. */
  readInt32(offset: bigint | number): number {
    return this._dataView.getInt32(this.localOffset(offset), this._littleEndian);
  }

  /** Reads an IEEE 754 binary16 float at the given absolute file offset. */
  readFloat16(offset: bigint | number): number {
    return this._dataView.getFloat16(this.localOffset(offset), this._littleEndian);
  }

  /** Reads an IEEE 754 binary32 float at the given absolute file offset. */
  readFloat32(offset: bigint | number): number {
    return this._dataView.getFloat32(this.localOffset(offset), this._littleEndian);
  }

  /** Reads an IEEE 754 binary64 float at the given absolute file offset. */
  readFloat64(offset: bigint | number): number {
    return this._dataView.getFloat64(this.localOffset(offset), this._littleEndian);
  }

  /** Reads an unsigned 64-bit integer as a `bigint` at the given absolute file offset. */
  readUint64(offset: bigint | number): bigint {
    return this._dataView.getBigUint64(this.localOffset(offset), this._littleEndian);
  }

  /** Reads a signed 64-bit integer as a `bigint` at the given absolute file offset. */
  readInt64(offset: bigint | number): bigint {
    return this._dataView.getBigInt64(this.localOffset(offset), this._littleEndian);
  }

  /**
   * Reads a TIFF file offset (64-bit for BigTIFF, 32-bit widened to `bigint` for Classic TIFF).
   */
  readOffset(offset: bigint | number): bigint {
    return this._bigTiff ? this.readUint64(offset) : BigInt(this.readUint32(offset));
  }
}
