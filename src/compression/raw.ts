import BaseDecoder from './basedecoder.js';

export default class RawDecoder extends BaseDecoder {
  override decodeBlock(buffer: ArrayBuffer): ArrayBuffer {
    return buffer;
  }
}
