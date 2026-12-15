import type { Slice, SliceWithData } from '../types.js';

export type { Slice, SliceWithData };

/**
 * Abstract base class for random-access binary data sources (buffers, blobs, files, HTTP).
 *
 * @remarks
 * Implements `AsyncDisposable` (`await using`) so subclasses holding open handles
 * (such as file descriptors) clean up automatically.
 */
export class BaseSource {
  /**
   * Fetches one or more byte slices and resolves to their raw `ArrayBuffer` payloads
   * in the same order as `slices`.
   *
   * @param slices - Byte ranges to fetch.
   * @param signal - Optional abort signal.
   */
  async fetch(slices: readonly Slice[], signal?: AbortSignal): Promise<ArrayBuffer[]> {
    return Promise.all(slices.map(async (slice) => (await this.fetchSlice(slice, signal)).data));
  }

  /**
   * Fetches a single byte slice from the underlying storage. Subclasses must override this method.
   *
   * @param slice - Byte offset and length to read.
   * @param _signal - Optional abort signal.
   */
  async fetchSlice(slice: Slice, _signal?: AbortSignal): Promise<SliceWithData> {
    throw new Error(
      `fetching of slice (${slice.offset}, ${slice.length}) not possible, not implemented`,
    );
  }

  /**
   * Total byte length of the source if known, or `null` otherwise.
   */
  get fileSize(): bigint | null {
    return null;
  }

  /**
   * Releases any underlying resources held by this source. No-op by default.
   */
  async close(): Promise<void> {}

  /** Automatically calls {@link close} when used with `await using`. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}
