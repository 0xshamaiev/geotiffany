import { inflate } from '#deflate';
import BaseDecoder from './basedecoder.js';

export { inflate };

export default class DeflateDecoder extends BaseDecoder {
  override decodeBlock(buffer: ArrayBuffer): Promise<ArrayBuffer> | ArrayBuffer {
    return inflate(buffer);
  }
}
