import { applyPredictor } from '../image/predictor.js';
import type { TypedArray } from '../types.js';

/**
 * TIFF IFD parameters passed to compression decoders and post-decode predictors.
 */
export interface BaseDecoderParameters {
  /** Nominal width of the decoded tile or strip in pixels. */
  tileWidth: number;
  /** Nominal height of the decoded tile or strip in rows. */
  tileHeight: number;
  /** TIFF `Predictor` tag value (`1` = none, `2` = horizontal diff, `3` = floating-point). */
  predictor: number;
  /** Per-sample bit depths from the `BitsPerSample` tag. */
  bitsPerSample: number | number[] | TypedArray;
  /** TIFF `PlanarConfiguration` (`1` = chunky, `2` = planar). */
  planarConfiguration: number;
  /** Whether the parent TIFF uses little-endian byte order. */
  littleEndian?: boolean;
  /** `SamplesPerPixel` tag value (used by WebP / `WebImageDecoder`). */
  samplesPerPixel?: number;
  /** Optional shared JPEG quantization/Huffman tables from the `JPEGTables` tag. */
  JPEGTables?: Uint8Array;
  /** Optional LERC version and outer-compression descriptor from the `LercParameters` tag. */
  LercParameters?: ArrayLike<number>;
}

/**
 * Abstract base class for TIFF tile/strip compression decoders.
 *
 * @remarks
 * Subclasses implement {@link decodeBlock}; {@link decode} invokes `decodeBlock`
 * and applies TIFF predictors (`Predictor` 2 or 3) automatically.
 */
export default class BaseDecoder {
  readonly parameters: BaseDecoderParameters;

  constructor(parameters: BaseDecoderParameters) {
    this.parameters = parameters;
  }

  /**
   * Decompresses a single compressed tile or strip buffer. Subclasses must override this method.
   *
   * @param _buffer - Raw compressed bytes from the TIFF source.
   */
  decodeBlock(_buffer: ArrayBuffer): Promise<ArrayBuffer> | ArrayBuffer {
    throw new Error('decodeBlock not implemented');
  }

  /**
   * Decompresses a tile or strip buffer and reverses any configured TIFF predictor.
   *
   * @param buffer - Raw compressed bytes from the TIFF source.
   * @returns Decompressed and unpredicted pixel bytes.
   */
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
