import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { AbortError } from '../src/binary/utils.js';
import WebImageDecoder from '../src/compression/webimage.js';
import {
  fromArrayBuffer,
  fromBlob,
  fromFile,
  fromUrl,
  fromUrls,
  type GeoTIFF,
  makeFileSource,
  Pool,
  setWorkerFactory,
  writeArrayBuffer,
} from '../src/geotiffany.js';
import {
  buildWebPTiff,
  WEBP_2X2_LOSSLESS,
  WEBP_2X2_RGB_EXPECTED,
  WEBP_2X2_RGBA_EXPECTED,
} from './helpers/webp-fixture.js';

const baseUrl = inject('rangeServerUrl');

function dataUrl(filename: string, query = ''): string {
  return `${baseUrl}/data/${filename}${query}`;
}

async function fetchFixtureBuffer(filename: string): Promise<ArrayBuffer> {
  const response = await fetch(dataUrl(filename));
  if (!response.ok) {
    throw new Error(`Failed to fetch fixture ${filename}: ${response.status}`);
  }
  return response.arrayBuffer();
}

async function fetchFixtureBlob(filename: string): Promise<Blob> {
  const response = await fetch(dataUrl(filename));
  if (!response.ok) {
    throw new Error(`Failed to fetch fixture ${filename}: ${response.status}`);
  }
  return response.blob();
}

async function expectSameSampleWindow(
  a: GeoTIFF,
  b: GeoTIFF,
  window: [number, number, number, number] = [200, 200, 210, 210],
): Promise<void> {
  const [imgA, imgB] = await Promise.all([a.getImage(), b.getImage()]);
  const [rastersA, rastersB] = await Promise.all([
    imgA.readRasters({ window }),
    imgB.readRasters({ window }),
  ]);
  expect(rastersA).toHaveLength(rastersB.length);
  for (let i = 0; i < rastersA.length; i++) {
    expect(rastersA[i]).toEqual(rastersB[i]);
  }
}

describe('Browser environment & ES2025 APIs', () => {
  it('exposes required native browser primitives', () => {
    expect(typeof Worker).toBe('function');
    expect(typeof DecompressionStream).toBe('function');
    expect(typeof Float16Array).toBe('function');
    expect(typeof createImageBitmap).toBe('function');
    expect(typeof OffscreenCanvas).toBe('function');
    expect(typeof Blob).toBe('function');
  });

  it('rejects Node-only fromFile / makeFileSource cleanly in the browser', async () => {
    expect(() => makeFileSource('/tmp/test.tif')).toThrow(/only supported in Node\.js/i);
    await expect(fromFile('/tmp/test.tif')).rejects.toThrow(/only supported in Node\.js/i);
  });
});

describe('HTTP Range & CORS (fromUrl / fromUrls)', () => {
  it('reads a Cloud Optimized GeoTIFF over HTTP Range requests with CORS', async () => {
    const tiff = await fromUrl(dataUrl('cog.tiff'));
    const ghost = await tiff.getGhostValues();
    expect(ghost?.LAYOUT).toBe('IFDS_BEFORE_DATA');

    const image = await tiff.getImage();
    expect(image.getWidth()).toBe(539);
    expect(image.getHeight()).toBe(448);
    expect(image.getSamplesPerPixel()).toBe(15);
    expect(image.getGeoKeys()?.GeographicTypeGeoKey).toBe(4326);

    const rasters = await image.readRasters({ window: [200, 200, 210, 210], samples: [5] });
    expect(rasters).toHaveLength(1);
    expect(rasters[0]).toBeInstanceOf(Uint16Array);
    expect((rasters[0] as Uint16Array).some((v) => v !== 0)).toBe(true);
  });

  it('loads external overviews via fromUrls over HTTP Range requests', async () => {
    const tiff = await fromUrls(dataUrl('overviews_external.tiff'), [
      dataUrl('overviews_external.tiff.ovr'),
    ]);
    expect(await tiff.getImageCount()).toBe(5);

    const image0 = await tiff.getImage(0);
    expect(image0.getWidth()).toBe(539);
    expect(image0.getHeight()).toBe(448);

    const overview = await tiff.readRasters({ width: 100, height: 100 });
    expect(overview.width).toBe(100);
    expect(overview.height).toBe(100);
    expect(overview).toHaveLength(15);
  });

  it('enforces allowFullFile when server ignores Range header and returns 200', async () => {
    await expect(fromUrl(dataUrl('stripped.tiff', '?fullFile=1'))).rejects.toThrow(
      /Request failed|full file/i,
    );

    const tiff = await fromUrl(dataUrl('stripped.tiff', '?fullFile=1'), { allowFullFile: true });
    const image = await tiff.getImage();
    expect(image.getWidth()).toBe(539);
    expect(image.getHeight()).toBe(448);
  });

  it('cancels in-flight browser fetch requests with AbortSignal', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    await expect(
      fromUrl(dataUrl('stripped.tiff', '?delay=500'), {}, controller.signal),
    ).rejects.toThrow();
  });

  it('aborts readRasters and readRGB with AbortError', async () => {
    const tiff = await fromUrl(dataUrl('rgb.tiff'));
    const image = await tiff.getImage();
    const controller = new AbortController();
    controller.abort();

    await expect(image.readRasters({ signal: controller.signal })).rejects.toThrow(AbortError);
    await expect(image.readRGB({ signal: controller.signal })).rejects.toThrow(AbortError);
  });
});

