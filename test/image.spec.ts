import { describe, expect, it } from 'vitest';

import {
  BaseSource,
  fromArrayBuffer,
  GeoTIFFImage,
  ImageFileDirectory,
  makeBufferSource,
  writeArrayBuffer,
} from '../src/geotiffany.js';

describe('GeoTIFFImage georeferencing', () => {
  it('should compute origin, resolution, and bbox for ModelTiepoint at (0, 0, 0)', async () => {
    const buffer = writeArrayBuffer(new Uint8Array(16), {
      width: 4,
      height: 4,
      ModelTiepoint: [0, 0, 0, 500000, 4500000, 0],
      ModelPixelScale: [10, 10, 0],
      ProjectedCSTypeGeoKey: 32632,
      GTModelTypeGeoKey: 1,
      GTRasterTypeGeoKey: 1,
    });
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage();

    expect(image.getOrigin()).toEqual([500000, 4500000, 0]);
    expect(image.getResolution()).toEqual([10, -10, 0]);
    expect(image.getBoundingBox()).toEqual([500000, 4499960, 500040, 4500000]);
  });

  it('should compute origin, resolution, bbox, and readRasters for non-zero ModelTiepoint raster coords', async () => {
    const width = 4;
    const height = 4;
    const values = new Uint8Array(width * height);
    for (let i = 0; i < values.length; ++i) {
      values[i] = i + 1;
    }
    const buffer = writeArrayBuffer(values, {
      width,
      height,
      ModelTiepoint: [100, 50, 2, 501000, 4499500, 120],
      ModelPixelScale: [10, 10, 5],
      ProjectedCSTypeGeoKey: 32632,
      GTModelTypeGeoKey: 1,
      GTRasterTypeGeoKey: 1,
    });
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage();

    expect(image.getOrigin()).toEqual([500000, 4500000, 110]);
    expect(image.getResolution()).toEqual([10, -10, 5]);
    expect(image.getBoundingBox()).toEqual([500000, 4499960, 500040, 4500000]);

    const raster = await tiff.readRasters({ bbox: [500000, 4499990, 500010, 4500000] });
    expect(Array.from(raster[0] as Uint8Array)).toEqual([1]);
  });

  it('should handle fractional ModelTiepoint raster coordinates', async () => {
    const buffer = writeArrayBuffer(new Uint8Array(4), {
      width: 2,
      height: 2,
      ModelTiepoint: [0.5, 0.5, 0, 500005, 4499995, 0],
      ModelPixelScale: [10, 10, 0],
      ProjectedCSTypeGeoKey: 32632,
      GTModelTypeGeoKey: 1,
      GTRasterTypeGeoKey: 1,
    });
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage();

    expect(image.getOrigin()).toEqual([500000, 4500000, 0]);
    expect(image.getBoundingBox()).toEqual([500000, 4499980, 500020, 4500000]);
  });

  it('should handle ModelTiepoint without ModelPixelScale edge cases', () => {
    const zeroIfd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 10],
        [257, 10],
        [33922, new Float64Array([0, 0, 0, 500000, 4500000, 0])],
      ]),
      new Map(),
      new Map(),
      0n,
    );
    const zeroImg = new GeoTIFFImage(zeroIfd, true, false, new BaseSource());
    expect(zeroImg.getOrigin()).toEqual([500000, 4500000, 0]);

    const nonZeroIfd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 10],
        [257, 10],
        [33922, new Float64Array([10, 5, 0, 500100, 4499950, 0])],
      ]),
      new Map(),
      new Map(),
      0n,
    );
    const nonZeroImg = new GeoTIFFImage(nonZeroIfd, true, false, new BaseSource());
    expect(() => nonZeroImg.getOrigin()).toThrow(
      'The image does not have an affine transformation.',
    );

    const fallbackIfd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 10],
        [257, 10],
        [33922, new Float64Array([10, 5, 0, 500100, 4499950, 0])],
        [34264, new Float64Array([10, 0, 0, 500000, 0, -10, 0, 4500000, 0, 0, 0, 0, 0, 0, 0, 1])],
      ]),
      new Map(),
      new Map(),
      0n,
    );
    const fallbackImg = new GeoTIFFImage(fallbackIfd, true, false, new BaseSource());
    expect(fallbackImg.getOrigin()).toEqual([500000, 4500000, 0]);
  });

  it('should compute origin, resolution, bbox, and readRasters for axis-aligned north-up ModelTransformation', async () => {
    const width = 4;
    const height = 4;
    const values = new Uint8Array(width * height);
    for (let i = 0; i < values.length; ++i) {
      values[i] = i + 1;
    }
    const buffer = writeArrayBuffer(values, {
      width,
      height,
      ModelTransformation: [10, 0, 0, 500000, 0, -10, 0, 4500000, 0, 0, 0, 0, 0, 0, 0, 1],
      ProjectedCSTypeGeoKey: 32632,
      GTModelTypeGeoKey: 1,
      GTRasterTypeGeoKey: 1,
    });
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage();

    expect(image.getOrigin()).toEqual([500000, 4500000, 0]);
    expect(image.getResolution()).toEqual([10, -10, 0]);
    expect(image.getBoundingBox()).toEqual([500000, 4499960, 500040, 4500000]);
    expect(image.getBoundingBox(true)).toEqual([500000, 4499960, 500040, 4500000]);

    const raster = await tiff.readRasters({ bbox: [500030, 4499960, 500040, 4499970] });
    expect(Array.from(raster[0] as Uint8Array)).toEqual([16]);

    const overviewIfd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 2],
        [257, 2],
      ]),
      new Map(),
      new Map(),
      0n,
    );
    const overviewImg = new GeoTIFFImage(overviewIfd, true, false, new BaseSource());
    expect(overviewImg.getResolution(image)).toEqual([20, -20, 0]);
  });

  it('should compute resolution and bbox for axis-aligned south-up ModelTransformation', async () => {
    const buffer = writeArrayBuffer(new Uint8Array(16), {
      width: 4,
      height: 4,
      ModelTransformation: [10, 0, 0, 500000, 0, 10, 0, 4500000, 0, 0, 0, 0, 0, 0, 0, 1],
      ProjectedCSTypeGeoKey: 32632,
      GTModelTypeGeoKey: 1,
      GTRasterTypeGeoKey: 1,
    });
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage();

    expect(image.getOrigin()).toEqual([500000, 4500000, 0]);
    expect(image.getResolution()).toEqual([10, 10, 0]);
    expect(image.getBoundingBox()).toEqual([500000, 4500000, 500040, 4500040]);
    expect(image.getBoundingBox(true)).toEqual([500000, 4500000, 500040, 4500040]);
  });

  it('should compute resolution and bbox for rotated ModelTransformation', async () => {
    const buffer = writeArrayBuffer(new Uint8Array(100), {
      width: 10,
      height: 10,
      ModelTransformation: [6, 8, 0, 500000, 8, -6, 0, 4500000, 0, 0, 0, 0, 0, 0, 0, 1],
      ProjectedCSTypeGeoKey: 32632,
      GTModelTypeGeoKey: 1,
      GTRasterTypeGeoKey: 1,
    });
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage();

    expect(image.getOrigin()).toEqual([500000, 4500000, 0]);
    expect(image.getResolution()).toEqual([10, -10, 0]);
    expect(image.getBoundingBox()).toEqual([500000, 4499940, 500140, 4500080]);
    expect(image.getBoundingBox(true)).toEqual([500000, 4499900, 500100, 4500000]);
  });
});

