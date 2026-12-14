import { applyPredictor } from '../predictor.js';
import type { TypedArray } from '../types.js';

export interface BaseDecoderParameters {
  tileWidth: number;
  tileHeight: number;
  predictor: number;
  bitsPerSample: number | number[] | TypedArray;
  planarConfiguration: number;
  littleEndian?: boolean;
  samplesPerPixel?: number;
  JPEGTables?: Uint8Array;
  LercParameters?: ArrayLike<number>;
}

export default class BaseDecoder {
  readonly parameters: BaseDecoderParameters;

  constructor(parameters: BaseDecoderParameters) {
    this.parameters = parameters;
  }

  decodeBlock(_buffer: ArrayBuffer): Promise<ArrayBuffer> | ArrayBuffer {
    throw new Error('decodeBlock not implemented');
  }

  async decode(buffer: ArrayBuffer): Promise<ArrayBuffer> {
    const decoded = await this.decodeBlock(buffer);

    const { tileWidth, tileHeight, predictor, bitsPerSample, planarConfiguration, littleEndian } =
      this.parameters;
    if (predictor !== 1) {
      const adaptedBitsPerSample =
        Array.isArray(bitsPerSample) || ArrayBuffer.isView(bitsPerSample)
          ? Array.from(bitsPerSample as ArrayLike<number>, Number)
          : [bitsPerSample];
      return applyPredictor(
        decoded,
        predictor,
        tileWidth,
        tileHeight,
        adaptedBitsPerSample,
        planarConfiguration,
        littleEndian ?? true,
      );
    }
    return decoded;
  }
}