describe('Blob, File, and ArrayBuffer sources', () => {
  it('reads identical pixels from Blob, File, and ArrayBuffer', async () => {
    const buf = await fetchFixtureBuffer('stripped.tiff');
    const blob = new Blob([buf], { type: 'image/tiff' });
    const file = new File([buf], 'stripped.tiff', { type: 'image/tiff' });

    const [fromBuf, fromB, fromF] = await Promise.all([
      fromArrayBuffer(buf),
      fromBlob(blob),
      fromBlob(file),
    ]);

    await expectSameSampleWindow(fromBuf, fromB);
    await expectSameSampleWindow(fromBuf, fromF);
  });

  it('supports AbortSignal on fromBlob', async () => {
    const blob = await fetchFixtureBlob('stripped.tiff');
    const controller = new AbortController();
    controller.abort();
    await expect(fromBlob(blob, controller.signal)).rejects.toThrow(AbortError);
  });
});

describe('Browser compression decoders (DecompressionStream, LZW, PackBits, JPEG, Zstd, LERC)', () => {
  let referenceStripped: GeoTIFF;
  let referenceFloat32: GeoTIFF;

  beforeAll(async () => {
    referenceStripped = await fromArrayBuffer(await fetchFixtureBuffer('stripped.tiff'));
    referenceFloat32 = await fromArrayBuffer(await fetchFixtureBuffer('float32.tiff'));
  });

  it.each([
    'tiled.tiff',
    'interleave.tiff',
    'tiledplanar.tiff',
    'deflate.tiff',
    'deflate_predictor.tiff',
    'deflate_predictor_tiled.tiff',
    'deflate_predictor_big_strips.tiff',
    'lzw.tiff',
    'lzw_predictor.tiff',
    'tiledplanarlzw.tiff',
    'packbits.tiff',
    'zstd.tiff',
  ])('decodes %s identically to stripped.tiff', async (fixture) => {
    const tiff = await fromArrayBuffer(await fetchFixtureBuffer(fixture));
    await expectSameSampleWindow(tiff, referenceStripped);
  });

  it('decodes LERC uint16 fixtures (plain, interleave, deflate, zstd) via browser WASM', async () => {
    const refImage = await referenceStripped.getImage();
    const refRasters = await refImage.readRasters({ window: [200, 200, 210, 210] });

    const baseLerc = await fromArrayBuffer(await fetchFixtureBuffer('lerc.tiff'));
    const baseImage = await baseLerc.getImage();
    expect(baseImage.getWidth()).toBe(539);
    expect(baseImage.getHeight()).toBe(448);
    expect(baseImage.getSamplesPerPixel()).toBe(15);
    const baseRasters = await baseImage.readRasters({ window: [200, 200, 210, 210] });
    expect(baseRasters[0]).toBeInstanceOf(Uint16Array);
    expect((baseRasters[5] as Uint16Array).some((v) => v !== 0)).toBe(true);

    // Pixel-interleaved LERC variants share identical quantized pixels
    for (const fixture of ['lerc_deflate.tiff', 'lerc_zstd.tiff']) {
      const tiff = await fromArrayBuffer(await fetchFixtureBuffer(fixture));
      await expectSameSampleWindow(tiff, baseLerc);
    }

    // Band-interleaved LERC uses independent quantization within MAX_Z_ERROR=1000
    const interleaveTiff = await fromArrayBuffer(await fetchFixtureBuffer('lerc_interleave.tiff'));
    const interleaveRasters = await (await interleaveTiff.getImage()).readRasters({
      window: [200, 200, 210, 210],
    });
    expect(interleaveRasters).toHaveLength(refRasters.length);
    for (let b = 0; b < refRasters.length; b++) {
      const actual = interleaveRasters[b] as Uint16Array;
      const expected = refRasters[b] as Uint16Array;
      expect(actual).toBeInstanceOf(Uint16Array);
      for (let i = 0; i < actual.length; i++) {
        expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(1000);
      }
    }
  });

  it('decodes float32zstd.tiff identically to float32.tiff', async () => {
    const tiff = await fromArrayBuffer(await fetchFixtureBuffer('float32zstd.tiff'));
    await expectSameSampleWindow(tiff, referenceFloat32);
  });

  it('decodes LERC float32 fixtures (plain, interleave, deflate, zstd) via browser WASM', async () => {
    const refImage = await referenceFloat32.getImage();
    const refRasters = await refImage.readRasters({ window: [200, 200, 210, 210] });

    const baseLerc = await fromArrayBuffer(await fetchFixtureBuffer('float32lerc.tiff'));
    const baseImage = await baseLerc.getImage();
    const baseRasters = await baseImage.readRasters({ window: [200, 200, 210, 210] });
    expect(baseRasters[0]).toBeInstanceOf(Float32Array);
    expect((baseRasters[5] as Float32Array).some((v) => v !== 0)).toBe(true);

    for (const fixture of ['float32lerc_deflate.tiff', 'float32lerc_zstd.tiff']) {
      const tiff = await fromArrayBuffer(await fetchFixtureBuffer(fixture));
      await expectSameSampleWindow(tiff, baseLerc);
    }

    const interleaveTiff = await fromArrayBuffer(
      await fetchFixtureBuffer('float32lerc_interleave.tiff'),
    );
    const interleaveRasters = await (await interleaveTiff.getImage()).readRasters({
      window: [200, 200, 210, 210],
    });
    expect(interleaveRasters).toHaveLength(refRasters.length);
    for (let b = 0; b < refRasters.length; b++) {
      const actual = interleaveRasters[b] as Float32Array;
      const expected = refRasters[b] as Float32Array;
      expect(actual).toBeInstanceOf(Float32Array);
      for (let i = 0; i < actual.length; i++) {
        expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(1000);
      }
    }
  });

  it('decodes JPEG and JPEG YCbCr fixtures', async () => {
    const jpegTiff = await fromArrayBuffer(await fetchFixtureBuffer('jpeg.tiff'));
    const jpegImage = await jpegTiff.getImage();
    const jpegRasters = await jpegImage.readRasters({ window: [0, 0, 16, 16] });
    expect(jpegRasters).toHaveLength(3);
    expect(jpegRasters[0]).toBeInstanceOf(Uint8Array);

    const ycbcrTiff = await fromArrayBuffer(await fetchFixtureBuffer('jpeg_ycbcr.tiff'));
    const ycbcrImage = await ycbcrTiff.getImage();
    const rgb = await ycbcrImage.readRGB({ window: [0, 0, 16, 16], interleave: true });
    expect(rgb instanceof Uint8Array || rgb instanceof Uint8ClampedArray).toBe(true);
    expect(rgb).toHaveLength(16 * 16 * 3);
  });

  it('decodes LZW with EOI after CLEAR code', async () => {
    const tiff = await fromArrayBuffer(await fetchFixtureBuffer('lzw_clear_eoi/lzw.tiff'));
    const image = await tiff.getImage();
    const rasters = await image.readRasters();
    expect(rasters.width).toBe(image.getWidth());
    expect(rasters.height).toBe(image.getHeight());
  });
});

