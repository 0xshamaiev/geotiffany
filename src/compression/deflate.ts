import { inflate } from '#deflate';
import BaseDecoder from './basedecoder.js';

export { inflate };

/**
 * Decoder for TIFF Deflate (`Compression = 8`) and Adobe Deflate (`Compression = 32946`).
 */
export default class DeflateDecoder extends BaseDecoder {
  override decodeBlock(buffer: ArrayBuffer): Promise<ArrayBuffer> | ArrayBuffer {
    return inflate(buffer);
  }
}
