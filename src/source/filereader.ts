import type { Slice, SliceWithData } from '../types.js';
import { AbortError, safeNumber } from '../utils.js';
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

export function makeFileReaderSource(file: Blob): BaseSource {
  return new BlobSource(file);
}

export const makeBlobSource = makeFileReaderSource;