describe('WebImageDecoder (WebP via createImageBitmap + Canvas)', () => {
  it('decodes 4-channel RGBA WebP block directly via WebImageDecoder', async () => {
    const decoder = new WebImageDecoder({
      tileWidth: 2,
      tileHeight: 2,
      planarConfiguration: 1,
      bitsPerSample: [8, 8, 8, 8],
      predictor: 1,
      samplesPerPixel: 4,
    });
    const decoded = await decoder.decodeBlock(WEBP_2X2_LOSSLESS.slice().buffer);
    expect(new Uint8Array(decoded)).toEqual(WEBP_2X2_RGBA_EXPECTED);
  });

  it('decodes 3-channel RGB WebP block directly via WebImageDecoder', async () => {
    const decoder = new WebImageDecoder({
      tileWidth: 2,
      tileHeight: 2,
      planarConfiguration: 1,
      bitsPerSample: [8, 8, 8],
      predictor: 1,
      samplesPerPixel: 3,
    });
    const decoded = await decoder.decodeBlock(WEBP_2X2_LOSSLESS.slice().buffer);
    expect(new Uint8Array(decoded)).toEqual(WEBP_2X2_RGB_EXPECTED);
  });

  it('reads a Compression 50001 (WebP) RGBA TIFF end-to-end via fromArrayBuffer', async () => {
    const tiff = await fromArrayBuffer(buildWebPTiff(4));
    const image = await tiff.getImage();
    expect(image.getWidth()).toBe(2);
    expect(image.getHeight()).toBe(2);
    expect(image.getSamplesPerPixel()).toBe(4);

    const interleaved = await image.readRasters({ interleave: true });
    expect(interleaved).toBeInstanceOf(Uint8Array);
    expect(Array.from(interleaved as Uint8Array)).toEqual(Array.from(WEBP_2X2_RGBA_EXPECTED));
  });

  it('reads a Compression 50001 (WebP) RGB TIFF end-to-end via fromArrayBuffer', async () => {
    const tiff = await fromArrayBuffer(buildWebPTiff(3));
    const image = await tiff.getImage();
    expect(image.getSamplesPerPixel()).toBe(3);

    const interleaved = await image.readRasters({ interleave: true });
    expect(interleaved).toBeInstanceOf(Uint8Array);
    expect(Array.from(interleaved as Uint8Array)).toEqual(Array.from(WEBP_2X2_RGB_EXPECTED));
  });
});

