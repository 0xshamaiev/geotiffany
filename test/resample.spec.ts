import { describe, expect, it } from 'vitest';

import { fromArrayBuffer, writeArrayBuffer } from '../src/geotiffany.js';
import {
  resample,
  resampleBilinear,
  resampleBilinearInterleaved,
  resampleInterleaved,
} from '../src/image/resample.js';

describe('resampleBilinear endpoint alignment', () => {
  it('aligns grid endpoints when upsampling and downsampling (planar)', () => {
    const input = [new Float32Array([0, 30, 60, 90])]; // 2x2
    const [up] = resampleBilinear(input, 2, 2, 4, 4);
    const out = Array.from(up as Float32Array);
    // Row 0: 0 -> 30 across 4 pixels: [0, 10, 20, 30]
    expect(out.slice(0, 4)).toEqual([0, 10, 20, 30]);
    // Row 3: 60 -> 90 across 4 pixels: [60, 70, 80, 90]
    expect(out.slice(12, 16)).toEqual([60, 70, 80, 90]);

    // Downsampling 4x4 back to 2x2 recovers exact corners
    const [down] = resampleBilinear([up], 4, 4, 2, 2);
    expect(Array.from(down as Float32Array)).toEqual([0, 30, 60, 90]);
  });

  it('aligns grid endpoints for interleaved arrays and handles size 1 safely', () => {
    // 2x1 RGB: [0, 100, 200] -> [30, 130, 230]
    const input = new Float32Array([0, 100, 200, 30, 130, 230]);
    const up = resampleBilinearInterleaved(input, 2, 1, 4, 1, 3) as Float32Array;
    expect(Array.from(up)).toEqual([0, 100, 200, 10, 110, 210, 20, 120, 220, 30, 130, 230]);

    // 1-pixel target should not produce NaN
    const single = resampleBilinearInterleaved(input, 2, 1, 1, 1, 3) as Float32Array;
    expect(Array.from(single)).toEqual([0, 100, 200]);
  });
});

describe('resampleBilinear noData handling', () => {
  it('excludes numeric noData sentinel from bilinear interpolation without blending artifacts', () => {
    // 2x2 with one noData corner at (0, 0) = -9999, valid corners = 100
    const input = [new Float32Array([-9999, 100, 100, 100])];
    const [out] = resample(input, 2, 2, 3, 3, 'bilinear', -9999) as [Float32Array];

    // Exact (0, 0) corner stays -9999
    expect(out[0]).toBe(-9999);
    // Midpoints touching (0, 0) ignore -9999 and resolve to 100 instead of -4949.5
    expect(out[1]).toBe(100);
    expect(out[3]).toBe(100);
    expect(out[4]).toBe(100);
    expect(out[8]).toBe(100);
  });

  it('preserves NaN noData and handles all-noData cells', () => {
    const input = [new Float32Array([Number.NaN, 50, Number.NaN, Number.NaN])];
    const [out] = resample(input, 2, 2, 3, 3, 'bilinear', Number.NaN) as [Float32Array];

    expect(Number.isNaN(out[0])).toBe(true); // exact NaN corner
    expect(out[1]).toBe(50); // midpoint between NaN and 50
    expect(out[2]).toBe(50); // exact valid corner
    expect(Number.isNaN(out[6])).toBe(true); // bottom-left NaN
    expect(Number.isNaN(out[7])).toBe(true); // bottom-center between two NaNs
  });

  it('handles noData for interleaved and BigInt arrays', () => {
    // 2x1, 2 samples: pixel 0 = [-9999, 10], pixel 1 = [20, -9999]
    const interleaved = new Float32Array([-9999, 10, 20, -9999]);
    const out = resampleInterleaved(interleaved, 2, 1, 3, 1, 2, 'bilinear', -9999) as Float32Array;
    expect(Array.from(out)).toEqual([-9999, 10, 20, 10, 20, -9999]);

    const bigInput = [new BigInt64Array([-9999n, 100n])];
    const [bigOut] = resample(bigInput, 2, 1, 3, 1, 'bilinear', -9999) as [BigInt64Array];
    expect(Array.from(bigOut)).toEqual([-9999n, 100n, 100n]);
  });

  it('uses GDAL_NODATA automatically in GeoTIFFImage.readRasters bilinear resampling', async () => {
    const buffer = writeArrayBuffer(new Float32Array([-9999, 100, 100, 100]), {
      width: 2,
      height: 2,
      GDAL_NODATA: '-9999',
    });
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage();
    expect(image.getGDALNoData()).toBe(-9999);

    const [band] = await image.readRasters({
      width: 3,
      height: 3,
      resampleMethod: 'bilinear',
    });
    const vals = Array.from(band as Float32Array);
    expect(vals[0]).toBe(-9999);
    expect(vals.slice(1)).toEqual([100, 100, 100, 100, 100, 100, 100, 100]);
  });
});
