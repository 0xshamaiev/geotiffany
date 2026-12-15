import type { BigIntTypedArray } from './types.js';

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

export function safeNumber(value: bigint | number): number {
  if (typeof value === 'number') {
    return value;
  }
  if (value > MAX_SAFE_BIGINT || value < MIN_SAFE_BIGINT) {
    throw new RangeError(`${value} exceeds Number.MAX_SAFE_INTEGER`);
  }
  return Number(value);
}

export function toBigInt(value: bigint | number): bigint {
  return typeof value === 'bigint' ? value : BigInt(value);
}

export function assign<T extends Record<string, unknown>, S extends Record<string, unknown>>(
  target: T,
  source: S,
): T & S {
  for (const key of Object.keys(source)) {
    (target as Record<string, unknown>)[key] = source[key];
  }
  return target as T & S;
}

export function chunk<T extends ArrayLike<unknown>>(
  iterable: T,
  length: number,
): Array<Array<T[number]>> {
  const results: Array<Array<T[number]>> = [];
  const lengthOfIterable = iterable.length;
  for (let i = 0; i < lengthOfIterable; i += length) {
    const chunked: Array<T[number]> = [];
    for (let ci = i; ci < i + length; ci++) {
      chunked.push(iterable[ci]);
    }
    results.push(chunked);
  }
  return results;
}

export function endsWith(str: string, expectedEnding: string): boolean {
  return str.endsWith(expectedEnding);
}

export function forEach<T>(iterable: ArrayLike<T>, func: (item: T, index: number) => void): void {
  const { length } = iterable;
  for (let i = 0; i < length; i++) {
    func(iterable[i], i);
  }
}

export function invert<K extends string | number, V extends string | number>(
  oldObj: Record<K, V>,
): Record<V, K> {
  const newObj = {} as Record<V, K>;
  for (const key in oldObj) {
    if (Object.hasOwn(oldObj, key)) {
      const value = oldObj[key];
      newObj[value] = key;
    }
  }
  return newObj;
}

export function range(n: number): number[] {
  const results: number[] = [];
  for (let i = 0; i < n; i++) {
    results.push(i);
  }
  return results;
}

export function times<T>(numTimes: number, func: (index: number) => T): T[] {
  const results: T[] = [];
  for (let i = 0; i < numTimes; i++) {
    results.push(func(i));
  }
  return results;
}

export function toArray<T extends ArrayLike<unknown>>(iterable: T): Array<T[number]> {
  const results: Array<T[number]> = [];
  const { length } = iterable;
  for (let i = 0; i < length; i++) {
    results.push(iterable[i]);
  }
  return results;
}

export function toArrayRecursively(input: unknown): unknown {
  if (isArrayLike(input)) {
    return toArray(input).map(toArrayRecursively);
  }
  return input;
}

function isArrayLike(v: unknown): v is ArrayLike<unknown> {
  return Boolean(typeof v === 'object' && v !== null && 'length' in v);
}

export async function wait(milliseconds?: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function zip<T, U>(a: Iterable<T>, b: Iterable<U>): [T, U][] {
  const A = Array.isArray(a) ? a : Array.from(a);
  const B = Array.isArray(b) ? b : Array.from(b);
  return A.map((k, i) => [k, B[i]]);
}

export class AbortError extends Error {
  signal?: AbortSignal;

  constructor(message?: string) {
    super(message);
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, AbortError);
    }
    this.name = 'AbortError';
    this.signal = undefined;
  }
}

export function isTypedFloatArray(
  input: unknown,
): input is Float16Array | Float32Array | Float64Array {
  return (
    input instanceof Float16Array || input instanceof Float32Array || input instanceof Float64Array
  );
}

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

export function isBigIntTypedArray(input: unknown): input is BigIntTypedArray {
  return input instanceof BigInt64Array || input instanceof BigUint64Array;
}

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