describe('ESM Web Worker Pool', () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool(2);
  });

  afterAll(async () => {
    await pool.destroy();
  });

  it.each([
    'deflate_predictor_tiled.tiff',
    'lzw.tiff',
    'tiledplanarlzw.tiff',
    'packbits.tiff',
    'zstd.tiff',
    'lerc.tiff',
    'lerc_deflate.tiff',
    'lerc_zstd.tiff',
  ])('produces identical pixels with Pool Web Workers and main thread for %s', async (fixture) => {
    const buf = await fetchFixtureBuffer(fixture);
    const tiff = await fromArrayBuffer(buf);
    const image = await tiff.getImage();

    const window = [180, 180, 220, 220] as const;
    const [mainRasters, workerRasters] = await Promise.all([
      image.readRasters({ window: [...window] }),
      image.readRasters({ window: [...window], pool }),
    ]);

    expect(workerRasters).toHaveLength(mainRasters.length);
    for (let i = 0; i < mainRasters.length; i++) {
      expect(workerRasters[i]).toEqual(mainRasters[i]);
    }
  });

  it('decodes multi-tile COG over HTTP Range in parallel using Web Workers', async () => {
    const tiff = await fromUrl(dataUrl('cog.tiff'));
    const image = await tiff.getImage();

    const [mainRasters, workerRasters] = await Promise.all([
      image.readRasters({ window: [0, 0, 300, 300], samples: [0, 1, 2] }),
      image.readRasters({ window: [0, 0, 300, 300], samples: [0, 1, 2], pool }),
    ]);

    expect(workerRasters).toHaveLength(3);
    for (let i = 0; i < 3; i++) {
      expect(workerRasters[i]).toEqual(mainRasters[i]);
    }
  });

  it('supports overriding the default worker factory via setWorkerFactory for new Pool()', async () => {
    let factoryCalls = 0;
    setWorkerFactory(() => {
      factoryCalls++;
      return new Worker(new URL('../src/worker/decoder-browser.ts', import.meta.url), {
        type: 'module',
      });
    });

    const customPool = new Pool(1);
    try {
      const buf = await fetchFixtureBuffer('deflate_predictor_tiled.tiff');
      const tiff = await fromArrayBuffer(buf);
      const image = await tiff.getImage();
      const [mainOut, workerOut] = await Promise.all([
        image.readRasters({ window: [200, 200, 210, 210] }),
        image.readRasters({ window: [200, 200, 210, 210], pool: customPool }),
      ]);
      expect(factoryCalls).toBe(1);
      expect(workerOut).toEqual(mainOut);
    } finally {
      await customPool.destroy();
      setWorkerFactory(null);
    }
  });
});

