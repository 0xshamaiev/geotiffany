import { describe, expect, it } from 'vitest';

import {
  BaseSource,
  fromArrayBuffer,
  GeoTIFFImage,
  ImageFileDirectory,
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
