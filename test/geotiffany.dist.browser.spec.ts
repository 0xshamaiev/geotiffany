import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
  fromArrayBuffer,
  fromBlob,
  fromFile,
  fromUrl,
  fromUrls,
  makeFileSource,
  Pool,
  setWorkerFactory,
  writeArrayBuffer,
} from '../dist/geotiffany.js';
import {
  buildWebPTiff,
  WEBP_2X2_RGB_EXPECTED,
  WEBP_2X2_RGBA_EXPECTED,
} from './helpers/webp-fixture.js';

const baseUrl = inject('rangeServerUrl');

function dataUrl(filename: string): string {
  return `${baseUrl}/data/${filename}`;
}

async function fetchFixtureBuffer(filename: string): Promise<ArrayBuffer> {
  const response = await fetch(dataUrl(filename));
  if (!response.ok) {
    throw new Error(`Failed to fetch fixture ${filename}: ${response.status}`);
  }
  return response.arrayBuffer();
}

describe('Built dist/ browser bundle (package.json browser imports)', () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool(2);
  });

  afterAll(async () => {
    await pool.destroy();
  });

  it('reads COG over HTTP Range and external overviews from dist/', async () => {
    const cog = await fromUrl(dataUrl('cog.tiff'));
    const image = await cog.getImage();
    expect(image.getWidth()).toBe(539);
    expect(image.getHeight()).toBe(448);

    const [mainRasters, workerRasters] = await Promise.all([
      image.readRasters({ window: [150, 150, 250, 250], samples: [0, 5] }),
      image.readRasters({ window: [150, 150, 250, 250], samples: [0, 5], pool }),
    ]);
    expect(workerRasters[0]).toEqual(mainRasters[0]);
    expect(workerRasters[1]).toEqual(mainRasters[1]);

    const multi = await fromUrls(dataUrl('overviews_external.tiff'), [
      dataUrl('overviews_external.tiff.ovr'),
    ]);
    expect(await multi.getImageCount()).toBe(5);
  });

  it('loads inlined LERC WASM (dist/compression/lerc-browser.js) on main thread and in Web Workers', async () => {
    const refTiff = await fromArrayBuffer(await fetchFixtureBuffer('lerc.tiff'));
    const refImage = await refTiff.getImage();
    const refRasters = await refImage.readRasters({ window: [200, 200, 210, 210] });
    expect(refRasters[0]).toBeInstanceOf(Uint16Array);
    expect((refRasters[5] as Uint16Array).some((v) => v !== 0)).toBe(true);

    for (const fixture of ['lerc.tiff', 'lerc_deflate.tiff', 'lerc_zstd.tiff']) {
      const tiff = await fromArrayBuffer(await fetchFixtureBuffer(fixture));
      const image = await tiff.getImage();
      const [mainOut, workerOut] = await Promise.all([
        image.readRasters({ window: [200, 200, 210, 210] }),
        image.readRasters({ window: [200, 200, 210, 210], pool }),
      ]);
      expect(mainOut).toHaveLength(refRasters.length);
      expect(workerOut).toHaveLength(refRasters.length);
      for (let i = 0; i < refRasters.length; i++) {
        expect(mainOut[i]).toEqual(refRasters[i]);
        expect(workerOut[i]).toEqual(refRasters[i]);
      }
    }
  });

  it('decodes Deflate, Zstd, Blob, Float16, WebP, and writeArrayBuffer from dist/', async () => {
    const deflateBuf = await fetchFixtureBuffer('deflate_predictor_tiled.tiff');
    const deflateTiff = await fromBlob(new Blob([deflateBuf]));
    const deflateImg = await deflateTiff.getImage();
    const deflateOut = await deflateImg.readRasters({ window: [200, 200, 210, 210], pool });
    expect(deflateOut).toHaveLength(15);

    const zstdBuf = await fetchFixtureBuffer('zstd.tiff');
    const zstdTiff = await fromArrayBuffer(zstdBuf);
    const zstdImg = await zstdTiff.getImage();
    const [zstdMain, zstdWorker] = await Promise.all([
      zstdImg.readRasters({ window: [200, 200, 210, 210] }),
      zstdImg.readRasters({ window: [200, 200, 210, 210], pool }),
    ]);
    expect(zstdWorker).toEqual(zstdMain);

    const f16Tiff = await fromArrayBuffer(await fetchFixtureBuffer('float_n_bit_16.tiff'));
    const f16Img = await f16Tiff.getImage();
    const [f16Band] = await f16Img.readRasters({ window: [0, 0, 8, 8] });
    expect(f16Band).toBeInstanceOf(Float16Array);

    const webpRgbaTiff = await fromArrayBuffer(buildWebPTiff(4));
    const webpRgbaOut = await (await webpRgbaTiff.getImage()).readRasters({ interleave: true });
    expect(webpRgbaOut).toBeInstanceOf(Uint8Array);
    expect(Array.from(webpRgbaOut as Uint8Array)).toEqual(Array.from(WEBP_2X2_RGBA_EXPECTED));

    const webpRgbTiff = await fromArrayBuffer(buildWebPTiff(3));
    const webpRgbOut = await (await webpRgbTiff.getImage()).readRasters({ interleave: true });
    expect(webpRgbOut).toBeInstanceOf(Uint8Array);
    expect(Array.from(webpRgbOut as Uint8Array)).toEqual(Array.from(WEBP_2X2_RGB_EXPECTED));

    const written = writeArrayBuffer(new Uint16Array([1, 2, 3, 4]), { width: 2, height: 2 });
    const roundTripped = await fromArrayBuffer(written);
    const [rtBand] = await (await roundTripped.getImage()).readRasters();
    expect(rtBand).toBeInstanceOf(Uint16Array);
    expect(Array.from(rtBand as Uint16Array)).toEqual([1, 2, 3, 4]);
  });

  it('works with zero-argument new Pool() via lazy Blob URL worker and supports setWorkerFactory override', async () => {
    const deflateBuf = await fetchFixtureBuffer('deflate_predictor_tiled.tiff');
    const tiff = await fromArrayBuffer(deflateBuf);
    const image = await tiff.getImage();
    const expected = await image.readRasters({ window: [200, 200, 210, 210] });

    // OpenLayers calls `new Pool()` with no arguments
    const defaultPool = new Pool();
    try {
      const blobOut = await image.readRasters({ window: [200, 200, 210, 210], pool: defaultPool });
      expect(blobOut).toEqual(expected);
    } finally {
      await defaultPool.destroy();
    }

    // Apps with strict CSP or bundler-managed workers can register a custom worker via setWorkerFactory
    let factoryCalls = 0;
    setWorkerFactory(() => {
      factoryCalls++;
      return new Worker(new URL('../dist/worker/decoder-browser.js', import.meta.url), {
        type: 'module',
      });
    });

    const customPool = new Pool(1);
    try {
      const customOut = await image.readRasters({
        window: [200, 200, 210, 210],
        pool: customPool,
      });
      expect(factoryCalls).toBe(1);
      expect(customOut).toEqual(expected);
    } finally {
      await customPool.destroy();
      setWorkerFactory(null);
    }
  });

  it('throws cleanly when calling fromFile / makeFileSource in dist/ browser bundle', async () => {
    expect(() => makeFileSource('/tmp/test.tif')).toThrow(/only supported in Node\.js/i);
    await expect(fromFile('/tmp/test.tif')).rejects.toThrow(/only supported in Node\.js/i);
  });
});
