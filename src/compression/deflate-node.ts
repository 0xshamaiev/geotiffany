import { isMainThread } from 'node:worker_threads';
import { inflate as zlibInflate, inflateSync as zlibInflateSync } from 'node:zlib';

function toTightArrayBuffer(buf: Buffer): ArrayBuffer {
  if (buf.byteOffset === 0 && buf.byteLength === buf.buffer.byteLength) {
    return buf.buffer as ArrayBuffer;
  }
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

function toUint8View(input: BufferSource): Uint8Array {
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return new Uint8Array(input);
}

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
