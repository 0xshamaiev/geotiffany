import { describe, expect, it } from 'vitest';
import { type FieldType, fieldTypes, registerTag } from '../src/globals.js';
import { ImageFileDirectory, ImageFileDirectoryParser } from '../src/imagefiledirectory.js';
import { BaseSource } from '../src/source/basesource.js';
import type { Slice } from '../src/types.js';
import { AbortError, safeNumber } from '../src/utils.js';

let testTagCounter = 60000;

class MockBufferSource extends BaseSource {
  private readonly dataBuffer: ArrayBuffer;

  constructor(dataBuffer: ArrayBuffer) {
    super();
    this.dataBuffer = dataBuffer;
  }

  override async fetch(ranges: readonly Slice[]): Promise<ArrayBuffer[]> {
    return ranges.map((range) => {
      const start = safeNumber(range.offset);
      return this.dataBuffer.slice(start, start + range.length);
    });
  }
}

async function createIFDWithDeferredArray(
  dataBuffer: ArrayBuffer,
  arrayOffset: number,
  littleEndian: boolean,
  fieldType: FieldType,
  length: number,
): Promise<{ ifd: ImageFileDirectory; tag: number }> {
  const testTag = testTagCounter++;
  registerTag(testTag, `TestArrayTag${testTag}`, undefined, true);

  const view = new DataView(dataBuffer);
  view.setUint16(0, 1, littleEndian);
  view.setUint16(2, testTag, littleEndian);
  view.setUint16(4, fieldType, littleEndian);
  view.setUint32(6, length, littleEndian);
  view.setUint32(10, arrayOffset, littleEndian);
  view.setUint32(14, 0, littleEndian);

  const parser = new ImageFileDirectoryParser(
    new MockBufferSource(dataBuffer),
    littleEndian,
    false,
    false,
  );
  const ifd = await parser.parseFileDirectoryAt(0n);

  return { ifd, tag: testTag };
}

