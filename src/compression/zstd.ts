import { ZSTDDecoder } from 'zstddec/stream';
import BaseDecoder from './basedecoder.js';

/** Shared streaming Zstandard decoder instance. */
export const zstd = new ZSTDDecoder();

/**
 * Decoder for TIFF Zstandard compression (`Compression = 50000`).
 */
export default class ZstdDecoder extends BaseDecoder {
  override decodeBlock(buffer: ArrayBuffer): ArrayBuffer {
    const decoded = zstd.decode(new Uint8Array(buffer));
    return decoded.byteLength === decoded.buffer.byteLength
      ? (decoded.buffer as ArrayBuffer)
      : (decoded.buffer.slice(
          decoded.byteOffset,
          decoded.byteOffset + decoded.byteLength,
        ) as ArrayBuffer);
  }
}