describe('GeoTIFFImage unpadded edge tiles', () => {
  it('reads 3-band RGB tiled image with unpadded right and bottom edge tiles', async () => {
    const width = 5;
    const height = 5;
    const tileWidth = 4;
    const tileHeight = 4;
    const samplesPerPixel = 3;

    // Ground truth pixels: unique (r, g, b) per (x, y)
    const expected = new Uint8Array(width * height * samplesPerPixel);
    for (let y = 0; y < height; ++y) {
      for (let x = 0; x < width; ++x) {
        const idx = (y * width + x) * 3;
        expected[idx] = x * 40 + 10;
        expected[idx + 1] = y * 40 + 20;
        expected[idx + 2] = (x + y) * 20 + 5;
      }
    }

    // Build 4 unpadded tiles: (4x4), (1x4), (4x1), (1x1)
    const tileDims: Array<[number, number, number, number]> = [
      [0, 0, 4, 4],
      [4, 0, 1, 4],
      [0, 4, 4, 1],
      [4, 4, 1, 1],
    ];
    const tileBuffers: Uint8Array[] = [];
    for (const [tx, ty, tw, th] of tileDims) {
      const buf = new Uint8Array(tw * th * samplesPerPixel);
      for (let y = 0; y < th; ++y) {
        for (let x = 0; x < tw; ++x) {
          const srcIdx = ((ty + y) * width + (tx + x)) * 3;
          const dstIdx = (y * tw + x) * 3;
          buf[dstIdx] = expected[srcIdx];
          buf[dstIdx + 1] = expected[srcIdx + 1];
          buf[dstIdx + 2] = expected[srcIdx + 2];
        }
      }
      tileBuffers.push(buf);
    }

    const totalSize = tileBuffers.reduce((s, b) => s + b.byteLength, 0);
    const backing = new Uint8Array(totalSize);
    const offsets: number[] = [];
    const counts: number[] = [];
    let cursor = 0;
    for (const buf of tileBuffers) {
      offsets.push(cursor);
      counts.push(buf.byteLength);
      backing.set(buf, cursor);
      cursor += buf.byteLength;
    }

    const ifd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, width],
        [257, height],
        [258, new Uint16Array([8, 8, 8])],
        [259, 1],
        [262, 2],
        [277, samplesPerPixel],
        [284, 1],
        [322, tileWidth],
        [323, tileHeight],
        [324, new Uint32Array(offsets)],
        [325, new Uint32Array(counts)],
        [339, new Uint16Array([1, 1, 1])],
      ]),
      new Map(),
      new Map(),
      0n,
    );

    const image = new GeoTIFFImage(ifd, true, false, makeBufferSource(backing.buffer));

    const interleaved = await image.readRasters({ interleave: true });
    expect(Array.from(interleaved as Uint8Array)).toEqual(Array.from(expected));

    const planar = await image.readRasters({ interleave: false });
    for (let c = 0; c < 3; ++c) {
      const band = Array.from(planar[c] as Uint8Array);
      const expectedBand = Array.from({ length: width * height }, (_, i) => expected[i * 3 + c]);
      expect(band).toEqual(expectedBand);
    }

    const rgb = await image.readRGB({ interleave: true });
    expect(Array.from(rgb as Uint8Array)).toEqual(Array.from(expected));
  });

  it('reads big-endian Uint16 tiled image with unpadded edge tiles via DataView path', async () => {
    const width = 5;
    const height = 5;
    const tileWidth = 4;
    const tileHeight = 4;

    const expected = new Uint16Array(width * height);
    for (let i = 0; i < expected.length; ++i) {
      expected[i] = 1000 + i * 17;
    }

    const tileDims: Array<[number, number, number, number]> = [
      [0, 0, 4, 4],
      [4, 0, 1, 4],
      [0, 4, 4, 1],
      [4, 4, 1, 1],
    ];
    const tileBuffers: Uint8Array[] = [];
    for (const [tx, ty, tw, th] of tileDims) {
      const buf = new ArrayBuffer(tw * th * 2);
      const dv = new DataView(buf);
      for (let y = 0; y < th; ++y) {
        for (let x = 0; x < tw; ++x) {
          dv.setUint16((y * tw + x) * 2, expected[(ty + y) * width + (tx + x)], false);
        }
      }
      tileBuffers.push(new Uint8Array(buf));
    }

    const totalSize = tileBuffers.reduce((s, b) => s + b.byteLength, 0);
    const backing = new Uint8Array(totalSize);
    const offsets: number[] = [];
    const counts: number[] = [];
    let cursor = 0;
    for (const buf of tileBuffers) {
      offsets.push(cursor);
      counts.push(buf.byteLength);
      backing.set(buf, cursor);
      cursor += buf.byteLength;
    }

    const ifd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, width],
        [257, height],
        [258, new Uint16Array([16])],
        [259, 1],
        [277, 1],
        [284, 1],
        [322, tileWidth],
        [323, tileHeight],
        [324, new Uint32Array(offsets)],
        [325, new Uint32Array(counts)],
        [339, new Uint16Array([1])],
      ]),
      new Map(),
      new Map(),
      0n,
    );

    // littleEndian = false exercises the DataView path on little-endian hosts
    const image = new GeoTIFFImage(ifd, false, false, makeBufferSource(backing.buffer));
    const [band] = await image.readRasters();
    expect(Array.from(band as Uint16Array)).toEqual(Array.from(expected));
  });
});

