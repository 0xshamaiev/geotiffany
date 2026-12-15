import {
  DCT_COS1,
  DCT_COS3,
  DCT_COS6,
  DCT_SIN1,
  DCT_SIN3,
  DCT_SIN6,
  DCT_SQRT1D2,
  DCT_SQRT2,
  type JpegComponent,
} from './constants.js';

/**
 * Dequantizes an 8x8 frequency-domain block and applies the separable 2D Loeffler inverse DCT,
 * level-shifting and clamping the resulting spatial samples to `[0, 255]`.
 */
function quantizeAndInverse(
  zz: Int32Array,
  qt: Int32Array,
  dataOut: Uint8Array,
  p: Int32Array,
): void {
  for (let i = 0; i < 64; i++) {
    p[i] = zz[i] * qt[i];
  }

  // Inverse DCT on rows
  for (let i = 0; i < 8; ++i) {
    const row = 8 * i;

    if (
      p[1 + row] === 0 &&
      p[2 + row] === 0 &&
      p[3 + row] === 0 &&
      p[4 + row] === 0 &&
      p[5 + row] === 0 &&
      p[6 + row] === 0 &&
      p[7 + row] === 0
    ) {
      const t = (DCT_SQRT2 * p[row] + 512) >> 10;
      p[row] = t;
      p[1 + row] = t;
      p[2 + row] = t;
      p[3 + row] = t;
      p[4 + row] = t;
      p[5 + row] = t;
      p[6 + row] = t;
      p[7 + row] = t;
      continue;
    }

    let v0 = (DCT_SQRT2 * p[row] + 128) >> 8;
    let v1 = (DCT_SQRT2 * p[4 + row] + 128) >> 8;
    let v2 = p[2 + row];
    let v3 = p[6 + row];
    let v4 = (DCT_SQRT1D2 * (p[1 + row] - p[7 + row]) + 128) >> 8;
    let v7 = (DCT_SQRT1D2 * (p[1 + row] + p[7 + row]) + 128) >> 8;
    let v5 = p[3 + row] << 4;
    let v6 = p[5 + row] << 4;

    let t = (v0 - v1 + 1) >> 1;
    v0 = (v0 + v1 + 1) >> 1;
    v1 = t;
    t = (v2 * DCT_SIN6 + v3 * DCT_COS6 + 128) >> 8;
    v2 = (v2 * DCT_COS6 - v3 * DCT_SIN6 + 128) >> 8;
    v3 = t;
    t = (v4 - v6 + 1) >> 1;
    v4 = (v4 + v6 + 1) >> 1;
    v6 = t;
    t = (v7 + v5 + 1) >> 1;
    v5 = (v7 - v5 + 1) >> 1;
    v7 = t;

    t = (v0 - v3 + 1) >> 1;
    v0 = (v0 + v3 + 1) >> 1;
    v3 = t;
    t = (v1 - v2 + 1) >> 1;
    v1 = (v1 + v2 + 1) >> 1;
    v2 = t;
    t = (v4 * DCT_SIN3 + v7 * DCT_COS3 + 2048) >> 12;
    v4 = (v4 * DCT_COS3 - v7 * DCT_SIN3 + 2048) >> 12;
    v7 = t;
    t = (v5 * DCT_SIN1 + v6 * DCT_COS1 + 2048) >> 12;
    v5 = (v5 * DCT_COS1 - v6 * DCT_SIN1 + 2048) >> 12;
    v6 = t;

    p[row] = v0 + v7;
    p[7 + row] = v0 - v7;
    p[1 + row] = v1 + v6;
    p[6 + row] = v1 - v6;
    p[2 + row] = v2 + v5;
    p[5 + row] = v2 - v5;
    p[3 + row] = v3 + v4;
    p[4 + row] = v3 - v4;
  }

  // Inverse DCT on columns
  for (let col = 0; col < 8; ++col) {
    if (
      p[8 + col] === 0 &&
      p[16 + col] === 0 &&
      p[24 + col] === 0 &&
      p[32 + col] === 0 &&
      p[40 + col] === 0 &&
      p[48 + col] === 0 &&
      p[56 + col] === 0
    ) {
      const t = (DCT_SQRT2 * p[col] + 8192) >> 14;
      p[col] = t;
      p[8 + col] = t;
      p[16 + col] = t;
      p[24 + col] = t;
      p[32 + col] = t;
      p[40 + col] = t;
      p[48 + col] = t;
      p[56 + col] = t;
      continue;
    }

    let v0 = (DCT_SQRT2 * p[col] + 2048) >> 12;
    let v1 = (DCT_SQRT2 * p[32 + col] + 2048) >> 12;
    let v2 = p[16 + col];
    let v3 = p[48 + col];
    let v4 = (DCT_SQRT1D2 * (p[8 + col] - p[56 + col]) + 2048) >> 12;
    let v7 = (DCT_SQRT1D2 * (p[8 + col] + p[56 + col]) + 2048) >> 12;
    let v5 = p[24 + col];
    let v6 = p[40 + col];

    let t = (v0 - v1 + 1) >> 1;
    v0 = (v0 + v1 + 1) >> 1;
    v1 = t;
    t = (v2 * DCT_SIN6 + v3 * DCT_COS6 + 2048) >> 12;
    v2 = (v2 * DCT_COS6 - v3 * DCT_SIN6 + 2048) >> 12;
    v3 = t;
    t = (v4 - v6 + 1) >> 1;
    v4 = (v4 + v6 + 1) >> 1;
    v6 = t;
    t = (v7 + v5 + 1) >> 1;
    v5 = (v7 - v5 + 1) >> 1;
    v7 = t;

    t = (v0 - v3 + 1) >> 1;
    v0 = (v0 + v3 + 1) >> 1;
    v3 = t;
    t = (v1 - v2 + 1) >> 1;
    v1 = (v1 + v2 + 1) >> 1;
    v2 = t;
    t = (v4 * DCT_SIN3 + v7 * DCT_COS3 + 2048) >> 12;
    v4 = (v4 * DCT_COS3 - v7 * DCT_SIN3 + 2048) >> 12;
    v7 = t;
    t = (v5 * DCT_SIN1 + v6 * DCT_COS1 + 2048) >> 12;
    v5 = (v5 * DCT_COS1 - v6 * DCT_SIN1 + 2048) >> 12;
    v6 = t;

    p[col] = v0 + v7;
    p[56 + col] = v0 - v7;
    p[8 + col] = v1 + v6;
    p[48 + col] = v1 - v6;
    p[16 + col] = v2 + v5;
    p[40 + col] = v2 - v5;
    p[24 + col] = v3 + v4;
    p[32 + col] = v3 - v4;
  }

  for (let i = 0; i < 64; ++i) {
    const sample = 128 + ((p[i] + 8) >> 4);
    dataOut[i] = sample < 0 ? 0 : Math.min(sample, 0xff);
  }
}

