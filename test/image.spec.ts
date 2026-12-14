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
