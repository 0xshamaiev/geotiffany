export default class DataSlice {
  private readonly _dataView: DataView;
  private readonly _sliceOffset: bigint;
  private readonly _littleEndian: boolean;
  private readonly _bigTiff: boolean;

  constructor(
    arrayBuffer: ArrayBufferLike,
    sliceOffset: bigint | number,
    littleEndian: boolean,
    bigTiff: boolean,
  ) {
    this._dataView = new DataView(arrayBuffer);
    this._sliceOffset = typeof sliceOffset === 'bigint' ? sliceOffset : BigInt(sliceOffset);
    this._littleEndian = littleEndian;
    this._bigTiff = bigTiff;
  }

  get sliceOffset(): bigint {
    return this._sliceOffset;
  }

  get sliceTop(): bigint {
    return this._sliceOffset + BigInt(this.buffer.byteLength);
  }

  get littleEndian(): boolean {
    return this._littleEndian;
  }

  get bigTiff(): boolean {
    return this._bigTiff;
  }

  get buffer(): ArrayBufferLike {
    return this._dataView.buffer;
  }

  get dataView(): DataView {
    return this._dataView;
  }

  private localOffset(offset: bigint | number): number {
    const off = typeof offset === 'bigint' ? offset : BigInt(offset);
    return Number(off - this._sliceOffset);
  }

  covers(offset: bigint | number, length: number): boolean {
    const off = typeof offset === 'bigint' ? offset : BigInt(offset);
    return this.sliceOffset <= off && this.sliceTop >= off + BigInt(length);
  }

  readUint8(offset: bigint | number): number {
    return this._dataView.getUint8(this.localOffset(offset));
  }

  readInt8(offset: bigint | number): number {
    return this._dataView.getInt8(this.localOffset(offset));
  }

  readUint16(offset: bigint | number): number {
    return this._dataView.getUint16(this.localOffset(offset), this._littleEndian);
  }

  readInt16(offset: bigint | number): number {
    return this._dataView.getInt16(this.localOffset(offset), this._littleEndian);
  }

  readUint32(offset: bigint | number): number {
    return this._dataView.getUint32(this.localOffset(offset), this._littleEndian);
  }

  readInt32(offset: bigint | number): number {
    return this._dataView.getInt32(this.localOffset(offset), this._littleEndian);
  }

  readFloat16(offset: bigint | number): number {
    return this._dataView.getFloat16(this.localOffset(offset), this._littleEndian);
  }

  readFloat32(offset: bigint | number): number {
    return this._dataView.getFloat32(this.localOffset(offset), this._littleEndian);
  }

  readFloat64(offset: bigint | number): number {
    return this._dataView.getFloat64(this.localOffset(offset), this._littleEndian);
  }

  readUint64(offset: bigint | number): bigint {
    return this._dataView.getBigUint64(this.localOffset(offset), this._littleEndian);
  }

  readInt64(offset: bigint | number): bigint {
    return this._dataView.getBigInt64(this.localOffset(offset), this._littleEndian);
  }

  readOffset(offset: bigint | number): bigint {
    if (this._bigTiff) {
      return this.readUint64(offset);
    }
    return BigInt(this.readUint32(offset));
  }
}