/**
 * Transforms all decoded 8x8 DCT blocks of `component` into spatial scanlines.
 *
 * @param component - Decoded component with populated `blocks` and `quantizationTable`.
 * @returns Array of component scanlines (`blocksPerColumn * 8` rows of `blocksPerLine * 8` bytes).
 */
export function buildComponentData(component: JpegComponent): Uint8Array[] {
  const { blocksPerLine, blocksPerColumn, blocks, quantizationTable } = component;
  if (!blocksPerLine || !blocksPerColumn || !blocks) {
    throw new Error('Missing component data');
  }
  if (!quantizationTable) {
    throw new Error('No quantization table found');
  }

  const lines: Uint8Array[] = [];
  const samplesPerLine = blocksPerLine << 3;
  const workInt = new Int32Array(64);
  const blockBytes = new Uint8Array(64);

  for (let blockRow = 0; blockRow < blocksPerColumn; blockRow++) {
    const scanLine = blockRow << 3;
    for (let i = 0; i < 8; i++) {
      lines.push(new Uint8Array(samplesPerLine));
    }
    for (let blockCol = 0; blockCol < blocksPerLine; blockCol++) {
      quantizeAndInverse(blocks[blockRow][blockCol], quantizationTable, blockBytes, workInt);

      let offset = 0;
      const sample = blockCol << 3;
      for (let j = 0; j < 8; j++) {
        const line = lines[scanLine + j];
        for (let i = 0; i < 8; i++) {
          line[sample + i] = blockBytes[offset++];
        }
      }
    }
  }
  return lines;
}
