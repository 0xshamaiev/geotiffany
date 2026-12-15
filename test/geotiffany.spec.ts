import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import DataSlice from '../src/binary/dataslice.js';
import DataView64 from '../src/binary/dataview64.js';
import { AbortError } from '../src/binary/utils.js';
import {
  BaseSource,
  BlockedSource,
  fromArrayBuffer,
  fromBlob,
  fromUrl,
  fromUrls,
  GeoTIFF,
  type GeotiffWriterMetadata,
  globals,
  MultiGeoTIFF,
  makeFetchSource,
  makeFileSource,
  Pool,
  type ReadRGBOptions,
  type Slice,
  type SliceWithData,
  type TypedArray,
  type TypedArrayWithDimensions,
  writeArrayBuffer,
} from '../src/geotiffany.js';
import { chunk, range, toArray, toArrayRecursively } from './helpers/array-utils.js';
import { type StaticRangeServer, startStaticRangeServer } from './helpers/server.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

let staticServer: StaticRangeServer;
let pool: Pool;

beforeAll(async () => {
  staticServer = await startStaticRangeServer(__dirname);
  pool = new Pool();
});

afterAll(async () => {
  await staticServer.close();
  await pool.destroy();
});

function createSource(filename: string): BaseSource {
  return makeFileSource(`test/data/${filename}`);
}

async function performTiffTests(
  tiff: GeoTIFF,
  width: number,
  height: number,
  sampleCount: number,
  // biome-ignore lint/suspicious/noExplicitAny: TypedArray constructor assertion
  type: new (...args: any[]) => TypedArray,
): Promise<void> {
  const image = await tiff.getImage();
  expect(image).toBeTruthy();
  expect(image.getWidth()).toBe(width);
  expect(image.getHeight()).toBe(height);
  expect(image.getSamplesPerPixel()).toBe(sampleCount);
  expect(image.getGeoKeys()?.GeographicTypeGeoKey).toBe(4326);
  expect(image.getGeoKeys()?.GeogAngularUnitsGeoKey).toBe(9102);

  const allData = await image.readRasters({ window: [200, 200, 210, 210] });
  const brData = await image.readRasters({
    window: [width - 10, height - 10, width, height],
  });
  const data = await image.readRasters({ window: [200, 200, 210, 210], samples: [5] });

  const zeros = (data[0] as Uint16Array).slice().fill(0);
  expect(data[0]).not.toEqual(zeros);

  expect(allData).toHaveLength(sampleCount);
  expect(allData[0]).toBeInstanceOf(type);
  expect(brData).toHaveLength(sampleCount);
  expect(brData[0]).toBeInstanceOf(type);
  expect(data[0]).toEqual(allData[5]);
}

async function performRGBTest(
  tiff: GeoTIFF,
  options: ReadRGBOptions & { interleave: true },
  comparisonRaster: Promise<TypedArrayWithDimensions>,
  maxDiff: number,
): Promise<void> {
  const image = await tiff.getImage();
  const rgbRaster = await image.readRGB(options);
  const comp = await comparisonRaster;

  expect(rgbRaster).toHaveLength(comp.length);
  let maxObservedDiff = 0;
  for (let i = 0; i < rgbRaster.length; ++i) {
    maxObservedDiff = Math.max(maxObservedDiff, Math.abs(Number(comp[i]) - Number(rgbRaster[i])));
  }
  expect(maxObservedDiff).toBeLessThanOrEqual(maxDiff);
}

function normalize(input: unknown): string {
  return JSON.stringify(toArrayRecursively(input));
}

function generateTestDataArray(
  min: number,
  max: number,
  length: number,
  onlyWholeNumbers: boolean,
): number[] {
  const data: number[] = [];
  for (let i = 0; i < length; i++) {
    let randomValue = Math.random() * (max - min + 1) + min;
    if (onlyWholeNumbers) {
      randomValue = Math.floor(randomValue);
    }
    data.push(randomValue);
  }
  return data;
}

function getMockMetaData(height: number, width: number): GeotiffWriterMetadata {
  return {
    ImageWidth: width,
    ImageLength: height,
    BitsPerSample: [8],
    Compression: 1,
    PhotometricInterpretation: 2,
    StripOffsets: [1054],
    SamplesPerPixel: 1,
    RowsPerStrip: [height],
    StripByteCounts: [width * height],
    PlanarConfiguration: 1,
    SampleFormat: [1],
    ModelPixelScale: [0.031355, 0.031355, 0],
    ModelTiepoint: [0, 0, 0, 11.331755000000001, 46.268645, 0],
    GeoKeyDirectory: [
      1, 1, 0, 5, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326, 2049, 34737, 7, 0, 2054, 0, 1,
      9102,
    ],
    GeoAsciiParams: 'WGS 84',
    GTModelTypeGeoKey: 2,
    GTRasterTypeGeoKey: 1,
    GeographicTypeGeoKey: 4326,
    GeogCitationGeoKey: 'WGS 84',
    GDAL_NODATA: '0',
  };
}

describe('writeTypedArrays', () => {
  const dataLength = 256 * 256;

  const variousDataTypeExamples: Array<number[] | TypedArray> = [
    generateTestDataArray(0, 255, dataLength, true),
    new Int8Array(generateTestDataArray(-128, 127, dataLength, true)),
    new Uint8Array(generateTestDataArray(0, 255, dataLength, true)),
    new Uint8ClampedArray(generateTestDataArray(0, 255, dataLength, true)),
    new Int16Array(generateTestDataArray(-32768, 32767, dataLength, true)),
    new Uint16Array(generateTestDataArray(0, 65535, dataLength, true)),
    new Int32Array(generateTestDataArray(-2147483648, 2147483647, dataLength, true)),
    new Uint32Array(generateTestDataArray(0, 4294967295, dataLength, true)),
    new Float16Array(generateTestDataArray(-1000, 1000, dataLength, false)),
    new Float32Array(generateTestDataArray(-3.4e38, 3.4e38, dataLength, false)),
    new Float64Array(generateTestDataArray(Number.MIN_VALUE, Number.MAX_VALUE, dataLength, false)),
  ];

  const height = Math.sqrt(dataLength);
  const width = Math.sqrt(dataLength);

  for (const originalValues of variousDataTypeExamples) {
    const dataType = originalValues.constructor.name;
    const bytesPerElement = ArrayBuffer.isView(originalValues)
      ? originalValues.BYTES_PER_ELEMENT
      : 8;

    it(`should write ${dataType}`, async () => {
      const metadata: GeotiffWriterMetadata = { height, width };
      const newGeoTiffAsBinaryData = writeArrayBuffer(originalValues, metadata);

      const newGeoTiff = await fromArrayBuffer(newGeoTiffAsBinaryData);
      const image = await newGeoTiff.getImage();
      const [stripOffset] = toArray(
        (await image.fileDirectory.loadValue('StripOffsets')) as ArrayLike<number>,
      );
      expect(stripOffset % 2).toBe(0);
      expect(newGeoTiffAsBinaryData.byteLength).toBe(bytesPerElement * dataLength + stripOffset);

      const newValues = await image.readRasters();
      const valueArray = (toArrayRecursively(newValues) as unknown[])[0];
      expect(valueArray).toEqual(Array.from(originalValues as ArrayLike<number>));
    });

    it(`should write ${dataType} with multiple samples`, async () => {
      const Ctor = originalValues.constructor as new (length: number) => number[] | TypedArray;
      const interleavedValues = new Ctor(originalValues.length * 2) as number[];
      for (let i = 0; i < originalValues.length; ++i) {
        interleavedValues[i * 2] = (originalValues as number[])[i];
        interleavedValues[i * 2 + 1] = (originalValues as number[])[i];
      }
      const metadata: GeotiffWriterMetadata = {
        height,
        width,
        SamplesPerPixel: 2,
      };
      const newGeoTiffAsBinaryData = writeArrayBuffer(interleavedValues, metadata);

      const newGeoTiff = await fromArrayBuffer(newGeoTiffAsBinaryData);
      const image = await newGeoTiff.getImage();
      const [stripOffset] = toArray(
        (await image.fileDirectory.loadValue('StripOffsets')) as ArrayLike<number>,
      );
      expect(stripOffset % 2).toBe(0);
      expect(newGeoTiffAsBinaryData.byteLength).toBe(
        bytesPerElement * interleavedValues.length + stripOffset,
      );

      const newValues = await image.readRasters({ interleave: true });

      expect(toArrayRecursively(newValues)).toEqual(Array.from(interleavedValues));
    });
  }
});

describe('GeoTIFF - external overviews', () => {
  it('Can load over HTTP Range requests', async () => {
    const tiff = await fromUrls(`${staticServer.baseUrl}/data/overviews_external.tiff`, [
      `${staticServer.baseUrl}/data/overviews_external.tiff.ovr`,
    ]);
    const count = await tiff.getImageCount();
    expect(count).toBe(5);

    const image1 = await tiff.getImage(0);
    expect(image1.getWidth()).toBe(539);
    const image2 = await tiff.getImage(1);
    expect(image2.getWidth()).toBe(270);
    const image3 = await tiff.getImage(2);
    expect(image3.getWidth()).toBe(135);
    const image4 = await tiff.getImage(3);
    expect(image4.getWidth()).toBe(68);
    const image5 = await tiff.getImage(4);
    expect(image5.getWidth()).toBe(34);
  });
});

