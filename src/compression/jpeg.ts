import BaseDecoder, { type BaseDecoderParameters } from './basedecoder.js';
import { JpegStreamReader } from './jpeg/stream.js';

/**
 * Decoder for modern TIFF JPEG compression (`Compression = 7`), reusing optional
 * shared `JPEGTables` across all tiles/strips in an image.
 */
export default class JpegDecoder extends BaseDecoder {
  private readonly reader: JpegStreamReader;

  constructor(parameters: BaseDecoderParameters) {
    super(parameters);
    this.reader = new JpegStreamReader();
    if (parameters.JPEGTables) {
      this.reader.parse(parameters.JPEGTables);
    }
  }

  override decodeBlock(buffer: ArrayBuffer): ArrayBuffer {
    this.reader.resetFrames();
    this.reader.parse(new Uint8Array(buffer));
    return this.reader.getResult().buffer;
  }
}
