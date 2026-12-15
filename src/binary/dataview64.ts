/**
 * Thin `DataView` wrapper exposing `getUint64` / `getInt64` aliases alongside
 * standard numeric accessors for TIFF header and 64-bit integer reads.
 */
export default class DataView64 {
  private readonly _dataView: DataView;

  /**
   * Creates a `DataView64` over the specified buffer region.
   *
   * @param arrayBuffer - Underlying buffer to view.
   * @param byteOffset - Optional starting byte offset within `arrayBuffer`.
   * @param byteLength - Optional length of the view in bytes.
   */
  constructor(arrayBuffer: ArrayBufferLike, byteOffset?: number, byteLength?: number) {
    this._dataView = new DataView(arrayBuffer, byteOffset, byteLength);
  }

  /** Underlying buffer referenced by this view. */
  get buffer(): ArrayBufferLike {
    return this._dataView.buffer;
  }

  /** Byte offset of this view from the start of its {@link buffer}. */
  get byteOffset(): number {
    return this._dataView.byteOffset;
  }

  /** Length of this view in bytes. */
  get byteLength(): number {
    return this._dataView.byteLength;
  }

  /** Reads an unsigned 64-bit integer as a `bigint`. */
  getUint64(offset: number, littleEndian?: boolean): bigint {
    return this._dataView.getBigUint64(offset, littleEndian);
  }

  /** Reads a signed 64-bit integer as a `bigint`. */
  getInt64(offset: number, littleEndian?: boolean): bigint {
    return this._dataView.getBigInt64(offset, littleEndian);
  }

  /** Reads an unsigned 8-bit integer. */
  getUint8(offset: number): number {
    return this._dataView.getUint8(offset);
  }

  /** Reads a signed 8-bit integer. */
  getInt8(offset: number): number {
    return this._dataView.getInt8(offset);
  }

  /** Reads an unsigned 16-bit integer. */
  getUint16(offset: number, littleEndian?: boolean): number {
    return this._dataView.getUint16(offset, littleEndian);
  }

  /** Reads a signed 16-bit integer. */
  getInt16(offset: number, littleEndian?: boolean): number {
    return this._dataView.getInt16(offset, littleEndian);
  }

  /** Reads an unsigned 32-bit integer. */
  getUint32(offset: number, littleEndian?: boolean): number {
    return this._dataView.getUint32(offset, littleEndian);
  }

  /** Reads a signed 32-bit integer. */
  getInt32(offset: number, littleEndian?: boolean): number {
    return this._dataView.getInt32(offset, littleEndian);
  }

  /** Reads an IEEE 754 binary16 float. */
  getFloat16(offset: number, littleEndian?: boolean): number {
    return this._dataView.getFloat16(offset, littleEndian);
  }

  /** Reads an IEEE 754 binary32 float. */
  getFloat32(offset: number, littleEndian?: boolean): number {
    return this._dataView.getFloat32(offset, littleEndian);
  }

  /** Reads an IEEE 754 binary64 float. */
  getFloat64(offset: number, littleEndian?: boolean): number {
    return this._dataView.getFloat64(offset, littleEndian);
  }
}