describe('GeoTIFF', () => {
  it('geotiffany module available', () => {
    expect(GeoTIFF).toBeTruthy();
  });

  it('should work on stripped tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('stripped.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work with fromBlob', async () => {
    const bytes = await readFile('test/data/stripped.tiff');
    const blob = new Blob([bytes]);
    const tiff = await fromBlob(blob);
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should close the GeoTIFF without errors', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('stripped.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
    expect(await tiff.close()).toBeUndefined();
  });

  it('should work on tiled tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('tiled.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on band interleaved tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('interleave.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on band interleaved tiled tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('interleave.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on LZW compressed images', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('lzw.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on deflate compressed images', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('deflate.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on deflate compressed images with predictor', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('deflate_predictor.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on deflate compressed images with predictor and big strips', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('deflate_predictor_big_strips.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on tiled deflate compressed images with predictor', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('deflate_predictor_tiled.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on band interleaved, lzw compressed, and tiled tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('tiledplanarlzw.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on Int32 tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('int32.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Int32Array);
  });

  it('should work on UInt32 tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('uint32.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint32Array);
  });

  it('should work on Float32 tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('float32.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Float32Array);
  });

  it('should work on Float64 tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('float64.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Float64Array);
  });

  it('should work on Float64 and lzw compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('float64lzw.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Float64Array);
  });

  it('should work on packbit compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('packbits.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work with BigTIFFs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('bigtiff.tiff'));
    expect(tiff.bigTiff).toBe(true);
    expect(typeof tiff.firstIFDOffset).toBe('bigint');
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should read the big-endian Sentinel-2 mosaic regression fixture', async () => {
    const tiff = await GeoTIFF.fromSource(
      createSource('sentinel2-quarterly-mosaic-big-endian.tiff'),
    );
    const image = await tiff.getImage();

    expect(image.getWidth()).toBe(1130);
    expect(image.getHeight()).toBe(1250);
    expect(image.getSamplesPerPixel()).toBe(3);
    expect(image.fileDirectory.deferredArrays.has(279)).toBe(true);

    const stripByteCounts = (await image.fileDirectory.loadValue('StripByteCounts')) as Uint32Array;
    expect(stripByteCounts).toBeInstanceOf(Uint32Array);
    expect(stripByteCounts).toHaveLength(157);
    expect(Array.from(stripByteCounts.slice(0, 3))).toEqual([23020, 22769, 22699]);

    const rasters = await image.readRasters({ window: [100, 100, 101, 101] });
    expect(rasters).toHaveLength(3);
    expect(rasters[0]).toBeInstanceOf(Uint8Array);
    expect(rasters.map((raster) => raster[0])).toEqual([84, 78, 53]);
  });

  it('should work with NASAs LZW compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('nasa_raster.tiff'));
    const image = await tiff.getImage();
    await image.readRasters();
  });

  it('should work on LERC compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('lerc.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should read the same LERC pixels with and without the worker pool', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('lerc.tiff'));
    const image = await tiff.getImage();
    const options = { window: [200, 200, 210, 210], interleave: true as const };
    const expected = await image.readRasters(options);
    const actual = await image.readRasters({ ...options, pool });
    expect(actual).toEqual(expected);
  });

  it('should work on band interleaved LERC compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('lerc_interleave.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on LERC deflate compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('lerc_deflate.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on LERC Zstandard compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('lerc_zstd.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on Zstandard compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('zstd.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Uint16Array);
  });

  it('should work on Float32 and LERC compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('float32lerc.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Float32Array);
  });

  it('should work on Float32 and band interleaved LERC compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('float32lerc_interleave.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Float32Array);
  });

  it('should work on Float32 and LERC deflate compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('float32lerc_deflate.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Float32Array);
  });

  it('should work on Float32 and LERC Zstandard compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('float32lerc_zstd.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Float32Array);
  });

  it('should work on Float32 and Zstandard compressed tiffs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('float32zstd.tiff'));
    await performTiffTests(tiff, 539, 448, 15, Float32Array);
  });

  it('should work with worker pool', async () => {
    const testPool = new Pool();
    try {
      const tiff = await GeoTIFF.fromSource(createSource('nasa_raster.tiff'));
      const image = await tiff.getImage();
      await image.readRasters({ pool: testPool });
    } finally {
      await testPool.destroy();
    }
  });

  it('should work with LZW compressed tiffs that have an EOI Code after a CLEAR code', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('lzw_clear_eoi/lzw.tiff'));
    const image = await tiff.getImage();
    await image.readRasters();
  });
});

describe('n-bit uint and native Float16 tests', () => {
  const wnd = [100, 100, 150, 150];
  for (const n of [10, 11, 12, 13, 14, 15]) {
    it(`should correctly read ${n}-bit datasets pixel interleaved`, async () => {
      const truncValue = (1 << n) - 1;
      const origTiff = await GeoTIFF.fromSource(createSource('stripped.tiff'));
      const origData = await (await origTiff.getImage()).readRasters({ window: wnd, samples: [0] });

      const testTiff = await GeoTIFF.fromSource(createSource(`n_bit_${n}.tiff`));
      const testImage = await testTiff.getImage();
      const testData = await testImage.readRasters({ window: wnd, samples: [0] });

      expect(testImage.getBitsPerSample()).toBe(n);

      for (let s = 0; s < origData.length; ++s) {
        const origSample = origData[s];
        const testSample = testData[s];
        for (let i = 0; i < origSample.length; ++i) {
          expect(Number(testSample[i])).toBe(Math.min(Number(origSample[i]), truncValue));
        }
      }
    });

    it(`should correctly read ${n}-bit datasets band interleaved`, async () => {
      const truncValue = (1 << n) - 1;
      const origTiff = await GeoTIFF.fromSource(createSource('stripped.tiff'));
      const origData = await (await origTiff.getImage()).readRasters({ window: wnd, samples: [0] });

      const testTiff = await GeoTIFF.fromSource(createSource(`n_bit_interleave_${n}.tiff`));
      const testImage = await testTiff.getImage();
      const testData = await testImage.readRasters({ window: wnd, samples: [0] });

      expect(testImage.getBitsPerSample()).toBe(n);

      for (let s = 0; s < origData.length; ++s) {
        const origSample = origData[s];
        const testSample = testData[s];
        for (let i = 0; i < origSample.length; ++i) {
          expect(Number(testSample[i])).toBe(Math.min(Number(origSample[i]), truncValue));
        }
      }
    });

    it(`should correctly read ${n}-bit tiled datasets`, async () => {
      const truncValue = (1 << n) - 1;
      const origTiff = await GeoTIFF.fromSource(createSource('stripped.tiff'));
      const origData = await (await origTiff.getImage()).readRasters({ window: wnd, samples: [0] });

      const testTiff = await GeoTIFF.fromSource(createSource(`n_bit_tiled_${n}.tiff`));
      const testImage = await testTiff.getImage();
      const testData = await testImage.readRasters({ window: wnd, samples: [0] });

      expect(testImage.getBitsPerSample()).toBe(n);

      for (let s = 0; s < origData.length; ++s) {
        const origSample = origData[s];
        const testSample = testData[s];
        for (let i = 0; i < origSample.length; ++i) {
          expect(Number(testSample[i])).toBe(Math.min(Number(origSample[i]), truncValue));
        }
      }
    });
  }

  it('should return native Float16Array for 16-bit float pixel interleaved datasets', async () => {
    const origTiff = await GeoTIFF.fromSource(createSource('stripped.tiff'));
    const origData = await (await origTiff.getImage()).readRasters({ window: wnd, samples: [0] });

    const testTiff = await GeoTIFF.fromSource(createSource('float_n_bit_16.tiff'));
    const testImage = await testTiff.getImage();
    const testData = await testImage.readRasters({ window: wnd, samples: [0] });

    expect(testImage.getBitsPerSample()).toBe(16);
    expect(testData[0]).toBeInstanceOf(Float16Array);

    for (let s = 0; s < origData.length; ++s) {
      const origSample = origData[s];
      const testSample = testData[s];
      for (let i = 0; i < origSample.length; ++i) {
        expect(Math.abs(Number(testSample[i]) - Number(origSample[i]))).toBeLessThan(100);
      }
    }
  });

  it('should return native Float16Array for 16-bit float band interleaved datasets', async () => {
    const origTiff = await GeoTIFF.fromSource(createSource('stripped.tiff'));
    const origData = await (await origTiff.getImage()).readRasters({ window: wnd, samples: [0] });

    const testTiff = await GeoTIFF.fromSource(createSource('float_n_bit_interleave_16.tiff'));
    const testImage = await testTiff.getImage();
    const testData = await testImage.readRasters({ window: wnd, samples: [0] });

    expect(testImage.getBitsPerSample()).toBe(16);
    expect(testData[0]).toBeInstanceOf(Float16Array);

    for (let s = 0; s < origData.length; ++s) {
      const origSample = origData[s];
      const testSample = testData[s];
      for (let i = 0; i < origSample.length; ++i) {
        expect(Math.abs(Number(testSample[i]) - Number(origSample[i]))).toBeLessThan(100);
      }
    }
  });

  it('should return native Float16Array for 16-bit float tiled datasets', async () => {
    const origTiff = await GeoTIFF.fromSource(createSource('stripped.tiff'));
    const origData = await (await origTiff.getImage()).readRasters({ window: wnd, samples: [0] });

    const testTiff = await GeoTIFF.fromSource(createSource('float_n_bit_tiled_16.tiff'));
    const testImage = await testTiff.getImage();
    const testData = await testImage.readRasters({ window: wnd, samples: [0] });

    expect(testImage.getBitsPerSample()).toBe(16);
    expect(testData[0]).toBeInstanceOf(Float16Array);

    for (let s = 0; s < origData.length; ++s) {
      const origSample = origData[s];
      const testSample = testData[s];
      for (let i = 0; i < origSample.length; ++i) {
        expect(Math.abs(Number(testSample[i]) - Number(origSample[i]))).toBeLessThan(100);
      }
    }
  });
});