describe('DeferredArray (tested through IFD)', () => {
  it('should lazily load indexed values from deferred arrays', async () => {
    const buffer = new ArrayBuffer(3000);
    const view = new DataView(buffer);
    const offset = 2000;

    for (let i = 0; i < 10; i++) {
      view.setUint32(offset + i * 4, (i + 1) * 100, true);
    }

    const { ifd, tag } = await createIFDWithDeferredArray(
      buffer,
      offset,
      true,
      fieldTypes.LONG,
      10,
    );

    expect(ifd.deferredArrays.has(tag)).toBe(true);

    const value1 = await ifd.loadValueIndexed(tag, 0);
    const value2 = await ifd.loadValueIndexed(tag, 5);
    const value3 = await ifd.loadValueIndexed(tag, 9);

    expect(value1).toBe(100);
    expect(value2).toBe(600);
    expect(value3).toBe(1000);
  });

  it('does not eagerly allocate a full TypedArray for large deferred arrays on indexed access', async () => {
    const testTag = testTagCounter++;
    registerTag(testTag, `HugeDeferredArray${testTag}`, fieldTypes.LONG8, true);

    // Classic TIFF IFD pointing to a 10,000,000-element LONG8 array (would be 80 MB if allocated eagerly)
    const headerBuf = new ArrayBuffer(32);
    const headerView = new DataView(headerBuf);
    headerView.setUint16(0, 1, true);
    headerView.setUint16(2, testTag, true);
    headerView.setUint16(4, fieldTypes.LONG8, true);
    headerView.setUint32(6, 10_000_000, true);
    headerView.setUint32(10, 4096, true);
    headerView.setUint32(14, 0, true);

    const elementBuf = new ArrayBuffer(8);
    new DataView(elementBuf).setBigUint64(0, 1234567890123n, true);

    const sparseSource = new (class extends BaseSource {
      override async fetch(ranges: readonly Slice[], signal?: AbortSignal): Promise<ArrayBuffer[]> {
        if (signal?.aborted) {
          throw new AbortError('Request aborted');
        }
        return ranges.map((r) => {
          if (r.offset === 0n) {
            return headerBuf.slice(0, r.length);
          }
          if (r.offset === 4096n + 9_999_999n * 8n && r.length === 8) {
            return elementBuf.slice(0);
          }
          throw new Error(`Unexpected fetch offset ${r.offset}`);
        });
      }
    })();

    const parser = new ImageFileDirectoryParser(sparseSource, true, false, false);
    const ifd = await parser.parseFileDirectoryAt(0n);

    const controller = new AbortController();
    controller.abort();
    await expect(ifd.loadValueIndexed(testTag, 9_999_999, controller.signal)).rejects.toThrow(
      AbortError,
    );

    const value = await ifd.loadValueIndexed(testTag, 9_999_999);
    expect(value).toBe(1234567890123n);
  });

  it('should load all values at once', async () => {
    const buffer = new ArrayBuffer(3000);
    const view = new DataView(buffer);
    const offset = 2000;

    for (let i = 0; i < 5; i++) {
      view.setUint32(offset + i * 4, i * 10, true);
    }

    const { ifd, tag } = await createIFDWithDeferredArray(buffer, offset, true, fieldTypes.LONG, 5);
    const values = (await ifd.loadValue(tag)) as Uint32Array;

    expect(values).toBeInstanceOf(Uint32Array);
    expect(values).toHaveLength(5);
    expect(Array.from(values)).toEqual([0, 10, 20, 30, 40]);
  });

  it('should preserve big-endian byte order for deferred arrays', async () => {
    const buffer = new ArrayBuffer(3000);
    const view = new DataView(buffer);
    const offset = 2000;

    for (let i = 0; i < 5; i++) {
      view.setUint32(offset + i * 4, (i + 1) * 1000, false);
    }

    const { ifd, tag } = await createIFDWithDeferredArray(
      buffer,
      offset,
      false,
      fieldTypes.LONG,
      5,
    );

    const indexedValue = await ifd.loadValueIndexed(tag, 2);
    expect(indexedValue).toBe(3000);

    const values = (await ifd.loadValue(tag)) as Uint32Array;
    expect(values).toBeInstanceOf(Uint32Array);
    expect(Array.from(values)).toEqual([1000, 2000, 3000, 4000, 5000]);
  });

  it('should handle concurrent indexed access correctly', async () => {
    const buffer = new ArrayBuffer(3000);
    const view = new DataView(buffer);
    const offset = 2000;

    for (let i = 0; i < 10; i++) {
      view.setUint16(offset + i * 2, i * 5, true);
    }

    const { ifd, tag } = await createIFDWithDeferredArray(
      buffer,
      offset,
      true,
      fieldTypes.SHORT,
      10,
    );

    const [v1, v2, v3, v4] = await Promise.all([
      ifd.loadValueIndexed(tag, 0),
      ifd.loadValueIndexed(tag, 3),
      ifd.loadValueIndexed(tag, 7),
      ifd.loadValueIndexed(tag, 9),
    ]);

    expect(v1).toBe(0);
    expect(v2).toBe(15);
    expect(v3).toBe(35);
    expect(v4).toBe(45);
  });

  it('should work with different field types', async () => {
    const byteBuffer = new ArrayBuffer(3000);
    const byteView = new DataView(byteBuffer);
    const byteOffset = 1000;
    for (let i = 0; i < 10; i++) {
      byteView.setUint8(byteOffset + i, i + 1);
    }
    const { ifd: ifdByte, tag: tagByte } = await createIFDWithDeferredArray(
      byteBuffer,
      byteOffset,
      true,
      fieldTypes.BYTE,
      10,
    );
    const byteValues = (await ifdByte.loadValue(tagByte)) as Uint8Array;
    expect(byteValues).toBeInstanceOf(Uint8Array);
    expect(byteValues[0]).toBe(1);
    expect(byteValues[9]).toBe(10);

    const floatBuffer = new ArrayBuffer(3000);
    const floatView = new DataView(floatBuffer);
    const floatOffset = 1000;
    for (let i = 0; i < 5; i++) {
      floatView.setFloat32(floatOffset + i * 4, i * 1.5, true);
    }
    const { ifd: ifdFloat, tag: tagFloat } = await createIFDWithDeferredArray(
      floatBuffer,
      floatOffset,
      true,
      fieldTypes.FLOAT,
      5,
    );
    const floatValues = (await ifdFloat.loadValue(tagFloat)) as Float32Array;
    expect(floatValues).toBeInstanceOf(Float32Array);
    expect(floatValues[2]).toBeCloseTo(3.0, 3);
  });

  it('should decode BigTIFF LONG8 and SLONG8 deferred arrays as BigUint64Array / BigInt64Array', async () => {
    const buffer = new ArrayBuffer(6000);
    const view = new DataView(buffer);
    const long8Offset = 5000;
    const slong8Offset = 5100;

    const long8Tag = testTagCounter++;
    const slong8Tag = testTagCounter++;
    registerTag(long8Tag, `BigUintTag${long8Tag}`, fieldTypes.LONG8, true);
    registerTag(slong8Tag, `BigIntTag${slong8Tag}`, fieldTypes.SLONG8, true);

    // BigTIFF IFD at offset 0 with 2 entries (each 20 bytes)
    view.setBigUint64(0, 2n, true);
    // Entry 0: LONG8 array (3 elements, > 8 bytes -> external at 5000)
    view.setUint16(8, long8Tag, true);
    view.setUint16(10, fieldTypes.LONG8, true);
    view.setBigUint64(12, 3n, true);
    view.setBigUint64(20, BigInt(long8Offset), true);
    // Entry 1: SLONG8 array (3 elements, external at 5100)
    view.setUint16(28, slong8Tag, true);
    view.setUint16(30, fieldTypes.SLONG8, true);
    view.setBigUint64(32, 3n, true);
    view.setBigUint64(40, BigInt(slong8Offset), true);
    // Next IFD offset = 0
    view.setBigUint64(48, 0n, true);

    const expectedUnsigned = [0n, 9007199254740993n, 0xffffffffffffffffn];
    expectedUnsigned.forEach((val, idx) => {
      view.setBigUint64(long8Offset + idx * 8, val, true);
    });

    const expectedSigned = [-9223372036854775808n, -1n, 9223372036854775807n];
    expectedSigned.forEach((val, idx) => {
      view.setBigInt64(slong8Offset + idx * 8, val, true);
    });

    const parser = new ImageFileDirectoryParser(new MockBufferSource(buffer), true, true, false);
    const ifd = await parser.parseFileDirectoryAt(0n);

    expect(ifd.deferredArrays.has(long8Tag)).toBe(true);
    expect(ifd.deferredArrays.has(slong8Tag)).toBe(true);

    expect(await ifd.loadValueIndexed(long8Tag, 2)).toBe(0xffffffffffffffffn);
    expect(await ifd.loadValueIndexed(slong8Tag, 0)).toBe(-9223372036854775808n);

    const allUnsigned = (await ifd.loadValue(long8Tag)) as BigUint64Array;
    const allSigned = (await ifd.loadValue(slong8Tag)) as BigInt64Array;
    expect(allUnsigned).toBeInstanceOf(BigUint64Array);
    expect(allSigned).toBeInstanceOf(BigInt64Array);
    expect(Array.from(allUnsigned)).toEqual(expectedUnsigned);
    expect(Array.from(allSigned)).toEqual(expectedSigned);
  });

  it('should cache values after loading', async () => {
    const buffer = new ArrayBuffer(3000);
    const view = new DataView(buffer);
    const offset = 2000;
    view.setUint32(offset, 42, true);
    view.setUint32(offset + 4, 84, true);

    const { ifd, tag } = await createIFDWithDeferredArray(
      buffer,
      offset,
      true,
      fieldTypes.LONG,
      10,
    );

    const v1 = await ifd.loadValueIndexed(tag, 0);
    const v2 = await ifd.loadValueIndexed(tag, 0);
    const v3 = await ifd.loadValueIndexed(tag, 0);

    expect(v1).toBe(42);
    expect(v2).toBe(42);
    expect(v3).toBe(42);

    const v4 = await ifd.loadValueIndexed(tag, 1);
    expect(v4).toBe(84);
  });

  it('should allow loadValue after individual indexed access', async () => {
    const buffer = new ArrayBuffer(3000);
    const view = new DataView(buffer);
    const offset = 2000;
    for (let i = 0; i < 8; i++) {
      view.setUint32(offset + i * 4, i * 7, true);
    }

    const { ifd, tag } = await createIFDWithDeferredArray(buffer, offset, true, fieldTypes.LONG, 8);

    const v1 = await ifd.loadValueIndexed(tag, 2);
    expect(v1).toBe(14);

    const allValues = (await ifd.loadValue(tag)) as Uint32Array;
    expect(allValues).toBeInstanceOf(Uint32Array);
    expect(allValues[2]).toBe(14);
    expect(allValues[0]).toBe(0);
    expect(allValues[7]).toBe(49);
  });

  it('should use loadValue data for subsequent indexed access', async () => {
    const buffer = new ArrayBuffer(3000);
    const view = new DataView(buffer);
    const offset = 2000;
    for (let i = 0; i < 6; i++) {
      view.setUint32(offset + i * 4, i * 11, true);
    }

    const { ifd, tag } = await createIFDWithDeferredArray(buffer, offset, true, fieldTypes.LONG, 6);

    await ifd.loadValue(tag);

    const v1 = await ifd.loadValueIndexed(tag, 3);
    const v2 = await ifd.loadValueIndexed(tag, 5);

    expect(v1).toBe(33);
    expect(v2).toBe(55);
  });
});

