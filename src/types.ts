/**
 * Standard numeric `TypedArray` variants used for raster sample buffers.
 */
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

/**
 * 64-bit integer `TypedArray` variants used for 64-bit integer TIFF rasters and BigTIFF tags.
 */
export type BigIntTypedArray = BigInt64Array | BigUint64Array;

/**
 * Any supported raster or tag `TypedArray` (numeric or 64-bit `BigInt`).
 */
export type TypedArray = NumericTypedArray | BigIntTypedArray;

/**
 * A single `TypedArray` augmented with raster dimensions (`width` and `height`).
 */
export type TypedArrayWithDimensions<T extends TypedArray = TypedArray> = T & {
  width: number;
  height: number;
};

/**
 * A numeric `TypedArray` augmented with raster dimensions (`width` and `height`).
 */
export type NumericTypedArrayWithDimensions<T extends NumericTypedArray = NumericTypedArray> = T & {
  width: number;
  height: number;
};

/**
 * An array of per-band `TypedArray` buffers augmented with raster dimensions.
 */
export type TypedArrayArrayWithDimensions = TypedArray[] & {
  width: number;
  height: number;
};

/**
 * Return type of `readRasters` and `readRGB`: either per-band arrays (planar)
 * or a single interleaved `TypedArray`, both annotated with `width` and `height`.
 */
export type ReadRasterResult = TypedArrayArrayWithDimensions | TypedArrayWithDimensions;

/**
 * Byte range descriptor within a binary data source.
 */
export interface Slice {
  /** Zero-based byte offset from the start of the source. */
  offset: bigint;
  /** Number of bytes to read starting at {@link offset}. */
  length: number;
}

/**
 * Fetched byte range containing the raw `ArrayBuffer` payload and optional total file size.
 */
export interface SliceWithData extends Slice {
  /** Raw bytes fetched for this slice. */
  data: ArrayBuffer;
  /** Total source length in bytes, if reported by the underlying transport. */
  fileSize?: bigint | null;
}