describe('ifdRequestTests', () => {
  const offsets = [8n, 2712n, 4394n];
  const source = 'multi-channel.ome.tif';

  it('requesting first image only parses first IFD', async () => {
    const tiff = await GeoTIFF.fromSource(createSource(source));
    await tiff.getImage(0);
    expect(tiff.ifdRequests).toHaveLength(1);
  });

  it('requesting last image parses all IFDs', async () => {
    const tiff = await GeoTIFF.fromSource(createSource(source));
    await tiff.getImage(2);
    expect(tiff.ifdRequests).toHaveLength(3);
  });

  it('requesting third image after manually parsing second yields 2 ifdRequests', async () => {
    const tiff = await GeoTIFF.fromSource(createSource(source));
    const index = 1;
    tiff.ifdRequests[index] = tiff.parser.parseFileDirectoryAt(offsets[index]);
    await tiff.getImage(index + 1);
    expect(tiff.ifdRequests.filter((req) => req instanceof Promise)).toHaveLength(2);
  });

  it('should be able to manually set ifdRequests and readRasters', async () => {
    const tiff = await GeoTIFF.fromSource(createSource(source));
    tiff.ifdRequests.splice(
      0,
      tiff.ifdRequests.length,
      ...offsets.map((offset) => tiff.parser.parseFileDirectoryAt(offset)),
    );
    await Promise.all(
      offsets.map(async (_, i) => {
        const image = await tiff.getImage(i);
        await image.readRasters();
      }),
    );
  });

  it('rejects a self-referencing IFD chain', async () => {
    const buffer = new ArrayBuffer(14);
    const view = new DataView(buffer);
    view.setUint16(0, 0x4949, true);
    view.setUint16(2, 42, true);
    view.setUint32(4, 8, true);
    view.setUint16(8, 0, true);
    view.setUint32(10, 8, true);

    const tiff = await fromArrayBuffer(buffer);
    await expect(tiff.getImageCount()).rejects.toThrow(
      'Invalid TIFF: cyclic IFD chain at byte offset 8',
    );
  });

  it('rejects a multi-IFD cyclic directory chain', async () => {
    const buffer = new ArrayBuffer(20);
    const view = new DataView(buffer);
    view.setUint16(0, 0x4949, true);
    view.setUint16(2, 42, true);
    view.setUint32(4, 8, true);
    view.setUint16(8, 0, true);
    view.setUint32(10, 14, true);
    view.setUint16(14, 0, true);
    view.setUint32(16, 8, true);

    const tiff = await fromArrayBuffer(buffer);
    expect(await tiff.getImage(0)).toBeTruthy();
    expect(await tiff.getImage(1)).toBeTruthy();
    await expect(tiff.getImageCount()).rejects.toThrow(
      'Invalid TIFF: cyclic IFD chain at byte offset 8',
    );
  });
});

describe('Empty tile tests', () => {
  it('should be able to read tiffs with empty tiles', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('empty_tiles.tiff'));
    const image = await tiff.getImage();
    expect(image).toBeTruthy();
    expect(image.getWidth()).toBe(541);
    expect(image.getHeight()).toBe(449);
    expect(image.getSamplesPerPixel()).toBe(3);
  });

  it('should be able to read tiffs with empty uint16 tiles', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('empty_tiles_16.tiff'));
    const image = await tiff.getImage();
    expect(image).toBeTruthy();
    expect(image.getWidth()).toBe(541);
    expect(image.getHeight()).toBe(449);
    expect(image.getSamplesPerPixel()).toBe(3);
  });

  const options = { width: 541, height: 449, interleave: true as const, samples: [0, 1, 2] };
  const readImage = async (fname: string): Promise<TypedArrayWithDimensions> => {
    const tiff = await GeoTIFF.fromSource(createSource(fname));
    const image = await tiff.getImage();
    return image.readRasters(options);
  };

  it('should interpret empty tiles', async () => {
    const comp = await readImage('rgb.tiff');
    const rgb = await readImage('empty_tiles.tiff');
    expect(rgb).toHaveLength(comp.length);
    let maxDiff = 0;
    for (let i = 0; i < rgb.length; ++i) {
      maxDiff = Math.max(maxDiff, Math.abs(Number(comp[i]) - Number(rgb[i])));
    }
    expect(maxDiff).toBe(0);
  });

  it('should interpret empty tiles with nodata', async () => {
    const comp = await readImage('rgb.tiff');
    const rgb = await readImage('empty_tiles_nodata.tiff');
    expect(rgb).toHaveLength(comp.length);
    let maxDiff = 0;
    for (let i = 0; i < rgb.length; ++i) {
      maxDiff = Math.max(maxDiff, Math.abs(Number(comp[i]) - Number(rgb[i])));
    }
    expect(maxDiff).toBe(0);
  });

  it('should interpret empty uint16 tiles', async () => {
    const comp = await readImage('rgb.tiff');
    const rgb = await readImage('empty_tiles_16.tiff');
    expect(rgb).toHaveLength(comp.length);
    let maxDiff = 0;
    for (let i = 0; i < rgb.length; ++i) {
      maxDiff = Math.max(maxDiff, Math.abs(Number(comp[i]) - Number(rgb[i])));
    }
    expect(maxDiff).toBe(0);
  });

  it('should interpret empty uint16 tiles and nodata==256', async () => {
    const comp = await readImage('rgb.tiff');
    const rgb = await readImage('empty_tiles_16_nodata256.tiff');
    expect(rgb).toHaveLength(comp.length);
    let maxDiff = 0;
    for (let i = 0; i < rgb.length; ++i) {
      const compSample = Number(comp[i]) === 0 ? 256 : Number(comp[i]);
      maxDiff = Math.max(maxDiff, Math.abs(compSample - Number(rgb[i])));
    }
    expect(maxDiff).toBe(0);
  });
});

describe('RGB-tests', () => {
  const options = { window: [250, 250, 300, 300], interleave: true as const };
  const comparisonRaster = (async () => {
    const tiff = await GeoTIFF.fromSource(createSource('rgb.tiff'));
    const image = await tiff.getImage();
    return image.readRasters(options);
  })();

  it('should work with CMYK files', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('cmyk.tif'));
    await performRGBTest(tiff, options, comparisonRaster, 1);
  });

  it('should work with YCbCr files', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('ycbcr.tif'));
    await performRGBTest(tiff, options, comparisonRaster, 27);
  });

  it('should work with paletted files', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('rgb_paletted.tiff'));
    await performRGBTest(tiff, options, comparisonRaster, 15);
  });

  it('should read into non-interleaved arrays if requested', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('rgb.tiff'));
    const image = await tiff.getImage();
    const data = await image.readRGB({ ...options, interleave: false });
    expect(data).toHaveLength(3);
    expect(data[0]).toHaveLength(50 * 50);
    expect(data[1]).toHaveLength(50 * 50);
    expect(data[2]).toHaveLength(50 * 50);
  });
});

describe('RGB-tests for grayscale images', () => {
  function makeGrayscaleTiff(
    width: number,
    height: number,
    bitsPerSample: number,
    photometric: number,
    bytes: number[],
  ): ArrayBuffer {
    const entries: Array<[number, number, number]> = [
      [256, 3, width],
      [257, 3, height],
      [258, 3, bitsPerSample],
      [259, 3, 1],
      [262, 3, photometric],
      [273, 4, 0],
      [277, 3, 1],
      [278, 3, height],
      [279, 4, bytes.length],
    ];
    const dataOffset = 8 + 2 + entries.length * 12 + 4;
    entries[5][2] = dataOffset;
    const buffer = new ArrayBuffer(dataOffset + bytes.length);
    const view = new DataView(buffer);
    view.setUint16(0, 0x4949, true);
    view.setUint16(2, 42, true);
    view.setUint32(4, 8, true);
    view.setUint16(8, entries.length, true);
    entries.forEach(([tag, type, value], i) => {
      const offset = 10 + i * 12;
      view.setUint16(offset, tag, true);
      view.setUint16(offset + 2, type, true);
      view.setUint32(offset + 4, 1, true);
      if (type === 3) {
        view.setUint16(offset + 8, value, true);
      } else {
        view.setUint32(offset + 8, value, true);
      }
    });
    new Uint8Array(buffer, dataOffset).set(bytes);
    return buffer;
  }

  async function readRed(buffer: ArrayBuffer): Promise<number[]> {
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage();
    const [red, green, blue] = (await image.readRGB({ interleave: false })) as Uint8Array[];
    expect(Array.from(green)).toEqual(Array.from(red));
    expect(Array.from(blue)).toEqual(Array.from(red));
    return Array.from(red);
  }

  it('should map WhiteIsZero 8-bit samples to inverted gray values', async () => {
    const red = await readRed(makeGrayscaleTiff(4, 1, 8, 0, [0, 1, 128, 255]));
    expect(red).toEqual([255, 254, 127, 0]);
  });

  it('should map WhiteIsZero 1-bit samples to white and black', async () => {
    const red = await readRed(makeGrayscaleTiff(2, 1, 1, 0, [0x80]));
    expect(red).toEqual([0, 255]);
  });

  it('should map BlackIsZero 1-bit samples to black and white', async () => {
    const red = await readRed(makeGrayscaleTiff(2, 1, 1, 1, [0x80]));
    expect(red).toEqual([255, 0]);
  });

  it('should scale BlackIsZero 4-bit samples to the full 0-255 range', async () => {
    const red = await readRed(makeGrayscaleTiff(4, 1, 4, 1, [0x05, 0xaf]));
    expect(red).toEqual([0, 85, 170, 255]);
  });

  it('should keep BlackIsZero 8-bit samples unchanged', async () => {
    const red = await readRed(makeGrayscaleTiff(4, 1, 8, 1, [0, 1, 128, 255]));
    expect(red).toEqual([0, 1, 128, 255]);
  });

  it('should scale BlackIsZero 16-bit samples to the full 0-255 range', async () => {
    const red = await readRed(makeGrayscaleTiff(3, 1, 16, 1, [0x00, 0x00, 0x00, 0x80, 0xff, 0xff]));
    expect(red).toEqual([0, 128, 255]);
  });
});

