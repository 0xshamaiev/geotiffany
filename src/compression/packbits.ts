import BaseDecoder from './basedecoder.js';

/**
 * Decoder for TIFF PackBits run-length encoding (`Compression = 32773`).
 */
export default class PackbitsDecoder extends BaseDecoder {
  override decodeBlock(buffer: ArrayBuffer): ArrayBuffer {
    const dataView = new DataView(buffer);
    const out: number[] = [];

    for (let i = 0; i < buffer.byteLength; ++i) {
      const header = dataView.getInt8(i);
      if (header < 0) {
        const repeatByte = dataView.getUint8(i + 1);
        const count = -header;
        for (let j = 0; j <= count; ++j) {
          out.push(repeatByte);
        }
        i += 1;
      } else {
        for (let j = 0; j <= header; ++j) {
          out.push(dataView.getUint8(i + j + 1));
        }
        i += header + 1;
      }
    }
    return new Uint8Array(out).buffer;
  }
}
