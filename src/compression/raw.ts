import BaseDecoder from './basedecoder.js';

/**
 * Pass-through decoder for uncompressed TIFF data (`Compression = 1`).
 */
export default class RawDecoder extends BaseDecoder {
  override decodeBlock(buffer: ArrayBuffer): ArrayBuffer {
    return buffer;
  }
}