describe('RGB-tests for CIELab images', () => {
  it('should scale 8-bit L* from 0-255 to 0-100', async () => {
    const lab = new Uint8Array([0, 0, 0, 64, 0, 0, 128, 0, 0, 192, 0, 0, 255, 0, 0]);
    const buffer = writeArrayBuffer(lab, {
      width: 5,
      height: 1,
      SamplesPerPixel: 3,
      PhotometricInterpretation: 8,
    });
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage();
    const [red, green, blue] = (await image.readRGB({ interleave: false })) as Uint8Array[];

    const expected = [0, 60, 119, 185, 255];
    for (const channel of [red, green, blue]) {
      Array.from(channel).forEach((value, i) => {
        expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(1);
      });
    }
  });
});

describe('RGB-tests for CMYK images', () => {
  it('should map CMYK samples to the full 0-255 range', async () => {
    const cmyk = new Uint8Array([
      0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 128, 10, 20, 30, 40,
    ]);
    const buffer = writeArrayBuffer(cmyk, {
      width: 5,
      height: 1,
      SamplesPerPixel: 4,
      PhotometricInterpretation: 5,
    });
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage();
    const rgb = (await image.readRGB({ interleave: true })) as Uint8Array;

    expect(Array.from(rgb)).toEqual([
      255, 255, 255, 0, 0, 0, 0, 255, 255, 127, 127, 127, 207, 198, 190,
    ]);
  });
});

describe('Abort signal', () => {
  const source = 'multi-channel.ome.tif';

  it('Abort signal on readRasters throws AbortError', async () => {
    const tiff = await GeoTIFF.fromSource(createSource(source));
    const image = await tiff.getImage(0);
    const abortController = new AbortController();
    abortController.abort();
    await expect(image.readRasters({ signal: abortController.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('Abort signal on readRGB throws AbortError', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('rgb_paletted.tiff'));
    const image = await tiff.getImage();
    const abortController = new AbortController();
    abortController.abort();
    await expect(image.readRGB({ signal: abortController.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});

describe('RGBA-tests', () => {
  const options = { window: [250, 250, 300, 300], interleave: true as const, enableAlpha: true };
  const comparisonRaster = (async () => {
    const tiff = await GeoTIFF.fromSource(createSource('RGBA.tiff'));
    const image = await tiff.getImage();
    return image.readRasters({ window: [250, 250, 300, 300], interleave: true });
  })();

  it('should work with RGBA files', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('RGBA.tiff'));
    await performRGBTest(tiff, options, comparisonRaster, 3);
  });
});

describe('Geo metadata tests', () => {
  it('should get origin, resolution, and bounding box via tie points and scale', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('stripped.tiff'));
    const image = await tiff.getImage();
    expect(Array.isArray(image.getResolution())).toBe(true);
    expect(Array.isArray(image.getOrigin())).toBe(true);
    expect(Array.isArray(image.getBoundingBox())).toBe(true);
  });

  it('should get geo keys', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('stripped.tiff'));
    const image = await tiff.getImage();
    expect(image.getGeoKeys()).toHaveProperty('GeographicTypeGeoKey', 4326);
  });

  it('should get the bounding box of skewed images', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('umbra_mount_yasur.tiff'));
    const image = await tiff.getImage();
    expect(image.getBoundingBox()).toEqual([
      336494.9320674397, 7839364.913043569, 337934.4836350695, 7840804.464611199,
    ]);
  });
});

describe('GDAL_METADATA tests', () => {
  it('should parse stats for specific sample', async () => {
    const tiff = await GeoTIFF.fromSource(
      createSource('abetow-ERD2018-EBIRD_SCIENCE-20191109-a5cf4cb2_hr_2018_abundance_median.tiff'),
    );
    const image = await tiff.getImage();
    expect(await image.getGDALMetadata(10)).toEqual({
      STATISTICS_MAXIMUM: '7.2544522285461',
      STATISTICS_MEAN: 'nan',
      STATISTICS_MINIMUM: '0',
      STATISTICS_STDDEV: 'nan',
    });
  });

  it('should parse stats for single-band GeoTIFF', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('nt_20201024_f18_nrt_s.tif'));
    const image = await tiff.getImage();
    expect(await image.getGDALMetadata()).toEqual({});
    expect(await image.getGDALMetadata(0)).toEqual({
      STATISTICS_MAXIMUM: '100',
      STATISTICS_MEAN: '28.560288669249',
      STATISTICS_MINIMUM: '0',
      STATISTICS_STDDEV: '39.349526064368',
    });
  });

  it('should parse layer type', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('eu_pasture.tiff'));
    const image = await tiff.getImage();
    expect(await image.getGDALMetadata(0)).toEqual({
      LAYER_TYPE: 'athematic',
    });
  });

  it('should parse color interpretation', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('utm.tif'));
    const image = await tiff.getImage();
    expect(await image.getGDALMetadata(0)).toEqual({
      COLORINTERP: 'Palette',
    });
  });

  it('should parse stats for another single-band GeoTIFF', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('vestfold.tif'));
    const image = await tiff.getImage();
    expect(await image.getGDALMetadata(0)).toEqual({
      STATISTICS_MAXIMUM: '332.6073328654',
      STATISTICS_MEAN: '83.638959236148',
      STATISTICS_MINIMUM: '18.103807449341',
      STATISTICS_STDDEV: '69.590554367352',
    });
  });

  it('should parse creation times', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('wind_direction.tif'));
    const image = await tiff.getImage();
    expect(await image.getGDALMetadata(0)).toEqual({
      creationTime: '1497289465',
      creationTimeString: '2017-06-12T17:44:25.466257Z',
      name: 'Wind_Dir_SFC',
    });
  });

  it('should parse top-level metadata when no sample is specified', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('wind_direction.tif'));
    const image = await tiff.getImage();
    expect(await image.getGDALMetadata()).toEqual({
      DATUM: 'WGS84',
    });
  });
});

describe('COG tests', () => {
  it('should parse the header ghost area when present', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('cog.tiff'));
    expect(await tiff.getGhostValues()).toEqual({
      GDAL_STRUCTURAL_METADATA_SIZE: '000140 bytes',
      LAYOUT: 'IFDS_BEFORE_DATA',
      BLOCK_ORDER: 'ROW_MAJOR',
      BLOCK_LEADER: 'SIZE_AS_UINT4',
      BLOCK_TRAILER: 'LAST_4_BYTES_REPEATED',
      KNOWN_INCOMPATIBLE_EDITION: 'NO',
    });
  });

  it('should return null when no ghost area is present', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('initial.tiff'));
    expect(await tiff.getGhostValues()).toBeNull();
  });
});

describe('fillValue', () => {
  it('should fill pixels outside the image area (to the left and above)', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('cog.tiff'));
    const image = await tiff.getImage(0);
    const data = await image.readRasters({ window: [-1, -1, 0, 0], fillValue: 42 });
    expect(data).toHaveLength(15);
    for (const band of data) {
      expect(band).toEqual(new Uint16Array([42]));
    }
  });

  it('should fill pixels outside the image area (to the right and below)', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('cog.tiff'));
    const image = await tiff.getImage(0);
    const data = await image.readRasters({ window: [512, 512, 513, 513], fillValue: 42 });
    expect(data).toHaveLength(15);
    for (const band of data) {
      expect(band).toEqual(new Uint16Array([42]));
    }
  });

  it('should fill areas in overview tiles outside the image extent (left, with worker pool)', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('cog.tiff'));
    const image = await tiff.getImage(1);
    const data = await image.readRasters({ window: [269, 0, 270, 1], fillValue: 42, pool });
    expect(data).toHaveLength(15);
    for (const band of data) {
      expect(band).toEqual(new Uint16Array([42]));
    }
  });

  it('should fill areas in overview tiles outside the image extent (below, with worker pool)', async () => {
    const tiff = await GeoTIFF.fromSource(createSource('cog.tiff'));
    const image = await tiff.getImage(1);
    const data = await image.readRasters({ window: [0, 224, 1, 225], fillValue: 42, pool });
    expect(data).toHaveLength(15);
    for (const band of data) {
      expect(band).toEqual(new Uint16Array([42]));
    }
  });
});