describe('Native Float16Array, BigTIFF, RGB conversions, and writeArrayBuffer', () => {
  it.each(['float_n_bit_16.tiff', 'float_n_bit_tiled_16.tiff', 'float_n_bit_interleave_16.tiff'])(
    'reads %s into native Float16Array',
    async (fixture) => {
      const tiff = await fromArrayBuffer(await fetchFixtureBuffer(fixture));
      const image = await tiff.getImage();
      const rasters = await image.readRasters({ window: [100, 100, 116, 116] });
      expect(rasters[0]).toBeInstanceOf(Float16Array);
      expect((rasters[0] as Float16Array).length).toBe(256);
      expect((rasters[0] as Float16Array).some((v) => Number.isFinite(v) && v !== 0)).toBe(true);
    },
  );

  it('reads BigTIFF and big-endian Sentinel-2 fixtures', async () => {
    const bigTiff = await fromArrayBuffer(await fetchFixtureBuffer('bigtiff.tiff'));
    expect(bigTiff.bigTiff).toBe(true);
    const bigImage = await bigTiff.getImage();
    const bigRasters = await bigImage.readRasters({ window: [200, 200, 210, 210] });
    expect(bigRasters).toHaveLength(15);

    const beTiff = await fromArrayBuffer(
      await fetchFixtureBuffer('sentinel2-quarterly-mosaic-big-endian.tiff'),
    );
    expect(beTiff.littleEndian).toBe(false);
    const beImage = await beTiff.getImage();
    const beRasters = await beImage.readRasters({ window: [0, 0, 16, 16] });
    expect(beRasters.width).toBe(16);
    expect(beRasters.height).toBe(16);
  });

  it('reads RGB, RGBA, paletted, YCbCr, CMYK, and CIELab via readRGB', async () => {
    for (const fixture of [
      'rgb.tiff',
      'RGBA.tiff',
      'rgb_paletted.tiff',
      'ycbcr.tif',
      'cmyk.tif',
      'cielab.tif',
    ]) {
      const tiff = await fromArrayBuffer(await fetchFixtureBuffer(fixture));
      const image = await tiff.getImage();
      const rgb = await image.readRGB({ window: [0, 0, 8, 8], interleave: true });
      expect(rgb instanceof Uint8Array || rgb instanceof Uint8ClampedArray).toBe(true);
      expect(rgb).toHaveLength(8 * 8 * 3);
    }
  });

  it('round-trips writeArrayBuffer with Float16Array and Uint8Array in the browser', async () => {
    const f16Input = new Float16Array([0, 1.5, -2.25, 10.5]);
    const f16Buf = writeArrayBuffer(f16Input, { height: 2, width: 2 });
    const f16Tiff = await fromArrayBuffer(f16Buf);
    const f16Image = await f16Tiff.getImage();
    const [f16Out] = await f16Image.readRasters();
    expect(f16Out).toBeInstanceOf(Float16Array);
    expect(Array.from(f16Out as Float16Array)).toEqual(Array.from(f16Input));

    const rgbInput = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]);
    const rgbBuf = writeArrayBuffer(rgbInput, {
      height: 2,
      width: 2,
      SamplesPerPixel: 3,
      PhotometricInterpretation: 2,
    });
    const rgbTiff = await fromArrayBuffer(rgbBuf);
    const rgbImage = await rgbTiff.getImage();
    const rgbOut = await rgbImage.readRasters({ interleave: true });
    expect(rgbOut).toBeInstanceOf(Uint8Array);
    expect(Array.from(rgbOut as Uint8Array)).toEqual(Array.from(rgbInput));
  });
});
