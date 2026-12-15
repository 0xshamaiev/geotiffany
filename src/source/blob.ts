import { AbortError, safeNumber } from '../binary/utils.js';
import type { Slice, SliceWithData } from '../types.js';
import { BaseSource } from './basesource.js';

class BlobSource extends BaseSource {
  private readonly blob: Blob;

  constructor(blob: Blob) {
    super();
    this.blob = blob;
  }

  override get fileSize(): bigint {
    return BigInt(this.blob.size);
  }

  override async fetchSlice(slice: Slice, signal?: AbortSignal): Promise<SliceWithData> {
    if (signal?.aborted) {
      throw new AbortError('Request aborted');
    }
    const start = safeNumber(slice.offset);
    const data = await this.blob.slice(start, start + slice.length).arrayBuffer();
    if (signal?.aborted) {
      throw new AbortError('Request aborted');
    }
    return {
      data,
      offset: slice.offset,
      length: slice.length,
    };
  }
}

/**
 * Creates a {@link BaseSource} reading byte ranges from a `Blob` or `File`.
 *
 * @param file - `Blob` or `File` instance to read from.
 */
export function makeBlobSource(file: Blob): BaseSource {
  return new BlobSource(file);
}

/**
 * Alias for {@link makeBlobSource}, retained for API compatibility with `geotiff.js`.
 */
export const makeFileReaderSource = makeBlobSource;