describe('ImageFileDirectory', () => {
  describe('getValue()', () => {
    it('should return undefined for non-existent tags', () => {
      const ifd = new ImageFileDirectory(new Map(), new Map(), new Map(), 0n);
      expect(ifd.getValue(256)).toBeUndefined();
    });

    it('should return the value for actualized fields', () => {
      const actualizedFields = new Map<number, unknown>([[256, 512]]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(ifd.getValue(256)).toBe(512);
    });

    it('should return the value for actualized fields using tag name', () => {
      const actualizedFields = new Map<number, unknown>([[256, 512]]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(ifd.getValue('ImageWidth')).toBe(512);
    });

    it('should throw an error for deferred fields', () => {
      const deferredFields = new Map([[256, async () => 512]]);
      const ifd = new ImageFileDirectory(new Map(), deferredFields, new Map(), 0n);
      expect(() => ifd.getValue(256)).toThrow(/Field '.*' \(256\) is deferred/);
    });

    it('should throw an error for deferred arrays', () => {
      const mockDeferredArray = {
        loadAll: async () => new Uint32Array([1, 2, 3]),
        get: async (index: number) => index + 1,
      };
      const deferredArrays = new Map([[324, mockDeferredArray as never]]);
      const ifd = new ImageFileDirectory(new Map(), new Map(), deferredArrays, 0n);
      expect(() => ifd.getValue(324)).toThrow(/Field '.*' \(324\) is deferred/);
    });

    it('should return array values', () => {
      const actualizedFields = new Map<number, unknown>([[256, [1, 2, 3, 4]]]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(ifd.getValue(256)).toEqual([1, 2, 3, 4]);
    });

    it('should return string values', () => {
      const actualizedFields = new Map<number, unknown>([[270, 'Test Description']]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(ifd.getValue(270)).toBe('Test Description');
    });
  });

  describe('loadValue()', () => {
    it('should return undefined for non-existent tags', async () => {
      const ifd = new ImageFileDirectory(new Map(), new Map(), new Map(), 0n);
      expect(await ifd.loadValue(256)).toBeUndefined();
    });

    it('should return the value for actualized fields', async () => {
      const actualizedFields = new Map<number, unknown>([[256, 512]]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(await ifd.loadValue(256)).toBe(512);
    });

    it('should load and return value for deferred fields', async () => {
      const deferredFields = new Map([[256, async () => 512]]);
      const ifd = new ImageFileDirectory(new Map(), deferredFields, new Map(), 0n);
      expect(await ifd.loadValue(256)).toBe(512);
      expect(ifd.actualizedFields.has(256)).toBe(true);
      expect(ifd.actualizedFields.get(256)).toBe(512);
      expect(ifd.deferredFields.has(256)).toBe(false);
    });

    it('should load and return value for deferred arrays', async () => {
      const mockDeferredArray = {
        loadAll: async () => new Uint32Array([1, 2, 3]),
        get: async (index: number) => index + 1,
      };
      const deferredArrays = new Map([[324, mockDeferredArray as never]]);
      const ifd = new ImageFileDirectory(new Map(), new Map(), deferredArrays, 0n);
      expect(await ifd.loadValue(324)).toEqual(new Uint32Array([1, 2, 3]));
    });

    it('should handle concurrent calls to loadValue for the same tag', async () => {
      let loadCount = 0;
      const deferredFields = new Map([
        [
          256,
          async () => {
            loadCount++;
            await new Promise((resolve) => setTimeout(resolve, 10));
            return 512;
          },
        ],
      ]);
      const ifd = new ImageFileDirectory(new Map(), deferredFields, new Map(), 0n);

      const [result1, result2, result3] = await Promise.all([
        ifd.loadValue(256),
        ifd.loadValue(256),
        ifd.loadValue(256),
      ]);

      expect(result1).toBe(512);
      expect(result2).toBe(512);
      expect(result3).toBe(512);
      expect(loadCount).toBe(1);
    });

    it('should handle errors during deferred field loading', async () => {
      const deferredFields = new Map([
        [
          256,
          async () => {
            throw new Error('Load failed');
          },
        ],
      ]);
      const ifd = new ImageFileDirectory(new Map(), deferredFields, new Map(), 0n);

      await expect(ifd.loadValue(256)).rejects.toThrow('Load failed');
      expect(ifd.deferredFields.has(256)).toBe(false);
    });

    it('should work with tag names', async () => {
      const deferredFields = new Map([[256, async () => 512]]);
      const ifd = new ImageFileDirectory(new Map(), deferredFields, new Map(), 0n);
      expect(await ifd.loadValue('ImageWidth')).toBe(512);
    });

    it('should return complex values like arrays', async () => {
      const deferredFields = new Map([[256, async () => [1, 2, 3, 4]]]);
      const ifd = new ImageFileDirectory(new Map(), deferredFields, new Map(), 0n);
      expect(await ifd.loadValue(256)).toEqual([1, 2, 3, 4]);
    });

    it('should return typed arrays', async () => {
      const expectedArray = new Uint32Array([100, 200, 300]);
      const deferredFields = new Map([[256, async () => expectedArray]]);
      const ifd = new ImageFileDirectory(new Map(), deferredFields, new Map(), 0n);
      expect(await ifd.loadValue(256)).toEqual(expectedArray);
    });
  });

  describe('loadValueIndexed()', () => {
    it('should return undefined for non-existent tags', async () => {
      const ifd = new ImageFileDirectory(new Map(), new Map(), new Map(), 0n);
      expect(await ifd.loadValueIndexed(256, 0)).toBeUndefined();
    });

    it('should return indexed value for actualized array fields', async () => {
      const actualizedFields = new Map<number, unknown>([[256, [10, 20, 30, 40]]]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(await ifd.loadValueIndexed(256, 2)).toBe(30);
    });

    it('should return indexed value for deferred arrays', async () => {
      const mockDeferredArray = {
        loadAll: async () => [1, 2, 3, 4, 5],
        get: async (index: number) => [1, 2, 3, 4, 5][index],
      };
      const deferredArrays = new Map([[324, mockDeferredArray as never]]);
      const ifd = new ImageFileDirectory(new Map(), new Map(), deferredArrays, 0n);
      expect(await ifd.loadValueIndexed(324, 3)).toBe(4);
    });

    it('should load and return indexed value for deferred fields', async () => {
      const deferredFields = new Map([[256, async () => [100, 200, 300, 400]]]);
      const ifd = new ImageFileDirectory(new Map(), deferredFields, new Map(), 0n);
      expect(await ifd.loadValueIndexed(256, 1)).toBe(200);
    });

    it('should work with tag names', async () => {
      const actualizedFields = new Map<number, unknown>([[256, [10, 20, 30, 40]]]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(await ifd.loadValueIndexed('ImageWidth', 3)).toBe(40);
    });

    it('should return indexed value from typed arrays', async () => {
      const actualizedFields = new Map<number, unknown>([[256, new Uint32Array([100, 200, 300])]]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(await ifd.loadValueIndexed(256, 1)).toBe(200);
    });

    it('should handle out of bounds access gracefully for actualized fields', async () => {
      const actualizedFields = new Map<number, unknown>([[256, [10, 20, 30]]]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(await ifd.loadValueIndexed(256, 10)).toBeUndefined();
    });

    it('should handle string values by returning character at index', async () => {
      const actualizedFields = new Map<number, unknown>([[270, 'TestString']]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(await ifd.loadValueIndexed(270, 4)).toBe('S');
    });
  });

  describe('hasTag()', () => {
    it('should return false for non-existent tags', () => {
      const ifd = new ImageFileDirectory(new Map(), new Map(), new Map(), 0n);
      expect(ifd.hasTag(256)).toBe(false);
    });

    it('should return true for actualized fields', () => {
      const actualizedFields = new Map<number, unknown>([[256, 512]]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(ifd.hasTag(256)).toBe(true);
    });

    it('should return true for deferred fields', () => {
      const deferredFields = new Map([[256, async () => 512]]);
      const ifd = new ImageFileDirectory(new Map(), deferredFields, new Map(), 0n);
      expect(ifd.hasTag(256)).toBe(true);
    });

    it('should return true for deferred arrays', () => {
      const mockDeferredArray = {
        loadAll: async () => [1, 2, 3],
        get: async (index: number) => index + 1,
      };
      const deferredArrays = new Map([[324, mockDeferredArray as never]]);
      const ifd = new ImageFileDirectory(new Map(), new Map(), deferredArrays, 0n);
      expect(ifd.hasTag(324)).toBe(true);
    });

    it('should work with tag names', () => {
      const actualizedFields = new Map<number, unknown>([[256, 512]]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(ifd.hasTag('ImageWidth')).toBe(true);
    });
  });

  describe('toObject()', () => {
    it('should return empty object for empty IFD', () => {
      const ifd = new ImageFileDirectory(new Map(), new Map(), new Map(), 0n);
      expect(ifd.toObject()).toEqual({});
    });

    it('should convert actualized fields to object', () => {
      const actualizedFields = new Map<number, unknown>([
        [256, 512],
        [257, 1024],
        [270, 'Test Description'],
      ]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      const obj = ifd.toObject();
      expect(obj).toMatchObject({
        ImageWidth: 512,
        ImageLength: 1024,
        ImageDescription: 'Test Description',
      });
    });

    it('should not include deferred fields', () => {
      const actualizedFields = new Map<number, unknown>([[256, 512]]);
      const deferredFields = new Map([[257, async () => 1024]]);
      const ifd = new ImageFileDirectory(actualizedFields, deferredFields, new Map(), 0n);
      const obj = ifd.toObject();
      expect(obj).toHaveProperty('ImageWidth', 512);
      expect(obj).not.toHaveProperty('ImageLength');
    });

    it('should handle unknown tags', () => {
      const actualizedFields = new Map<number, unknown>([[99999, 'Unknown Tag Value']]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(ifd.toObject()).toHaveProperty('Tag99999', 'Unknown Tag Value');
    });
  });

  describe('parseGeoKeyDirectory()', () => {
    it('should return null if GeoKeyDirectory tag does not exist', () => {
      const ifd = new ImageFileDirectory(new Map(), new Map(), new Map(), 0n);
      expect(ifd.parseGeoKeyDirectory()).toBeNull();
    });

    it('should parse GeoKeyDirectory with scalar values', () => {
      const actualizedFields = new Map<number, unknown>([
        [34735, new Uint16Array([1, 1, 0, 2, 1024, 0, 1, 2, 1025, 0, 1, 1])],
      ]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      const geoKeys = ifd.parseGeoKeyDirectory();
      expect(geoKeys).toMatchObject({
        GTModelTypeGeoKey: 2,
        GTRasterTypeGeoKey: 1,
      });
    });

    it('should parse GeoKeyDirectory with string references', () => {
      const actualizedFields = new Map<number, unknown>([
        [34735, new Uint16Array([1, 1, 0, 1, 1026, 34737, 12, 0])],
        [34737, 'Test String|'],
      ]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(ifd.parseGeoKeyDirectory()).toHaveProperty('GTCitationGeoKey', 'Test String');
    });

    it('should parse GeoKeyDirectory with array references', () => {
      const actualizedFields = new Map<number, unknown>([
        [34735, new Uint16Array([1, 1, 0, 1, 2048, 34736, 3, 0])],
        [34736, new Float64Array([1.5, 2.5, 3.5, 4.5])],
      ]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      const geoKeys = ifd.parseGeoKeyDirectory();
      expect(geoKeys?.GeographicTypeGeoKey).toBeInstanceOf(Float64Array);
      expect(Array.from(geoKeys?.GeographicTypeGeoKey as Float64Array)).toEqual([1.5, 2.5, 3.5]);
    });

    it('should return single value for array with count 1', () => {
      const actualizedFields = new Map<number, unknown>([
        [34735, new Uint16Array([1, 1, 0, 1, 2048, 34736, 1, 0])],
        [34736, new Float64Array([4326])],
      ]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(ifd.parseGeoKeyDirectory()).toHaveProperty('GeographicTypeGeoKey', 4326);
    });

    it('should throw error if referenced tag does not exist', () => {
      const actualizedFields = new Map<number, unknown>([
        [34735, new Uint16Array([1, 1, 0, 1, 1026, 34737, 5, 0])],
      ]);
      const ifd = new ImageFileDirectory(actualizedFields, new Map(), new Map(), 0n);
      expect(() => ifd.parseGeoKeyDirectory()).toThrow(/Could not get value of geoKey/);
    });
  });

  describe('nextIFDByteOffset', () => {
    it('should store the nextIFDByteOffset as bigint', () => {
      const ifd = new ImageFileDirectory(new Map(), new Map(), new Map(), 1234n);
      expect(ifd.nextIFDByteOffset).toBe(1234n);
    });

    it('should handle zero offset for last IFD', () => {
      const ifd = new ImageFileDirectory(new Map(), new Map(), new Map(), 0n);
      expect(ifd.nextIFDByteOffset).toBe(0n);
    });
  });

  describe('ASCII string decoding', () => {
    it('strips the trailing NUL byte from inline and out-of-line ASCII tags', async () => {
      // Classic LE TIFF IFD at offset 0 with 4 entries:
      // 1) Tag 42113 (GDAL_NODATA): inline "0\0" (2 bytes)
      // 2) Tag 305 (Software): out-of-line "geotiffany\0" (11 bytes)
      // 3) Tag 270 (ImageDescription): out-of-line "no-nul" (6 bytes, no trailing NUL)
      // 4) Tag 34737 (GeoAsciiParams): out-of-line "Foo\0Bar\0" (8 bytes, internal NUL preserved)
      const buf = new ArrayBuffer(256);
      const dv = new DataView(buf);
      const bytes = new Uint8Array(buf);
      const enc = new TextEncoder();

      dv.setUint16(0, 4, true); // 4 entries

      // Entry 0: inline "0\0" (tag 42113)
      dv.setUint16(2, 42113, true);
      dv.setUint16(4, fieldTypes.ASCII, true);
      dv.setUint32(6, 2, true);
      bytes[10] = 0x30; // '0'
      bytes[11] = 0x00;

      // Entry 1: out-of-line "geotiffany\0" at offset 64 (tag 305)
      const software = enc.encode('geotiffany\0');
      bytes.set(software, 64);
      dv.setUint16(14, 305, true);
      dv.setUint16(16, fieldTypes.ASCII, true);
      dv.setUint32(18, software.length, true);
      dv.setUint32(22, 64, true);

      // Entry 2: out-of-line "no-nul" at offset 96 (tag 270)
      const desc = enc.encode('no-nul');
      bytes.set(desc, 96);
      dv.setUint16(26, 270, true);
      dv.setUint16(28, fieldTypes.ASCII, true);
      dv.setUint32(30, desc.length, true);
      dv.setUint32(34, 96, true);

      // Entry 3: out-of-line "Foo\0Bar\0" at offset 128 (tag 34737)
      const multi = enc.encode('Foo\0Bar\0');
      bytes.set(multi, 128);
      dv.setUint16(38, 34737, true);
      dv.setUint16(40, fieldTypes.ASCII, true);
      dv.setUint32(42, multi.length, true);
      dv.setUint32(46, 128, true);

      dv.setUint32(50, 0, true); // nextIFDOffset = 0

      const parser = new ImageFileDirectoryParser(new MockBufferSource(buf), true, false);
      const ifd = await parser.parseFileDirectoryAt(0);

      expect(ifd.getValue('GDAL_NODATA')).toBe('0');
      expect(await ifd.loadValue('Software')).toBe('geotiffany');
      expect(await ifd.loadValue('ImageDescription')).toBe('no-nul');
      expect(ifd.getValue('GeoAsciiParams')).toBe('Foo\0Bar');
    });
  });
});
