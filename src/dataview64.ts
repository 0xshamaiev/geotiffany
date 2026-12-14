export default class DataView64 {
  private readonly _dataView: DataView;

  constructor(arrayBuffer: ArrayBufferLike, byteOffset?: number, byteLength?: number) {
    this._dataView = new DataView(arrayBuffer, byteOffset, byteLength);
  }

  get buffer(): ArrayBufferLike {
    return this._dataView.buffer;
  }

  get byteOffset(): number {
    return this._dataView.byteOffset;
  }

  get byteLength(): number {
    return this._dataView.byteLength;
  }

  getUint64(offset: number, littleEndian?: boolean): bigint {
    return this._dataView.getBigUint64(offset, littleEndian);
  }

  getInt64(offset: number, littleEndian?: boolean): bigint {
    return this._dataView.getBigInt64(offset, littleEndian);
  }

  getUint8(offset: number): number {
    return this._dataView.getUint8(offset);
  }

  getInt8(offset: number): number {
    return this._dataView.getInt8(offset);
  }

  getUint16(offset: number, littleEndian?: boolean): number {
    return this._dataView.getUint16(offset, littleEndian);
  }

  getInt16(offset: number, littleEndian?: boolean): number {
    return this._dataView.getInt16(offset, littleEndian);
  }

  getUint32(offset: number, littleEndian?: boolean): number {
    return this._dataView.getUint32(offset, littleEndian);
  }

  getInt32(offset: number, littleEndian?: boolean): number {
    return this._dataView.getInt32(offset, littleEndian);
  }

  getFloat16(offset: number, littleEndian?: boolean): number {
    return this._dataView.getFloat16(offset, littleEndian);
  }

  getFloat32(offset: number, littleEndian?: boolean): number {
    return this._dataView.getFloat32(offset, littleEndian);
  }

  getFloat64(offset: number, littleEndian?: boolean): number {
    return this._dataView.getFloat64(offset, littleEndian);
  }
}
