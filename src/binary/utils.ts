import type { BigIntTypedArray } from '../types.js';

/**
 * `true` when the host JavaScript runtime stores multi-byte values in little-endian order.
 */
export const HOST_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

/**
 * Converts a `bigint` or `number` into a safe JavaScript `number`.
 *
 * @param value - Value to convert.
 * @returns The numeric value.
 * @throws {@link RangeError} If a `bigint` exceeds `Number.MIN_SAFE_INTEGER`..`Number.MAX_SAFE_INTEGER`.
 */
export function safeNumber(value: bigint | number): number {
  if (typeof value === 'number') {
    return value;
  }
  if (value > MAX_SAFE_BIGINT || value < MIN_SAFE_BIGINT) {
    throw new RangeError(`${value} exceeds Number.MAX_SAFE_INTEGER`);
  }
  return Number(value);
}

/**
 * Normalizes a `bigint` or integer `number` into a `bigint`.
 *
 * @param value - Value to convert.
 * @returns The `bigint` representation.
 */
export function toBigInt(value: bigint | number): bigint {
  return typeof value === 'bigint' ? value : BigInt(value);
}

/**
 * Returns an `ArrayBuffer` whose byte bounds match the given `ArrayBufferView` exactly,
 * avoiding a copy when the view already spans the entire underlying buffer.
 *
 * @param view - Typed array or `DataView` whose bytes should be extracted.
 * @returns Tightly bounded `ArrayBuffer`.
 */
export function toTightArrayBuffer(view: ArrayBufferView): ArrayBuffer {
  const { buffer, byteOffset, byteLength } = view;
  if (byteOffset === 0 && byteLength === buffer.byteLength) {
    return buffer as ArrayBuffer;
  }
  return buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer;
}

/**
 * Returns a promise that resolves after the given delay.
 *
 * @param milliseconds - Delay in milliseconds (defaults to next macrotask).
 */
export async function wait(milliseconds?: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Error thrown when an asynchronous read or fetch operation is cancelled via an `AbortSignal`.
 */
export class AbortError extends Error {
  /** Signal that triggered the abort, when available. */
  signal?: AbortSignal;

  /**
   * Creates a new `AbortError`.
   *
   * @param message - Optional human-readable abort reason.
   * @param signal - Optional `AbortSignal` that caused the abort.
   */
  constructor(message?: string, signal?: AbortSignal) {
    super(message);
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, AbortError);
    }
    this.name = 'AbortError';
    this.signal = signal;
  }
}

/**
 * Type guard checking whether `input` is a floating-point `TypedArray`.
 */
export function isTypedFloatArray(
  input: unknown,
): input is Float16Array | Float32Array | Float64Array {
  return (
    input instanceof Float16Array || input instanceof Float32Array || input instanceof Float64Array
  );
}

/**
 * Type guard checking whether `input` is a signed integer `TypedArray`.
 */
export function isTypedIntArray(
  input: unknown,
): input is Int8Array | Int16Array | Int32Array | BigInt64Array {
  return (
    input instanceof Int8Array ||
    input instanceof Int16Array ||
    input instanceof Int32Array ||
    input instanceof BigInt64Array
  );
}

/**
 * Type guard checking whether `input` is an unsigned integer `TypedArray`.
 */
export function isTypedUintArray(
  input: unknown,
): input is Uint8Array | Uint16Array | Uint32Array | Uint8ClampedArray | BigUint64Array {
  return (
    input instanceof Uint8Array ||
    input instanceof Uint16Array ||
    input instanceof Uint32Array ||
    input instanceof Uint8ClampedArray ||
    input instanceof BigUint64Array
  );
}

/**
 * Type guard checking whether `input` is a 64-bit `BigInt` `TypedArray`.
 */
export function isBigIntTypedArray(input: unknown): input is BigIntTypedArray {
  return input instanceof BigInt64Array || input instanceof BigUint64Array;
}

/**
 * Lookup table mapping `TypedArray` constructor names to their constructors.
 */
export const typeMap = {
  Float64Array,
  Float32Array,
  Float16Array,
  Int32Array,
  Uint32Array,
  Int16Array,
  Uint16Array,
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  BigUint64Array,
  BigInt64Array,
};
