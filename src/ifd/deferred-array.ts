import { type FieldType, getFieldTypeSize } from '../globals.js';
import type { BaseSource } from '../source/basesource.js';
import type { TypedArray } from '../types.js';
import { createSampleArray, readFieldValues, readScalarValue } from './field-reader.js';

/**
 * Lazily fetched out-of-line TIFF array (such as `TileOffsets` or `TileByteCounts`)
 * that supports both sparse per-index reads and coalesced full-array loading.
 */
export class DeferredArray {
  readonly source: BaseSource;
  readonly arrayOffset: bigint;
  readonly littleEndian: boolean;
  readonly bigTiff: boolean;
  readonly fieldType: FieldType;
  readonly length: number;
  readonly itemSize: number;

  private fullData: TypedArray | null = null;
  private fullFetchPromise: Promise<TypedArray> | null = null;
  private readonly sparseValues = new Map<number, number | bigint>();
  private readonly fetchIndexPromises = new Map<number, Promise<number | bigint>>();

  constructor(
    source: BaseSource,
    arrayOffset: bigint,
    littleEndian: boolean,
    bigTiff: boolean,
    fieldType: FieldType,
    length: number,
  ) {
    this.source = source;
    this.arrayOffset = arrayOffset;
    this.littleEndian = littleEndian;
    this.bigTiff = bigTiff;
    this.fieldType = fieldType;
    this.length = length;
    this.itemSize = getFieldTypeSize(fieldType);
  }

  /**
   * Fetches and decodes the entire array, caching the result for future reads.
   *
   * @param signal - Optional abort signal.
   * @returns The decoded `TypedArray`.
   */
  async loadAll(signal?: AbortSignal): Promise<TypedArray> {
    if (this.fullData) {
      return this.fullData;
    }
    this.fullFetchPromise ??= this.source
      .fetch([{ offset: this.arrayOffset, length: this.itemSize * this.length }], signal)
      .then(
        ([buffer]) => {
          const out = createSampleArray(this.fieldType, this.length);
          const result = readFieldValues(
            out,
            new DataView(buffer),
            this.littleEndian,
            this.fieldType,
            this.length,
            0,
            true,
          );
          this.fullData = result;
          this.sparseValues.clear();
          this.fetchIndexPromises.clear();
          return result;
        },
        (error) => {
          this.fullFetchPromise = null;
          throw error;
        },
      );
    return this.fullFetchPromise;
  }

  /**
   * Fetches and decodes a single element at `index` without loading the entire array.
   *
   * @param index - Zero-based element index.
   * @param signal - Optional abort signal.
   * @returns The decoded numeric or `bigint` element.
   * @throws {@link RangeError} If `index` is out of bounds.
   */
  async get(index: number, signal?: AbortSignal): Promise<number | bigint> {
    if (index < 0 || index >= this.length) {
      throw new RangeError(`Index ${index} out of bounds for length ${this.length}`);
    }
    if (this.fullData) {
      return this.fullData[index];
    }

    const cached = this.sparseValues.get(index);
    if (cached !== undefined) {
      return cached;
    }

    let fetchPromise = this.fetchIndexPromises.get(index);
    if (!fetchPromise) {
      const offset = this.arrayOffset + BigInt(index) * BigInt(this.itemSize);
      fetchPromise = this.source.fetch([{ offset, length: this.itemSize }], signal).then(
        ([buffer]) => {
          const value = readScalarValue(new DataView(buffer), this.fieldType, 0, this.littleEndian);
          if (!this.fullData) {
            this.sparseValues.set(index, value);
          }
          this.fetchIndexPromises.delete(index);
          return value;
        },
        (error) => {
          this.fetchIndexPromises.delete(index);
          throw error;
        },
      );
      this.fetchIndexPromises.set(index, fetchPromise);
    }
    return fetchPromise;
  }
}