describe('64-bit BigInt & BigTIFF tests', () => {
  it('DataView64 uint64 reads full 64-bit unsigned BigInt including 2^64 - 1', () => {
    const littleEndianBytes = new Uint8Array([
      0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x1f, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
      0xff,
    ]);
    const littleEndianView = new DataView64(littleEndianBytes.buffer);
    const bigEndianBytes = new Uint8Array([
      0x00, 0x1f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
      0xff,
    ]);
    const bigEndianView = new DataView64(bigEndianBytes.buffer);

    expect(littleEndianView.getUint64(0, true)).toBe((1n << 53n) - 1n);
    expect(bigEndianView.getUint64(0, false)).toBe((1n << 53n) - 1n);
    expect(littleEndianView.getUint64(8, true)).toBe((1n << 64n) - 1n);
    expect(bigEndianView.getUint64(8, false)).toBe((1n << 64n) - 1n);
  });

  it('DataView64 negative and positive int64 read exact BigInt values', () => {
    const negLE = new Uint8Array([0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0xf0, 0xff]);
    const negBE = new Uint8Array([0xff, 0xf0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01]);
    expect(new DataView64(negLE.buffer).getInt64(0, true)).toBe(-((1n << 52n) - 1n));
    expect(new DataView64(negBE.buffer).getInt64(0, false)).toBe(-((1n << 52n) - 1n));

    const posLE = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x0f, 0x00]);
    const posBE = new Uint8Array([0x00, 0x0f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    expect(new DataView64(posLE.buffer).getInt64(0, true)).toBe((1n << 52n) - 1n);
    expect(new DataView64(posBE.buffer).getInt64(0, false)).toBe((1n << 52n) - 1n);
  });

  it('DataSlice reads int64 and uint64 accurately with non-zero BigInt sliceOffset', () => {
    const baseOffset = 0x1_0000_0000_0000n; // > 4 GB and > 2^48
    const buf = new ArrayBuffer(16);
    const view = new DataView(buf);
    view.setBigInt64(0, -9223372036854775808n, true);
    view.setBigUint64(8, 0xffffffffffffffffn, true);

    const slice = new DataSlice(buf, baseOffset, true, true);
    expect(slice.covers(baseOffset, 16)).toBe(true);
    expect(slice.readInt64(baseOffset)).toBe(-9223372036854775808n);
    expect(slice.readUint64(baseOffset + 8n)).toBe(0xffffffffffffffffn);
    expect(slice.readOffset(baseOffset + 8n)).toBe(0xffffffffffffffffn);
  });

  it('reads synthetic BigTIFF with >4GB bigint offsets and 64-bit integer rasters (BigUint64Array & BigInt64Array)', async () => {
    const highIfdOffset = 0x1_0000_1000n; // > 4 GB
    const highDataOffset = 0x2_0000_2000n; // > 8 GB

    const buildBigTiffFixtures = (sampleFormat: 1 | 2) => {
      const header = new ArrayBuffer(1024);
      const hv = new DataView(header);
      hv.setUint16(0, 0x4949, false); // little-endian 'II'
      hv.setUint16(2, 43, true); // BigTIFF magic
      hv.setUint16(4, 8, true); // offset byte size
      hv.setUint16(6, 0, true); // reserved
      hv.setBigUint64(8, highIfdOffset, true);

      // IFD with 9 entries (2x2 single-band 64-bit int image)
      const ifdBuf = new ArrayBuffer(4096);
      const iv = new DataView(ifdBuf);
      iv.setBigUint64(0, 9n, true);

      let pos = 8;
      const writeEntry = (tag: number, type: number, count: bigint, value: bigint) => {
        iv.setUint16(pos, tag, true);
        iv.setUint16(pos + 2, type, true);
        iv.setBigUint64(pos + 4, count, true);
        iv.setBigUint64(pos + 12, value, true);
        pos += 20;
      };

      writeEntry(256, globals.fieldTypes.LONG, 1n, 2n); // ImageWidth
      writeEntry(257, globals.fieldTypes.LONG, 1n, 2n); // ImageLength
      writeEntry(258, globals.fieldTypes.SHORT, 1n, 64n); // BitsPerSample
      writeEntry(259, globals.fieldTypes.SHORT, 1n, 1n); // Compression = raw
      writeEntry(262, globals.fieldTypes.SHORT, 1n, 1n); // PhotometricInterpretation = BlackIsZero
      writeEntry(273, globals.fieldTypes.LONG8, 1n, highDataOffset); // StripOffsets
      writeEntry(277, globals.fieldTypes.SHORT, 1n, 1n); // SamplesPerPixel
      writeEntry(279, globals.fieldTypes.LONG8, 1n, 32n); // StripByteCounts (4 * 8 bytes)
      writeEntry(339, globals.fieldTypes.SHORT, 1n, BigInt(sampleFormat)); // SampleFormat
      iv.setBigUint64(pos, 0n, true); // next IFD = 0

      const pixelBuf = new ArrayBuffer(32);
      const pv = new DataView(pixelBuf);
      if (sampleFormat === 1) {
        pv.setBigUint64(0, 0n, true);
        pv.setBigUint64(8, 9007199254740993n, true);
        pv.setBigUint64(16, 1234567890123456789n, true);
        pv.setBigUint64(24, 0xffffffffffffffffn, true);
      } else {
        pv.setBigInt64(0, -9223372036854775808n, true);
        pv.setBigInt64(8, -9007199254740993n, true);
        pv.setBigInt64(16, 0n, true);
        pv.setBigInt64(24, 9223372036854775807n, true);
      }

      class VirtualBigSource extends BaseSource {
        override async fetchSlice(slice: Slice): Promise<SliceWithData> {
          if (slice.offset === 0n) {
            return { offset: 0n, length: slice.length, data: header.slice(0, slice.length) };
          }
          if (slice.offset >= highIfdOffset && slice.offset < highIfdOffset + 4096n) {
            const rel = Number(slice.offset - highIfdOffset);
            return {
              offset: slice.offset,
              length: slice.length,
              data: ifdBuf.slice(rel, rel + slice.length),
            };
          }
          if (slice.offset >= highDataOffset && slice.offset < highDataOffset + 32n) {
            const rel = Number(slice.offset - highDataOffset);
            return {
              offset: slice.offset,
              length: slice.length,
              data: pixelBuf.slice(rel, rel + slice.length),
            };
          }
          throw new Error(`Unexpected virtual offset: ${slice.offset}`);
        }
      }

      return new VirtualBigSource();
    };

    const uintTiff = await GeoTIFF.fromSource(buildBigTiffFixtures(1));
    expect(uintTiff.bigTiff).toBe(true);
    expect(uintTiff.firstIFDOffset).toBe(highIfdOffset);
    const uintImg = await uintTiff.getImage();
    const uintRasters = await uintImg.readRasters();
    expect(uintRasters[0]).toBeInstanceOf(BigUint64Array);
    expect(Array.from(uintRasters[0] as BigUint64Array)).toEqual([
      0n,
      9007199254740993n,
      1234567890123456789n,
      0xffffffffffffffffn,
    ]);

    const intTiff = await GeoTIFF.fromSource(buildBigTiffFixtures(2));
    const intImg = await intTiff.getImage();
    const intRasters = await intImg.readRasters();
    expect(intRasters[0]).toBeInstanceOf(BigInt64Array);
    expect(Array.from(intRasters[0] as BigInt64Array)).toEqual([
      -9223372036854775808n,
      -9007199254740993n,
      0n,
      9223372036854775807n,
    ]);
  });
});

