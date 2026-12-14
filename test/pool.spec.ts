import { describe, expect, it } from 'vitest';
import { getDecoder, getDecoderParameters } from '../src/compression/index.js';
import type { ImageFileDirectory } from '../src/imagefiledirectory.js';
import Pool from '../src/pool.js';
import create from '../src/worker/create-node.js';

class MockIFD {
  private readonly values: Record<string, unknown>;

  constructor(values: Record<string, unknown>) {
    this.values = values;
  }

  hasTag(tag: string): boolean {
    return Object.hasOwn(this.values, tag);
  }

  getValue(tag: string): unknown {
    return this.values[tag];
  }

  async loadValue(tag: string): Promise<unknown> {
    return this.values[tag];
  }
}

describe('Pool', () => {
  it('shall decode a buffer with a worker', async () => {
    const pool = new Pool(1, create);
    const buffer = new ArrayBuffer(1);
    new Uint8Array(buffer).set([0]);
    const fileDirectory = new MockIFD({
      Compression: 1,
      ImageWidth: 1,
      ImageLength: 1,
      RowsPerStrip: 1,
      PlanarConfiguration: 1,
      BitsPerSample: 8,
    }) as unknown as ImageFileDirectory;

    try {
      const compression = fileDirectory.getValue('Compression') as number;
      const decoderParameters = await getDecoderParameters(compression, fileDirectory);
      const decoder = pool.bindParameters(compression, decoderParameters);
      const decoded = await decoder.decode(buffer);
      expect(new Uint8Array(decoded)).toEqual(new Uint8Array([0]));
    } finally {
      await pool.destroy();
    }
  });

  it('shall properly propagate an exception', async () => {
    const pool = new Pool(1, create);
    const fileDirectory = new MockIFD({
      Compression: -1,
      ImageWidth: 1,
      ImageLength: 1,
      RowsPerStrip: 1,
      PlanarConfiguration: 1,
      BitsPerSample: 8,
    }) as unknown as ImageFileDirectory;

    try {
      const compression = fileDirectory.getValue('Compression') as number;
      await expect(getDecoderParameters(compression, fileDirectory)).rejects.toThrow(
        /Unknown compression method identifier/,
      );
    } finally {
      await pool.destroy();
    }
  });

  it('shall not overwrite existing decoders when binding new parameters', async () => {
    const pool = new Pool(1, create);
    try {
      const fileDirectory = new MockIFD({
        Compression: 1,
        ImageWidth: 1,
        ImageLength: 1,
        RowsPerStrip: 1,
        PlanarConfiguration: 1,
        BitsPerSample: 8,
      }) as unknown as ImageFileDirectory;
      const compression = fileDirectory.getValue('Compression') as number;
      const decoderParameters = await getDecoderParameters(compression, fileDirectory);

      const decoder1 = pool.bindParameters(compression, decoderParameters);
      const decoder2 = pool.bindParameters(compression, decoderParameters);

      expect(decoder1).not.toBe(pool);
      expect(decoder2).not.toBe(decoder1);
      expect(decoder1.decode).not.toBe(decoder2.decode);
    } finally {
      await pool.destroy();
    }
  });

  it('pooled decoder and main thread decoder should produce the same result', async () => {
    const pool = new Pool(1, create);
    try {
      const fileDirectory = new MockIFD({
        Compression: 1,
        ImageWidth: 1,
        ImageLength: 1,
        RowsPerStrip: 1,
        PlanarConfiguration: 1,
        BitsPerSample: 8,
      }) as unknown as ImageFileDirectory;
      const compression = fileDirectory.getValue('Compression') as number;
      const decoderParameters = await getDecoderParameters(compression, fileDirectory);
      const decoder = pool.bindParameters(compression, decoderParameters);

      const buffer = new ArrayBuffer(1);
      new Uint8Array(buffer).set([42]);

      const decoded = await decoder.decode(buffer);

      const rawDecoder = await getDecoder(compression, decoderParameters);
      const reference = await rawDecoder.decode(buffer);

      expect(new Uint8Array(decoded)).toEqual(new Uint8Array(reference));
    } finally {
      await pool.destroy();
    }
  });
});