describe('GeoTIFFImage short SampleFormat fallback', () => {
  it('falls back to 1 when SampleFormat has fewer entries than SamplesPerPixel', async () => {
    const pixels = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 128]); // 2x1 RGBA
    const ifd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 2],
        [257, 1],
        [258, new Uint16Array([8, 8, 8, 8])],
        [259, 1],
        [273, new Uint32Array([0])],
        [277, 4],
        [278, 1],
        [279, new Uint32Array([pixels.byteLength])],
        [284, 1],
        // Only 3 entries for a 4-sample image (alpha sample missing)
        [339, new Uint16Array([1, 1, 1])],
      ]),
      new Map(),
      new Map(),
      0n,
    );

    const image = new GeoTIFFImage(ifd, true, false, makeBufferSource(pixels.buffer));
    expect(image.getSampleFormat(3)).toBe(1);
    const rasters = await image.readRasters();
    expect(Array.from(rasters[3] as Uint8Array)).toEqual([255, 128]);
  });

  it('reuses a single-entry SampleFormat across all bands', async () => {
    const floats = new Float32Array([1.5, 2.5, 3.5]); // 1x1, 3 bands
    const ifd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 1],
        [257, 1],
        [258, new Uint16Array([32, 32, 32])],
        [259, 1],
        [273, new Uint32Array([0])],
        [277, 3],
        [278, 1],
        [279, new Uint32Array([floats.byteLength])],
        [284, 1],
        // Single-entry SampleFormat=[3] for a 3-band Float32 image
        [339, new Uint16Array([3])],
      ]),
      new Map(),
      new Map(),
      0n,
    );

    const image = new GeoTIFFImage(ifd, true, false, makeBufferSource(floats.buffer));
    expect(image.getSampleFormat(0)).toBe(3);
    expect(image.getSampleFormat(1)).toBe(3);
    expect(image.getSampleFormat(2)).toBe(3);
    const rasters = await image.readRasters();
    expect(Array.from(rasters[0] as Float32Array)).toEqual([1.5]);
    expect(Array.from(rasters[1] as Float32Array)).toEqual([2.5]);
    expect(Array.from(rasters[2] as Float32Array)).toEqual([3.5]);
  });

  it('defaults to 1 when SampleFormat is empty', async () => {
    const pixels = new Uint8Array([7, 8]);
    const ifd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 2],
        [257, 1],
        [258, new Uint16Array([8])],
        [259, 1],
        [273, new Uint32Array([0])],
        [277, 1],
        [278, 1],
        [279, new Uint32Array([pixels.byteLength])],
        [284, 1],
        [339, new Uint16Array([])],
      ]),
      new Map(),
      new Map(),
      0n,
    );

    const image = new GeoTIFFImage(ifd, true, false, makeBufferSource(pixels.buffer));
    expect(image.getSampleFormat(0)).toBe(1);
    const interleaved = await image.readRasters({ interleave: true });
    expect(Array.from(interleaved as Uint8Array)).toEqual([7, 8]);
  });
});

