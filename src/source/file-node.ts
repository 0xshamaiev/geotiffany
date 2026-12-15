import { close, open, read } from 'node:fs';
import { AbortError } from '../binary/utils.js';
import type { Slice, SliceWithData } from '../types.js';
import { BaseSource } from './basesource.js';

interface OpenFdState {
  fd: number | null;
  closed: boolean;
}

const fdFinalizationRegistry = new FinalizationRegistry<OpenFdState>((state) => {
  if (state.fd !== null && !state.closed) {
    state.closed = true;
    const fd = state.fd;
    state.fd = null;
    close(fd, () => {});
  }
});

class FileSource extends BaseSource {
  readonly path: string;
  private readonly fdState: OpenFdState = { fd: null, closed: false };
  private readonly openRequest: Promise<number>;

  constructor(path: string) {
    super();
    this.path = path;
    fdFinalizationRegistry.register(this, this.fdState, this);
    this.openRequest = new Promise<number>((resolve, reject) => {
      open(path, 'r', (err, fd) => {
        if (err) {
          reject(err);
        } else {
          this.fdState.fd = fd;
          resolve(fd);
        }
      });
    });
  }

  override async fetchSlice(slice: Slice, signal?: AbortSignal): Promise<SliceWithData> {
    if (signal?.aborted) {
      throw new AbortError('Request aborted');
    }
    const fd = await this.openRequest;
    const buffer = new Uint8Array(slice.length);
    await new Promise<void>((resolve, reject) => {
      read(fd, buffer, 0, slice.length, slice.offset, (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
    return {
      data: buffer.buffer,
      offset: slice.offset,
      length: slice.length,
    };
  }

  override async close(): Promise<void> {
    if (this.fdState.closed) {
      return;
    }
    const fd = await this.openRequest;
    if (this.fdState.closed) {
      return;
    }
    this.fdState.closed = true;
    this.fdState.fd = null;
    fdFinalizationRegistry.unregister(this);
    await new Promise<void>((resolve, reject) => {
      close(fd, (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }
}

/**
 * Creates a Node.js filesystem {@link BaseSource} with 64-bit `bigint` positional reads
 * and automatic file-descriptor cleanup via `FinalizationRegistry` and `close()`.
 *
 * @param path - Local filesystem path to the TIFF or BigTIFF file.
 */
export function makeFileSource(path: string): BaseSource {
  return new FileSource(path);
}
