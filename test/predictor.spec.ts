import { describe, expect, it } from 'vitest';

import { GeoTIFFImage, ImageFileDirectory, makeBufferSource } from '../src/geotiffany.js';
import { applyPredictor } from '../src/image/predictor.js';

describe('applyPredictor', () => {
  it('throws on unsupported predictor values', () => {
    const buf = new ArrayBuffer(16);
    expect(() => applyPredictor(buf, 4, 2, 2, [8], 1)).toThrow('Unsupported predictor: 4');
    expect(() => applyPredictor(buf, 99, 2, 2, [8], 1)).toThrow('Unsupported predictor: 99');
  });

  it('decodes big-endian 16-bit predictor 2 with wrap-around and multi-band stride', () => {
    // 3 pixels wide, 1 row, 2 samples per pixel (interleaved):
    // pixel 0: [100, 65500]
    // pixel 1: [300, 10]      -> diff = [200, 46] (65500 + 46 = 65546 -> 10 mod 65536)
    // pixel 2: [50,  5]       -> diff = [65286, 65531] (300 + 65286 = 65586 -> 50; 10 + 65531 = 65541 -> 5)
    const diffs = [100, 65500, 200, 46, 65286, 65531];
    const buf = new ArrayBuffer(diffs.length * 2);
    const dv = new DataView(buf);
    for (let i = 0; i < diffs.length; ++i) {
      dv.setUint16(i * 2, diffs[i], false);
    }

    applyPredictor(buf, 2, 3, 1, [16, 16], 1, false);

    const decoded = Array.from({ length: diffs.length }, (_, i) => dv.getUint16(i * 2, false));
    expect(decoded).toEqual([100, 65500, 300, 10, 50, 5]);
  });

  it('decodes big-endian 32-bit and 64-bit predictor 2', () => {
    // 32-bit BE: values [0x12345678, 0x12345680, 0x00000005]
    const diffs32 = [0x12345678, 8, (0x00000005 - 0x12345680) >>> 0];
    const buf32 = new ArrayBuffer(diffs32.length * 4);
    const dv32 = new DataView(buf32);
    for (let i = 0; i < diffs32.length; ++i) {
      dv32.setUint32(i * 4, diffs32[i], false);
    }
    applyPredictor(buf32, 2, 3, 1, [32], 1, false);
    expect([dv32.getUint32(0, false), dv32.getUint32(4, false), dv32.getUint32(8, false)]).toEqual([
      0x12345678, 0x12345680, 0x00000005,
    ]);

    // 64-bit BE: values [1000n, 5000000000n, 42n]
    const v0 = 1000n;
    const v1 = 5000000000n;
    const v2 = 42n;
    const diffs64 = [v0, BigInt.asUintN(64, v1 - v0), BigInt.asUintN(64, v2 - v1)];
    const buf64 = new ArrayBuffer(diffs64.length * 8);
    const dv64 = new DataView(buf64);
    for (let i = 0; i < diffs64.length; ++i) {
      dv64.setBigUint64(i * 8, diffs64[i], false);
    }
    applyPredictor(buf64, 2, 3, 1, [64], 1, false);
    expect([
      dv64.getBigUint64(0, false),
      dv64.getBigUint64(8, false),
      dv64.getBigUint64(16, false),
    ]).toEqual([v0, v1, v2]);
  });

  it('decodes big-endian floating-point predictor 3', () => {
    const expected = [1.5, -2.25, 100.75];
    const width = expected.length;
    const bytesPerSample = 4;

    // Encode expected floats in TIFF TN3 format: MSB byte-plane first, then horizontal byte diff
    const rawBe = new ArrayBuffer(width * bytesPerSample);
    const rawDv = new DataView(rawBe);
    for (let i = 0; i < width; ++i) {
      rawDv.setFloat32(i * 4, expected[i], false);
    }
    const rawBytes = new Uint8Array(rawBe);
    const encoded = new Uint8Array(width * bytesPerSample);
    for (let b = 0; b < bytesPerSample; ++b) {
      for (let i = 0; i < width; ++i) {
        encoded[b * width + i] = rawBytes[i * bytesPerSample + b];
      }
    }
    // Horizontal byte differencing (stride = 1)
    for (let i = encoded.length - 1; i > 0; --i) {
      encoded[i] = (encoded[i] - encoded[i - 1]) & 0xff;
    }

    const out = applyPredictor(encoded.buffer, 3, width, 1, [32], 1, false);
    const outDv = new DataView(out);
    expect([
      outDv.getFloat32(0, false),
      outDv.getFloat32(4, false),
      outDv.getFloat32(8, false),
    ]).toEqual(expected);
  });

  it('honors TIFF byte order end-to-end when reading a big-endian predictor 2 image', async () => {
    const width = 4;
    const height = 2;
    const expected = [1000, 1250, 1100, 65500, 500, 200, 800, 900];
    const encoded = new ArrayBuffer(expected.length * 2);
    const dv = new DataView(encoded);
    for (let y = 0; y < height; ++y) {
      let prev = 0;
      for (let x = 0; x < width; ++x) {
        const val = expected[y * width + x];
        const diff = x === 0 ? val : (val - prev) & 0xffff;
        dv.setUint16((y * width + x) * 2, diff, false);
        prev = val;
      }
    }

    const ifd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, width],
        [257, height],
        [258, new Uint16Array([16])],
        [259, 1],
        [273, new Uint32Array([0])],
        [277, 1],
        [278, height],
        [279, new Uint32Array([encoded.byteLength])],
        [284, 1],
        [317, 2], // Predictor = 2
        [339, new Uint16Array([1])],
      ]),
      new Map(),
      new Map(),
      0n,
    );

    const image = new GeoTIFFImage(ifd, false, false, makeBufferSource(encoded));
    const [band] = await image.readRasters();
    expect(Array.from(band as Uint16Array)).toEqual(expected);
  });
});
