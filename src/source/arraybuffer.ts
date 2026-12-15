import { AbortError, safeNumber } from '../binary/utils.js';
import type { Slice, SliceWithData } from '../types.js';
import { BaseSource } from './basesource.js';

class ArrayBufferSource extends BaseSource {
  private readonly arrayBuffer: ArrayBuffer;

  constructor(arrayBuffer: ArrayBuffer) {
    super();
    this.arrayBuffer = arrayBuffer;
  }

  override get fileSize(): bigint {
    return BigInt(this.arrayBuffer.byteLength);
  }

  override fetchSlice(slice: Slice, signal?: AbortSignal): Promise<SliceWithData> {
    if (signal?.aborted) {
      throw new AbortError('Request aborted');
    }
    const start = safeNumber(slice.offset);
    return Promise.resolve({
      data: this.arrayBuffer.slice(start, start + slice.length),
      offset: slice.offset,
      length: slice.length,
    });
  }
}

/**
 * Creates a {@link BaseSource} backed by an in-memory `ArrayBuffer`.
 *
 * @param arrayBuffer - Complete TIFF/BigTIFF bytes in memory.
 */
export function makeBufferSource(arrayBuffer: ArrayBuffer): BaseSource {
  return new ArrayBufferSource(arrayBuffer);
}
