import type { Slice, SliceWithData } from '../types.js';

export type { Slice, SliceWithData };

export class BaseSource {
  async fetch(slices: readonly Slice[], signal?: AbortSignal): Promise<ArrayBuffer[]> {
    return Promise.all(slices.map(async (slice) => (await this.fetchSlice(slice, signal)).data));
  }

  async fetchSlice(slice: Slice, _signal?: AbortSignal): Promise<SliceWithData> {
    throw new Error(
      `fetching of slice (${slice.offset}, ${slice.length}) not possible, not implemented`,
    );
  }

  /**
   * Returns the file size in bytes if already determined, or null otherwise.
   */
  get fileSize(): bigint | null {
    return null;
  }

  async close(): Promise<void> {
    // no-op by default
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}
