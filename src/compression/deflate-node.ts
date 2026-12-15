import { isMainThread } from 'node:worker_threads';
import { inflate as zlibInflate, inflateSync as zlibInflateSync } from 'node:zlib';

function toTightArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.byteOffset === 0 && buf.byteLength === buf.buffer.byteLength
    ? (buf.buffer as ArrayBuffer)
    : (buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
}

function toUint8View(input: BufferSource): Uint8Array {
  return ArrayBuffer.isView(input)
    ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    : new Uint8Array(input);
}

/**
 * Decompresses a zlib-wrapped Deflate stream using `node:zlib`
 * (synchronous inside worker threads, async libuv threadpool on the main thread).
 *
 * @param input - Compressed Deflate bytes.
 * @returns Decompressed `ArrayBuffer` (or Promise thereof on the main thread).
 */
export function inflate(input: BufferSource): Promise<ArrayBuffer> | ArrayBuffer {
  const view = toUint8View(input);
  if (!isMainThread) {
    return toTightArrayBuffer(zlibInflateSync(view));
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    zlibInflate(view, (err, result) => {
      if (err) {
        reject(err);
      } else {
        resolve(toTightArrayBuffer(result));
      }
    });
  });
}