describe('writeTests', () => {
  function arrangeTiledDataInterleaved<T extends TypedArray>(
    original: number[],
    width: number,
    height: number,
    tileWidth: number,
    tileHeight: number,
    samplesPerPixel: number,
    Ctor: new (values: number[]) => T,
  ): T {
    const tilesAcross = Math.ceil(width / tileWidth);
    const tilesDown = Math.ceil(height / tileHeight);
    const result: number[] = [];

    for (let tileY = 0; tileY < tilesDown; tileY++) {
      for (let tileX = 0; tileX < tilesAcross; tileX++) {
        for (let y = 0; y < tileHeight; y++) {
          for (let x = 0; x < tileWidth; x++) {
            const pixelY = tileY * tileHeight + y;
            const pixelX = tileX * tileWidth + x;

            if (pixelX < width && pixelY < height) {
              const pixelIndex = (pixelY * width + pixelX) * samplesPerPixel;
              for (let s = 0; s < samplesPerPixel; s++) {
                result.push(original[pixelIndex + s]);
              }
            } else {
              for (let s = 0; s < samplesPerPixel; s++) {
                result.push(0);
              }
            }
          }
        }
      }
    }
    return new Ctor(result);
  }

  function arrangeTiledDataPlanar({
    bands,
    imageWidth,
    imageHeight,
    tileWidth,
    tileHeight,
    padValue = 0,
  }: {
    bands: number[][][];
    imageWidth: number;
    imageHeight: number;
    tileWidth: number;
    tileHeight: number;
    padValue?: number;
  }): Uint8Array {
    const numBands = bands.length;
    const tilesAcross = Math.ceil(imageWidth / tileWidth);
    const tilesDown = Math.ceil(imageHeight / tileHeight);
    const tilesPerBand = tilesAcross * tilesDown;
    const samplesPerTile = tileWidth * tileHeight;
    const out = new Uint8Array(numBands * tilesPerBand * samplesPerTile);
    let offset = 0;

    for (let band = 0; band < numBands; band++) {
      const bandData = bands[band];
      for (let tileY = 0; tileY < tilesDown; tileY++) {
        for (let tileX = 0; tileX < tilesAcross; tileX++) {
          const startX = tileX * tileWidth;
          const startY = tileY * tileHeight;
          for (let y = 0; y < tileHeight; y++) {
            for (let x = 0; x < tileWidth; x++) {
              const srcX = startX + x;
              const srcY = startY + y;
              out[offset++] =
                srcX < imageWidth && srcY < imageHeight ? bandData[srcY][srcX] : padValue;
            }
          }
        }
      }
    }
    return out;
  }

  it('should write pixel values and metadata with sensible defaults', async () => {
    const originalValues = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const metadata: GeotiffWriterMetadata = { height: 3, width: 3 };
    const newGeoTiffAsBinaryData = writeArrayBuffer(originalValues, metadata);
    const newGeoTiff = await fromArrayBuffer(newGeoTiffAsBinaryData);
    const image = await newGeoTiff.getImage();
    const rasters = await image.readRasters();
    const newValues = toArrayRecursively(rasters[0]) as number[];
    expect(JSON.stringify(newValues.slice(0, -1))).toBe(
      JSON.stringify(originalValues.slice(0, -1)),
    );

    const geoKeys = image.getGeoKeys();
    expect(geoKeys).toMatchObject({
      GTModelTypeGeoKey: 2,
      GeographicTypeGeoKey: 4326,
      GeogCitationGeoKey: 'WGS 84',
    });

    const { fileDirectory } = image;
    expect(normalize(fileDirectory.getValue('BitsPerSample'))).toBe(normalize([8]));
    expect(fileDirectory.getValue('Compression')).toBe(1);
    expect(fileDirectory.getValue('GeoAsciiParams')).toBe('WGS 84');
    expect(fileDirectory.getValue('ImageLength')).toBe(3);
    expect(fileDirectory.getValue('ImageWidth')).toBe(3);
    expect(normalize(fileDirectory.getValue('ModelPixelScale'))).toBe(normalize([120, 60, 0]));
    expect(normalize(fileDirectory.getValue('ModelTiepoint'))).toBe(
      normalize([0, 0, 0, -180, 90, 0]),
    );
    expect(fileDirectory.getValue('PhotometricInterpretation')).toBe(1);
    expect(fileDirectory.getValue('PlanarConfiguration')).toBe(1);
    const stripOffsets = toArray(fileDirectory.getValue('StripOffsets') as ArrayLike<number>);
    expect(stripOffsets).toHaveLength(1);
    expect(stripOffsets[0]).toBeGreaterThan(8);
    expect(stripOffsets[0] % 2).toBe(0);
    expect(normalize(fileDirectory.getValue('SampleFormat'))).toBe(normalize([1]));
    expect(fileDirectory.getValue('SamplesPerPixel')).toBe(1);
    expect(normalize(fileDirectory.getValue('RowsPerStrip'))).toBe(normalize(3));
    expect(normalize(fileDirectory.getValue('StripByteCounts'))).toBe(normalize([9 * 8]));
  });

  it('should write rgb data with sensible defaults', async () => {
    const originalRed = [
      [255, 255, 255],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const originalGreen = [
      [0, 0, 0],
      [255, 255, 255],
      [0, 0, 0],
    ];
    const originalBlue = [
      [0, 0, 0],
      [0, 0, 0],
      [255, 255, 255],
    ];
    const interleaved = originalRed.flatMap((row, rowIdx) =>
      row.flatMap((value, colIdx) => [
        value,
        originalGreen[rowIdx][colIdx],
        originalBlue[rowIdx][colIdx],
      ]),
    );
    const originalValues = new Uint8Array(interleaved);
    const metadata: GeotiffWriterMetadata = { height: 3, width: 3 };

    const newGeoTiffAsBinaryData = writeArrayBuffer(originalValues, metadata);
    const newGeoTiff = await fromArrayBuffer(newGeoTiffAsBinaryData);
    const image = await newGeoTiff.getImage();
    const newValues = await image.readRasters();
    expect(normalize(chunk(newValues[0], 3))).toBe(normalize(originalRed));
    expect(normalize(chunk(newValues[1], 3))).toBe(normalize(originalGreen));
    expect(normalize(chunk(newValues[2], 3))).toBe(normalize(originalBlue));

    const { fileDirectory } = image;
    const stripOffsets = toArray(fileDirectory.getValue('StripOffsets') as ArrayLike<number>);
    expect(stripOffsets).toHaveLength(1);
    expect(stripOffsets[0] + 27).toBe(newGeoTiffAsBinaryData.byteLength);
    expect(toArray(fileDirectory.getValue('StripByteCounts') as ArrayLike<number>).toString()).toBe(
      '27',
    );
  });

  it('should write flattened pixel values', async () => {
    const originalValues = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const metadata = getMockMetaData(3, 3);
    const newGeoTiff = await fromArrayBuffer(writeArrayBuffer(originalValues, metadata));
    const image = await newGeoTiff.getImage();
    const rasters = await image.readRasters();
    const newValues = toArrayRecursively(rasters[0]) as number[];
    expect(JSON.stringify(newValues.slice(0, -1))).toBe(
      JSON.stringify(originalValues.slice(0, -1)),
    );
  });

  it('should write pixel values in two dimensions', async () => {
    const originalValues = [
      [
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, 9],
      ],
    ];
    const metadata = getMockMetaData(3, 3);
    const newGeoTiff = await fromArrayBuffer(writeArrayBuffer(originalValues, metadata));
    const image = await newGeoTiff.getImage();
    const newValues = await image.readRasters();
    const newValuesReshaped = toArray(newValues).map((band) => chunk(band, 3));
    expect(JSON.stringify(newValuesReshaped.slice(0, -1))).toBe(
      JSON.stringify(originalValues.slice(0, -1)),
    );
  });

  it('should write metadata correctly', async () => {
    const height = 12;
    const width = 12;
    const originalValues = range(height * width);
    const metadata = getMockMetaData(height, width);
    const newGeoTiff = await fromArrayBuffer(writeArrayBuffer(originalValues, metadata));
    const image = await newGeoTiff.getImage();
    const rasters = await image.readRasters();
    const newValues = toArrayRecursively(rasters[0]) as number[];
    expect(JSON.stringify(newValues.slice(0, -1))).toBe(
      JSON.stringify(originalValues.slice(0, -1)),
    );
    expect(image.fileDirectory.getValue('GDAL_NODATA')).toBe('0');
  });

  it('should write and read back GeoAsciiParams/GeoDoubleParams keys', async () => {
    const width = 2;
    const height = 2;
    const data = new Float32Array(width * height).fill(1);
    const metadata: GeotiffWriterMetadata = {
      width,
      height,
      GeographicTypeGeoKey: 4326,
      GTModelTypeGeoKey: 2,
      GeogSemiMajorAxisGeoKey: 6378137.0,
      GeogInvFlatteningGeoKey: 298.257223563,
      GeogCitationGeoKey: 'WGS 84',
      PCSCitationGeoKey: 'test-ascii',
    };

    const tiff = await fromArrayBuffer(writeArrayBuffer(data, metadata));
    const image = await tiff.getImage();
    const geoKeys = image.getGeoKeys();
    expect(geoKeys?.GeogSemiMajorAxisGeoKey).toBe(6378137.0);
    expect(geoKeys?.GeogInvFlatteningGeoKey).toBe(298.257223563);
    expect(geoKeys?.GeogCitationGeoKey).toBe('WGS 84');
    expect(geoKeys?.PCSCitationGeoKey).toBe('test-ascii');
  });

  it('should write multi-strip rgb data', async () => {
    const originalRed = [
      [255, 255, 255],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const originalGreen = [
      [0, 0, 0],
      [255, 255, 255],
      [0, 0, 0],
    ];
    const originalBlue = [
      [0, 0, 0],
      [0, 0, 0],
      [255, 255, 255],
    ];
    const interleaved = originalRed.flatMap((row, rowIdx) =>
      row.flatMap((value, colIdx) => [
        value,
        originalGreen[rowIdx][colIdx],
        originalBlue[rowIdx][colIdx],
      ]),
    );
    const metadata: GeotiffWriterMetadata = {
      height: 3,
      width: 3,
      RowsPerStrip: 1,
      StripByteCounts: [9, 9, 9],
    };

    const newGeoTiff = await fromArrayBuffer(
      writeArrayBuffer(new Uint8Array(interleaved), metadata),
    );
    const image = await newGeoTiff.getImage();
    const newValues = await image.readRasters();
    expect(normalize(chunk(newValues[0], 3))).toBe(normalize(originalRed));
    expect(normalize(chunk(newValues[1], 3))).toBe(normalize(originalGreen));
    expect(normalize(chunk(newValues[2], 3))).toBe(normalize(originalBlue));
    const stripOffsets = toArray(image.fileDirectory.getValue('StripOffsets') as ArrayLike<number>);
    expect(stripOffsets).toHaveLength(3);
    expect(stripOffsets.map((o) => o - stripOffsets[0])).toEqual([0, 9, 18]);
  });

  it('should write tiled INTERLEAVED rgb data', async () => {
    const originalRed = [
      [255, 255, 255],
      [1, 1, 1],
      [1, 1, 1],
    ];
    const originalGreen = [
      [1, 1, 1],
      [255, 255, 255],
      [1, 1, 1],
    ];
    const originalBlue = [
      [1, 1, 1],
      [1, 1, 1],
      [255, 255, 255],
    ];
    const interleaved = originalRed.flatMap((row, rowIdx) =>
      row.flatMap((value, colIdx) => [
        value,
        originalGreen[rowIdx][colIdx],
        originalBlue[rowIdx][colIdx],
      ]),
    );
    const tiled = arrangeTiledDataInterleaved(interleaved, 3, 3, 2, 2, 3, Uint8Array);
    const metadata: GeotiffWriterMetadata = {
      height: 3,
      width: 3,
      TileByteCounts: [12, 12, 12, 12],
      TileWidth: 2,
      TileLength: 2,
      SamplesPerPixel: 3,
    };

    const newGeoTiff = await fromArrayBuffer(writeArrayBuffer(tiled, metadata));
    const image = await newGeoTiff.getImage();
    const newValues = await image.readRasters();
    expect(normalize(chunk(newValues[0], 3))).toBe(normalize(originalRed));
    expect(normalize(chunk(newValues[1], 3))).toBe(normalize(originalGreen));
    expect(normalize(chunk(newValues[2], 3))).toBe(normalize(originalBlue));
    const tileOffsets = toArray(image.fileDirectory.getValue('TileOffsets') as ArrayLike<number>);
    expect(tileOffsets).toHaveLength(4);
    expect(tileOffsets.map((o) => o - tileOffsets[0])).toEqual([0, 12, 24, 36]);
    expect(image.fileDirectory.getValue('RowsPerStrip')).toBeUndefined();
  });

  it('should write tiled data with double data type', async () => {
    const originalRed = [
      [255.5, 255.5, 255.5],
      [1.5, 1.5, 1.5],
      [1.5, 1, 1],
    ];
    const originalGreen = [
      [2.5, 2.5, 2.5],
      [255.5, 255.5, 255.5],
      [2.5, 2.5, 2.5],
    ];
    const originalBlue = [
      [3.5, 3.5, 3.5],
      [3.5, 3.5, 3.5],
      [255.5, 255.5, 255.5],
    ];
    const interleaved = originalRed.flatMap((row, rowIdx) =>
      row.flatMap((value, colIdx) => [
        value,
        originalGreen[rowIdx][colIdx],
        originalBlue[rowIdx][colIdx],
      ]),
    );
    const tiled = arrangeTiledDataInterleaved(interleaved, 3, 3, 2, 2, 3, Float64Array);
    const metadata: GeotiffWriterMetadata = {
      height: 3,
      width: 3,
      TileByteCounts: [96, 96, 96, 96],
      TileWidth: 2,
      TileLength: 2,
      SamplesPerPixel: 3,
    };

    const newGeoTiff = await fromArrayBuffer(writeArrayBuffer(tiled, metadata));
    const image = await newGeoTiff.getImage();
    const newValues = await image.readRasters();
    expect(normalize(chunk(newValues[0], 3))).toBe(normalize(originalRed));
    expect(normalize(chunk(newValues[1], 3))).toBe(normalize(originalGreen));
    expect(normalize(chunk(newValues[2], 3))).toBe(normalize(originalBlue));
    const tileOffsets = toArray(image.fileDirectory.getValue('TileOffsets') as ArrayLike<number>);
    expect(tileOffsets).toHaveLength(4);
    expect(tileOffsets.map((o) => o - tileOffsets[0])).toEqual([0, 96, 192, 288]);
  });

  it('should write tiled PLANAR rgb data', async () => {
    const originalRed = [
      [255, 255, 255],
      [1, 1, 1],
      [1, 1, 1],
    ];
    const originalGreen = [
      [2, 2, 2],
      [255, 255, 255],
      [2, 2, 2],
    ];
    const originalBlue = [
      [3, 3, 3],
      [3, 3, 3],
      [255, 255, 255],
    ];
    const tiled = arrangeTiledDataPlanar({
      bands: [originalRed, originalGreen, originalBlue],
      tileHeight: 2,
      tileWidth: 2,
      imageHeight: 3,
      imageWidth: 3,
    });
    const metadata: GeotiffWriterMetadata = {
      height: 3,
      width: 3,
      TileByteCounts: [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
      TileWidth: 2,
      TileLength: 2,
      SamplesPerPixel: 3,
      PlanarConfiguration: 2,
    };

    const newGeoTiff = await fromArrayBuffer(writeArrayBuffer(tiled, metadata));
    const image = await newGeoTiff.getImage();
    const newValues = await image.readRasters();
    expect(normalize(chunk(newValues[0], 3))).toBe(normalize(originalRed));
    expect(normalize(chunk(newValues[1], 3))).toBe(normalize(originalGreen));
    expect(normalize(chunk(newValues[2], 3))).toBe(normalize(originalBlue));
    const tileOffsets = toArray(image.fileDirectory.getValue('TileOffsets') as ArrayLike<number>);
    expect(tileOffsets).toHaveLength(12);
    expect(tileOffsets.map((o) => o - tileOffsets[0])).toEqual([
      0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44,
    ]);
  });

  it('should write IFDs larger than 1000 bytes (dynamic IFD sizing)', async () => {
    const longMetadataXml = `<GDALMetadata><Item name="LONG">${'x'.repeat(1500)}</Item></GDALMetadata>`;
    const pixels = new Uint16Array([10, 20, 30, 40]);
    const buf = writeArrayBuffer(pixels, {
      height: 2,
      width: 2,
      GDAL_METADATA: longMetadataXml,
    });
    const tiff = await fromArrayBuffer(buf);
    const image = await tiff.getImage();
    const [stripOffset] = toArray(
      (await image.fileDirectory.loadValue('StripOffsets')) as ArrayLike<number>,
    );
    expect(stripOffset).toBeGreaterThan(1500);
    expect(stripOffset + pixels.byteLength).toBe(buf.byteLength);
    expect(await image.fileDirectory.loadValue('GDAL_METADATA')).toBe(longMetadataXml);
    const [band] = await image.readRasters();
    expect(Array.from(band as Uint16Array)).toEqual([10, 20, 30, 40]);
  });

  it('should preserve caller-supplied ModelTiepoint and not mutate caller metadata', async () => {
    const customTiepoint = [0, 0, 0, 10, 50, 0];
    const metadata: GeotiffWriterMetadata = {
      height: 2,
      width: 2,
      ModelTiepoint: customTiepoint,
      ModelPixelScale: [0.5, 0.5, 0],
    };
    const snapshot = structuredClone(metadata);

    const buf = writeArrayBuffer(new Uint8Array([1, 2, 3, 4]), metadata);
    expect(metadata).toEqual(snapshot);

    const tiff = await fromArrayBuffer(buf);
    const image = await tiff.getImage();
    expect(Array.from(image.fileDirectory.getValue('ModelTiepoint') as Float64Array)).toEqual(
      customTiepoint,
    );
  });

  it('should write ASCII string arrays with NUL terminators', async () => {
    const buf = writeArrayBuffer(new Uint8Array([1, 2, 3, 4]), {
      height: 2,
      width: 2,
      GeoAsciiParams: ['WGS 84', 'Custom'],
    });
    const tiff = await fromArrayBuffer(buf);
    const image = await tiff.getImage();
    expect(image.fileDirectory.getValue('GeoAsciiParams')).toBe('WGS 84\u0000Custom');
  });
});

describe('BlockedSource Test', () => {
  function makeDummySource(data: ArrayBuffer): BaseSource {
    return new (class extends BaseSource {
      override async fetchSlice(): Promise<SliceWithData> {
        return { data, offset: 0n, length: data.byteLength };
      }
    })();
  }

  it('Groups only contiguous blocks as one group', () => {
    const blockedSource = new BlockedSource(new BaseSource(), { blockSize: 2 });
    const groups = blockedSource.groupBlocks(new Set([2n, 0n, 1n, 3n]));
    expect(groups).toHaveLength(1);
    const [group] = groups;
    expect(group.blockIds).toEqual([0n, 1n, 2n, 3n]);
    expect(group.offset).toBe(0n);
    expect(group.length).toBe(8);
  });

  it('Groups two non-contiguous blocks as two groups', () => {
    const blockedSource = new BlockedSource(new BaseSource(), { blockSize: 2 });
    const groups = blockedSource.groupBlocks(new Set([0n, 1n, 7n, 2n, 8n, 3n]));
    expect(groups).toHaveLength(2);
    const [group1, group2] = groups;
    expect(group1.blockIds).toEqual([0n, 1n, 2n, 3n]);
    expect(group1.offset).toBe(0n);
    expect(group1.length).toBe(8);
    expect(group2.blockIds).toEqual([7n, 8n]);
    expect(group2.offset).toBe(14n);
    expect(group2.length).toBe(4);
  });

  it('Fetches all data in a single block', async () => {
    const blockedSource = new BlockedSource(makeDummySource(new Uint8Array(2).buffer), {
      blockSize: 2,
    });
    const data = await blockedSource.fetch([{ offset: 0n, length: 2 }]);
    expect(data[0].byteLength).toBe(2);
  });

  it('Fetches complete first block', async () => {
    const blockedSource = new BlockedSource(makeDummySource(new Uint8Array([1, 2, 3, 4]).buffer), {
      blockSize: 2,
    });
    const result = await blockedSource.fetch([{ offset: 0n, length: 2 }]);
    expect(Array.from(new Uint8Array(result[0]))).toEqual([1, 2]);
  });

  it('Fetches complete last block', async () => {
    const blockedSource = new BlockedSource(makeDummySource(new Uint8Array([1, 2, 3, 4]).buffer), {
      blockSize: 2,
    });
    const result = await blockedSource.fetch([{ offset: 2n, length: 2 }]);
    expect(Array.from(new Uint8Array(result[0]))).toEqual([3, 4]);
  });

  it('Fetches partial data from the beginning', async () => {
    const blockedSource = new BlockedSource(makeDummySource(new Uint8Array([1, 2, 3, 4]).buffer), {
      blockSize: 2,
    });
    const result = await blockedSource.fetch([{ offset: 0n, length: 1 }]);
    expect(Array.from(new Uint8Array(result[0]))).toEqual([1]);
  });

  it('Fetches partial data from the end', async () => {
    const blockedSource = new BlockedSource(makeDummySource(new Uint8Array([1, 2, 3, 4]).buffer), {
      blockSize: 2,
    });
    const result = await blockedSource.fetch([{ offset: 3n, length: 1 }]);
    expect(Array.from(new Uint8Array(result[0]))).toEqual([4]);
  });

  it('Fetches data from between the blocks', async () => {
    const blockedSource = new BlockedSource(makeDummySource(new Uint8Array([1, 2, 3, 4]).buffer), {
      blockSize: 2,
    });
    const result = await blockedSource.fetch([{ offset: 1n, length: 2 }]);
    expect(Array.from(new Uint8Array(result[0]))).toEqual([2, 3]);
  });

  it('Fetches multiple slices from between blocks', async () => {
    const blockedSource = new BlockedSource(
      makeDummySource(new Uint8Array([1, 2, 3, 4, 5, 6]).buffer),
      { blockSize: 2 },
    );
    const result = await blockedSource.fetch([
      { offset: 1n, length: 2 },
      { offset: 3n, length: 2 },
    ]);
    expect(Array.from(new Uint8Array(result[0]))).toEqual([2, 3]);
    expect(Array.from(new Uint8Array(result[1]))).toEqual([4, 5]);
  });

  it('Keeps the reason a block request failed', async () => {
    const reason = new Error('Server responded with full file');
    const failingSource = new (class extends BaseSource {
      override async fetchSlice(): Promise<SliceWithData> {
        throw reason;
      }
    })();
    const blockedSource = new BlockedSource(failingSource, { blockSize: 2 });
    let error: unknown;
    try {
      await blockedSource.fetch([{ offset: 0n, length: 4 }]);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(AggregateError);
    const aggError = error as AggregateError;
    expect(aggError.errors).toEqual([reason]);
    expect(aggError.message).toBe('Request failed: Server responded with full file');
  });

  it('Names the HTTP status when a remote request fails', async () => {
    const source = makeFetchSource(`${staticServer.baseUrl}/data/does-not-exist.tiff`, {
      blockSize: 1024,
    });
    let error: unknown;
    try {
      await source.fetch([{ offset: 0n, length: 1024 }]);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).message).toBe('Request failed: Error fetching data: HTTP 404');
  });

  it('coalesces overlapping concurrent fetches into one range request', async () => {
    let fetchCalls = 0;
    const rawData = new Uint8Array([10, 11, 12, 13, 14, 15]);
    const countingSource = new (class extends BaseSource {
      override async fetchSlice(slice: { offset: bigint; length: number }): Promise<SliceWithData> {
        fetchCalls++;
        const start = Number(slice.offset);
        const end = Math.min(start + slice.length, rawData.byteLength);
        return {
          data: rawData.slice(start, end).buffer,
          offset: slice.offset,
          length: end - start,
        };
      }
    })();

    const blockedSource = new BlockedSource(countingSource, { blockSize: 2 });
    const [r1, r2] = await Promise.all([
      blockedSource.fetch([{ offset: 0n, length: 4 }]),
      blockedSource.fetch([{ offset: 2n, length: 4 }]),
    ]);

    expect(fetchCalls).toBe(1);
    expect(Array.from(new Uint8Array(r1[0]))).toEqual([10, 11, 12, 13]);
    expect(Array.from(new Uint8Array(r2[0]))).toEqual([12, 13, 14, 15]);
  });

  it('ref-counts shared block aborts so one cancelled caller does not fail another', async () => {
    let fetchCalls = 0;
    let underlyingAborted = false;
    const rawData = new Uint8Array([1, 2, 3, 4]);
    let resolveFetch!: () => void;

    const slowSource = new (class extends BaseSource {
      override async fetchSlice(
        slice: { offset: bigint; length: number },
        signal?: AbortSignal,
      ): Promise<SliceWithData> {
        fetchCalls++;
        return new Promise<SliceWithData>((resolve, reject) => {
          signal?.addEventListener('abort', () => {
            underlyingAborted = true;
            reject(new AbortError('Underlying fetch aborted'));
          });
          resolveFetch = () => {
            const start = Number(slice.offset);
            const end = Math.min(start + slice.length, rawData.byteLength);
            resolve({
              data: rawData.slice(start, end).buffer,
              offset: slice.offset,
              length: end - start,
            });
          };
        });
      }
    })();

    const blockedSource = new BlockedSource(slowSource, { blockSize: 2 });
    const c1 = new AbortController();
    const p1 = blockedSource.fetch([{ offset: 0n, length: 4 }], c1.signal);
    const p2 = blockedSource.fetch([{ offset: 0n, length: 4 }]);

    // Wait for both callers to join the in-flight group
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchCalls).toBe(1);

    c1.abort();
    await expect(p1).rejects.toThrow(/aborted/i);
    expect(underlyingAborted).toBe(false);

    resolveFetch();
    const result2 = await p2;
    expect(Array.from(new Uint8Array(result2[0]))).toEqual([1, 2, 3, 4]);
    expect(fetchCalls).toBe(1);
  });

  it('aborts the underlying fetch once all waiters cancel', async () => {
    let underlyingAborted = false;
    const slowSource = new (class extends BaseSource {
      override async fetchSlice(
        _slice: { offset: bigint; length: number },
        signal?: AbortSignal,
      ): Promise<SliceWithData> {
        return new Promise<SliceWithData>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            underlyingAborted = true;
            reject(new AbortError('Underlying fetch aborted'));
          });
        });
      }
    })();

    const blockedSource = new BlockedSource(slowSource, { blockSize: 2 });
    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = blockedSource.fetch([{ offset: 0n, length: 2 }], c1.signal);
    const p2 = blockedSource.fetch([{ offset: 0n, length: 2 }], c2.signal);

    await new Promise((r) => setTimeout(r, 20));
    c1.abort();
    await expect(p1).rejects.toThrow(/aborted/i);
    expect(underlyingAborted).toBe(false);

    c2.abort();
    await expect(p2).rejects.toThrow(/aborted/i);
    expect(underlyingAborted).toBe(true);
  });
});

