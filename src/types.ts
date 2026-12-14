export type NumericTypedArray =
  | Uint8Array
  | Int8Array
  | Uint16Array
  | Int16Array
  | Uint32Array
  | Int32Array
  | Float16Array
  | Float32Array
  | Float64Array
  | Uint8ClampedArray;

export type BigIntTypedArray = BigInt64Array | BigUint64Array;

export type TypedArray = NumericTypedArray | BigIntTypedArray;

export type TypedArrayWithDimensions<T extends TypedArray = TypedArray> = T & {
  width: number;
  height: number;
};

export type NumericTypedArrayWithDimensions<T extends NumericTypedArray = NumericTypedArray> = T & {
  width: number;
  height: number;
};

export type ReadRasterResult =
  (TypedArray[] & { width: number; height: number }) | TypedArrayWithDimensions;

export interface Slice {
  offset: bigint;
  length: number;
}

export interface SliceWithData extends Slice {
  data: ArrayBuffer;
  fileSize?: bigint | null;
}