function packBits(rows: Array<Array<number | bigint>>, bitsPerSample: number): ArrayBuffer {
  const bytesPerRow = Math.ceil((rows[0].length * bitsPerSample) / 8);
  const out = new Uint8Array(rows.length * bytesPerRow);
  const mask = (1n << BigInt(bitsPerSample)) - 1n;

  for (let y = 0; y < rows.length; ++y) {
    const row = rows[y];
    let bitPos = y * bytesPerRow * 8;
    for (const val of row) {
      const bits = BigInt(val) & mask;
      for (let b = bitsPerSample - 1; b >= 0; --b) {
        if (((bits >> BigInt(b)) & 1n) !== 0n) {
          const byteIdx = Math.floor(bitPos / 8);
          const bitInByte = 7 - (bitPos & 7);
          out[byteIdx] |= 1 << bitInByte;
        }
        bitPos += 1;
      }
    }
  }
  return out.buffer;
}

describe('GeoTIFFImage n-bit signed and multi-byte decoding', () => {
  it('decodes 12-bit signed pixel-interleaved multi-band data', async () => {
    // 2x2 image, 2 samples per pixel, 12-bit two's complement (-2048..2047)
    const row0 = [-2048, 2047, -1, 0];
    const row1 = [-100, 123, 512, -512];
    const packed = packBits([row0, row1], 12);

    const ifd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 2],
        [257, 2],
        [258, new Uint16Array([12, 12])],
        [259, 1],
        [273, new Uint32Array([0])],
        [277, 2],
        [278, 2],
        [279, new Uint32Array([packed.byteLength])],
        [284, 1],
        [339, new Uint16Array([2, 2])],
      ]),
      new Map(),
      new Map(),
      0n,
    );

    const image = new GeoTIFFImage(ifd, true, false, makeBufferSource(packed));
    const [b0, b1] = await image.readRasters();
    expect(b0).toBeInstanceOf(Int16Array);
    expect(Array.from(b0 as Int16Array)).toEqual([-2048, -1, -100, 512]);
    expect(Array.from(b1 as Int16Array)).toEqual([2047, 0, 123, -512]);

    const interleaved = await image.readRasters({ interleave: true });
    expect(interleaved).toBeInstanceOf(Int16Array);
    expect(Array.from(interleaved as Int16Array)).toEqual([...row0, ...row1]);
  });

  it('decodes 4-bit signed and 24-bit signed/unsigned pixel-interleaved data', async () => {
    // 4-bit signed (-8..7), 3 pixels x 1 row
    const row4 = [-8, -1, 0, 7];
    const packed4 = packBits([row4], 4);
    const ifd4 = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 4],
        [257, 1],
        [258, new Uint16Array([4])],
        [259, 1],
        [273, new Uint32Array([0])],
        [277, 1],
        [278, 1],
        [279, new Uint32Array([packed4.byteLength])],
        [284, 1],
        [339, new Uint16Array([2])],
      ]),
      new Map(),
      new Map(),
      0n,
    );
    const img4 = new GeoTIFFImage(ifd4, true, false, makeBufferSource(packed4));
    const [band4] = await img4.readRasters();
    expect(band4).toBeInstanceOf(Int8Array);
    expect(Array.from(band4 as Int8Array)).toEqual(row4);

    // 24-bit signed, 2 pixels x 1 row, 2 bands (tests 4-byte Uint32/Int32 stride alignment)
    const row24 = [-8388608, 8388607, -42, 123456];
    const packed24 = packBits([row24], 24);
    const ifd24 = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 2],
        [257, 1],
        [258, new Uint16Array([24, 24])],
        [259, 1],
        [273, new Uint32Array([0])],
        [277, 2],
        [278, 1],
        [279, new Uint32Array([packed24.byteLength])],
        [284, 1],
        [339, new Uint16Array([2, 2])],
      ]),
      new Map(),
      new Map(),
      0n,
    );
    const img24 = new GeoTIFFImage(ifd24, true, false, makeBufferSource(packed24));
    const [band24a, band24b] = await img24.readRasters();
    expect(band24a).toBeInstanceOf(Int32Array);
    expect(Array.from(band24a as Int32Array)).toEqual([-8388608, -42]);
    expect(Array.from(band24b as Int32Array)).toEqual([8388607, 123456]);
  });

  it('decodes 28-bit unsigned samples spanning 5 bytes and 40-bit BigInt samples', async () => {
    // 28-bit unsigned: sample 1 starts at bit 28 (innerBitOffset = 4, totalBits = 32),
    // sample 2 starts at bit 56 -> byte 7, bit 0; sample 3 at bit 84 -> innerBitOffset = 4;
    // with 26-bit samples: bit 26 (offset 2), bit 52 (offset 4), bit 78 (offset 6 -> 6+26=32),
    // bit 104 (offset 0), bit 130 (offset 2), ... For 29-bit: sample 1 at bit 29 (innerBitOffset = 5, 5+29 = 34 > 32 -> 5 bytes!)
    const row29 = [0x1fffffff, 0x15555555, 0x0aaaaaaa, 123456789];
    const packed29 = packBits([row29], 29);
    const ifd29 = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 4],
        [257, 1],
        [258, new Uint16Array([29])],
        [259, 1],
        [273, new Uint32Array([0])],
        [277, 1],
        [278, 1],
        [279, new Uint32Array([packed29.byteLength])],
        [284, 1],
        [339, new Uint16Array([1])],
      ]),
      new Map(),
      new Map(),
      0n,
    );
    const img29 = new GeoTIFFImage(ifd29, true, false, makeBufferSource(packed29));
    const [band29] = await img29.readRasters();
    expect(band29).toBeInstanceOf(Uint32Array);
    expect(Array.from(band29 as Uint32Array)).toEqual(row29);

    // 40-bit signed BigInt samples
    const row40 = [-549755813888n, 549755813887n, -1n, 42n];
    const packed40 = packBits([row40], 40);
    const ifd40 = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 4],
        [257, 1],
        [258, new Uint16Array([40])],
        [259, 1],
        [273, new Uint32Array([0])],
        [277, 1],
        [278, 1],
        [279, new Uint32Array([packed40.byteLength])],
        [284, 1],
        [339, new Uint16Array([2])],
      ]),
      new Map(),
      new Map(),
      0n,
    );
    const img40 = new GeoTIFFImage(ifd40, true, false, makeBufferSource(packed40));
    const [band40] = await img40.readRasters();
    expect(band40).toBeInstanceOf(BigInt64Array);
    expect(Array.from(band40 as BigInt64Array)).toEqual(row40);
  });

  it('handles empty 24-bit tiles without RangeError', async () => {
    const ifd = new ImageFileDirectory(
      new Map<number, unknown>([
        [256, 3],
        [257, 1],
        [258, new Uint16Array([24])],
        [259, 1],
        [277, 1],
        [284, 1],
        [322, 3],
        [323, 1],
        [324, new Uint32Array([0])],
        [325, new Uint32Array([0])],
        [339, new Uint16Array([1])],
        [42113, '999'],
      ]),
      new Map(),
      new Map(),
      0n,
    );
    const img = new GeoTIFFImage(ifd, true, false, makeBufferSource(new ArrayBuffer(0)));
    const [band] = await img.readRasters();
    expect(band).toBeInstanceOf(Uint32Array);
    expect(Array.from(band as Uint32Array)).toEqual([999, 999, 999]);
  });
});