describe('Caching, MultiGeoTIFF parsing, AbortSignal on IFD, and Mask overview filtering', () => {
  it('caches GeoTIFFImage instances and decoded tiles when cache: true is passed', async () => {
    const fileBuf = await readFile('test/data/deflate_predictor_tiled.tiff');
    const rawArrayBuf = fileBuf.buffer.slice(
      fileBuf.byteOffset,
      fileBuf.byteOffset + fileBuf.byteLength,
    );
    let fetchCount = 0;
    const countingSource = new (class extends BaseSource {
      override async fetch(
        slices: readonly { offset: bigint; length: number }[],
      ): Promise<ArrayBuffer[]> {
        fetchCount++;
        return slices.map((s) => {
          const start = Number(s.offset);
          return rawArrayBuf.slice(start, start + s.length);
        });
      }
    })();

    const tiff = await GeoTIFF.fromSource(countingSource, { cache: true });
    const img1 = await tiff.getImage(0);
    const img2 = await tiff.getImage(0);
    expect(img1).toBe(img2);

    const r1 = await img1.readRasters({ window: [0, 0, 16, 16] });
    const fetchesAfterFirstRead = fetchCount;
    const r2 = await (await tiff.getImage(0)).readRasters({ window: [0, 0, 16, 16] });
    expect(fetchCount).toBe(fetchesAfterFirstRead);
    expect(r2).toEqual(r1);
  });

  it('forwards cache: true through fromUrl and fromUrls', async () => {
    const tiff = await fromUrl(`${staticServer.baseUrl}/data/cog.tiff`, { cache: true });
    expect(tiff.cache).toBe(true);
    expect(await tiff.getImage(0)).toBe(await tiff.getImage(0));

    const multi = await fromUrls(
      `${staticServer.baseUrl}/data/overviews_external.tiff`,
      [`${staticServer.baseUrl}/data/overviews_external.tiff.ovr`],
      { cache: true },
    );
    expect(multi.mainFile.cache).toBe(true);
    expect(multi.overviewFiles[0].cache).toBe(true);
    expect(await multi.getImage(0)).toBe(await multi.getImage(0));
    expect(await multi.getImage(1)).toBe(await multi.getImage(1));
  });

  it('does not re-parse IFDs on repeated MultiGeoTIFF.getImage() calls', async () => {
    const mainBuf = await readFile('test/data/overviews_external.tiff');
    const ovrBuf = await readFile('test/data/overviews_external.tiff.ovr');
    const main = await fromArrayBuffer(
      mainBuf.buffer.slice(mainBuf.byteOffset, mainBuf.byteOffset + mainBuf.byteLength),
    );
    const ovr = await fromArrayBuffer(
      ovrBuf.buffer.slice(ovrBuf.byteOffset, ovrBuf.byteOffset + ovrBuf.byteLength),
    );

    let parseCalls = 0;
    const origMainParse = main.parser.parseFileDirectoryAt.bind(main.parser);
    main.parser.parseFileDirectoryAt = (...args) => {
      parseCalls++;
      return origMainParse(...args);
    };
    const origOvrParse = ovr.parser.parseFileDirectoryAt.bind(ovr.parser);
    ovr.parser.parseFileDirectoryAt = (...args) => {
      parseCalls++;
      return origOvrParse(...args);
    };

    const multi = new MultiGeoTIFF(main, [ovr]);
    await multi.getImage(0);
    const callsAfterFirst = parseCalls;
    await multi.getImage(1);
    await multi.getImage(2);
    await multi.getImage(0);
    expect(parseCalls).toBe(callsAfterFirst);
  });

  it('propagates AbortSignal to getImage/requestIFD and allows subsequent retries', async () => {
    const fileBuf = await readFile('test/data/stripped.tiff');
    const rawArrayBuf = fileBuf.buffer.slice(
      fileBuf.byteOffset,
      fileBuf.byteOffset + fileBuf.byteLength,
    );
    const abortAwareSource = new (class extends BaseSource {
      override async fetch(
        slices: readonly { offset: bigint; length: number }[],
        signal?: AbortSignal,
      ): Promise<ArrayBuffer[]> {
        if (signal?.aborted) {
          throw new AbortError('Request aborted');
        }
        return slices.map((s) => {
          const start = Number(s.offset);
          return rawArrayBuf.slice(start, start + s.length);
        });
      }
    })();

    const tiff = await GeoTIFF.fromSource(abortAwareSource);
    const controller = new AbortController();
    controller.abort();

    await expect(tiff.getImage(0, controller.signal)).rejects.toThrow(/aborted/i);
    // Subsequent non-aborted request should succeed cleanly
    const image = await tiff.getImage(0);
    expect(image.getWidth()).toBe(539);
  });

  it('excludes transparency masks (NewSubfileType & 4) from overview selection in readRasters', async () => {
    const baseBuf = writeArrayBuffer(new Uint8Array([10, 20, 30, 40]), {
      width: 2,
      height: 2,
    });
    const maskBuf = writeArrayBuffer(new Uint8Array([255]), {
      width: 1,
      height: 1,
    });
    const baseTiff = await fromArrayBuffer(baseBuf);
    const maskTiff = await fromArrayBuffer(maskBuf);
    // Tag mask image as reduced-resolution transparency mask (NewSubfileType = 5 = 1 | 4)
    const maskIfd = await maskTiff.requestIFD(0);
    maskIfd.actualizedFields.set(254, 5);

    const multi = new MultiGeoTIFF(baseTiff, [maskTiff]);
    const rasters = await multi.readRasters({ width: 1, height: 1 });
    // Should resample from the full-res base image (values 10..40), not pick the 255 mask
    expect((rasters[0] as Uint8Array)[0]).not.toBe(255);
  });
});
