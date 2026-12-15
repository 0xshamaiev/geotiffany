/*
 * Based on jpgjs (Copyright 2011 notmasteryet, Apache License 2.0):
 * http://www.apache.org/licenses/LICENSE-2.0
 */

/** Standard JPEG 8x8 DCT zig-zag coefficient scan order. */
export const DCT_ZIG_ZAG = new Int32Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);

// Fixed-point AAN/Loeffler inverse DCT scale factors (scaled by 4096)
export const DCT_COS1 = 4017; // cos(pi/16)
export const DCT_SIN1 = 799; // sin(pi/16)
export const DCT_COS3 = 3406; // cos(3*pi/16)
export const DCT_SIN3 = 2276; // sin(3*pi/16)
export const DCT_COS6 = 1567; // cos(6*pi/16)
export const DCT_SIN6 = 3784; // sin(6*pi/16)
export const DCT_SQRT2 = 5793; // sqrt(2)
export const DCT_SQRT1D2 = 2896; // sqrt(2) / 2

/** Binary tree node for JPEG Huffman decoding (leaf values are symbol bytes). */
export type HuffmanNode = Array<number | HuffmanNode>;

/** Decoded state for a single JPEG color component within a frame. */
export interface JpegComponent {
  h: number;
  v: number;
  quantizationIdx?: number;
  quantizationTable?: Int32Array;
  blocksPerLine: number;
  blocksPerColumn: number;
  blocks: Int32Array[][];
  huffmanTableDC?: HuffmanNode;
  huffmanTableAC?: HuffmanNode;
  pred?: number;
}

/** Parsed Start-Of-Frame (`SOF0` / `SOF1` / `SOF2`) header and MCU geometry. */
export interface JpegFrame {
  extended: boolean;
  progressive: boolean;
  precision: number;
  scanLines: number;
  samplesPerLine: number;
  components: Record<string, JpegComponent>;
  componentsOrder: number[];
  maxH: number;
  maxV: number;
  mcusPerLine: number;
  mcusPerColumn: number;
}

/** Parsed JFIF (`APP0`) metadata segment. */
export interface JfifInfo {
  version: { major: number; minor: number };
  densityUnits: number;
  xDensity: number;
  yDensity: number;
  thumbWidth: number;
  thumbHeight: number;
  thumbData: Uint8Array;
}

/** Parsed Adobe (`APP14`) color transform metadata segment. */
export interface AdobeInfo {
  version: number;
  flags0: number;
  flags1: number;
  transformCode: number;
}
