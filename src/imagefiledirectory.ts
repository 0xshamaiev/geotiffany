import DataSlice from './dataslice.js';
import {
  type EagerTag,
  type EagerTagName,
  type FieldType,
  fieldTypes,
  type GeoKeyName,
  geoKeyNames,
  getFieldTypeSize,
  resolveTag,
  type TagName,
  type TagValue,
  tagDefinitions,
} from './globals.js';
import type { BaseSource } from './source/basesource.js';
import type { TypedArray } from './types.js';
import { safeNumber, toBigInt } from './utils.js';

type FieldReadResult = TypedArray | string | number | bigint;

function getArrayForSamples(fieldType: FieldType, count: number): TypedArray {
  switch (fieldType) {
    case fieldTypes.BYTE:
    case fieldTypes.ASCII:
    case fieldTypes.UNDEFINED:
      return new Uint8Array(count);
    case fieldTypes.SBYTE:
      return new Int8Array(count);
    case fieldTypes.SHORT:
      return new Uint16Array(count);
    case fieldTypes.SSHORT:
      return new Int16Array(count);
    case fieldTypes.LONG:
    case fieldTypes.IFD:
      return new Uint32Array(count);
    case fieldTypes.SLONG:
      return new Int32Array(count);
    case fieldTypes.LONG8:
    case fieldTypes.IFD8:
      return new BigUint64Array(count);
    case fieldTypes.SLONG8:
      return new BigInt64Array(count);
    case fieldTypes.RATIONAL:
      return new Uint32Array(count * 2);
    case fieldTypes.SRATIONAL:
      return new Int32Array(count * 2);
    case fieldTypes.FLOAT:
      return new Float32Array(count);
    case fieldTypes.DOUBLE:
      return new Float64Array(count);
    default:
      throw new RangeError(`Invalid field type: ${fieldType}`);
  }
}

function readSingleValue(
  dataSlice: DataSlice,
  fieldType: FieldType,
  offset: bigint,
): number | bigint {
  switch (fieldType) {
    case fieldTypes.BYTE:
    case fieldTypes.ASCII:
    case fieldTypes.UNDEFINED:
      return dataSlice.readUint8(offset);
    case fieldTypes.SBYTE:
      return dataSlice.readInt8(offset);
    case fieldTypes.SHORT:
      return dataSlice.readUint16(offset);
    case fieldTypes.SSHORT:
      return dataSlice.readInt16(offset);
    case fieldTypes.LONG:
    case fieldTypes.IFD:
      return dataSlice.readUint32(offset);
    case fieldTypes.SLONG:
      return dataSlice.readInt32(offset);
    case fieldTypes.LONG8:
    case fieldTypes.IFD8:
      return dataSlice.readUint64(offset);
    case fieldTypes.SLONG8:
      return dataSlice.readInt64(offset);
    case fieldTypes.RATIONAL:
      return dataSlice.readUint32(offset);
    case fieldTypes.SRATIONAL:
      return dataSlice.readInt32(offset);
    case fieldTypes.FLOAT:
      return dataSlice.readFloat32(offset);
    case fieldTypes.DOUBLE:
      return dataSlice.readFloat64(offset);
    default:
      throw new RangeError(`Invalid field type: ${fieldType}`);
  }
}

function getValues(
  outValues: TypedArray | null,
  dataSlice: DataSlice,
  fieldType: FieldType,
  count: number,
  offset: bigint,
  isArray: true,
): TypedArray;
function getValues(
  outValues: TypedArray | null,
  dataSlice: DataSlice,
  fieldType: FieldType,
  count: number,
  offset: bigint,
  isArray?: boolean,
): FieldReadResult;
function getValues(
  outValues: TypedArray | null,
  dataSlice: DataSlice,
  fieldType: FieldType,
  count: number,
  offset: bigint,
  isArray = false,
): FieldReadResult {
  const fieldTypeLength = BigInt(getFieldTypeSize(fieldType));
  const values = outValues ?? getArrayForSamples(fieldType, count);
  const isRational = fieldType === fieldTypes.RATIONAL || fieldType === fieldTypes.SRATIONAL;

  if (!isRational) {
    if (values instanceof BigUint64Array) {
      for (let i = 0; i < count; ++i) {
        values[i] = dataSlice.readUint64(offset + BigInt(i) * fieldTypeLength);
      }
    } else if (values instanceof BigInt64Array) {
      for (let i = 0; i < count; ++i) {
        values[i] = dataSlice.readInt64(offset + BigInt(i) * fieldTypeLength);
      }
    } else {
      for (let i = 0; i < count; ++i) {
        values[i] = readSingleValue(
          dataSlice,
          fieldType,
          offset + BigInt(i) * fieldTypeLength,
        ) as number;
      }
    }
  } else {
    const rationalValues = values as Uint32Array | Int32Array;
    for (let i = 0; i < count; ++i) {
      const pairOffset = offset + BigInt(i) * fieldTypeLength;
      rationalValues[i * 2] = readSingleValue(dataSlice, fieldType, pairOffset) as number;
      rationalValues[i * 2 + 1] = readSingleValue(dataSlice, fieldType, pairOffset + 4n) as number;
    }
  }

  if (fieldType === fieldTypes.ASCII) {
    return new TextDecoder('utf-8').decode(values as Uint8Array);
  }

  if (count === 1 && !isArray && !isRational) {
    return values[0];
  }
  return values;
}

class DeferredArray {
  readonly source: BaseSource;
  readonly arrayOffset: bigint;
  readonly littleEndian: boolean;
  readonly bigTiff: boolean;
  readonly fieldType: FieldType;
  readonly length: number;
  readonly data: TypedArray;
  readonly itemSize: number;
  private readonly maskBitmap: Uint8Array;
  private readonly fetchIndexPromises: Map<number, Promise<number | bigint>>;
  private fullFetchPromise: Promise<TypedArray> | null;

  constructor(
    source: BaseSource,
    arrayOffset: bigint,
    littleEndian: boolean,
    bigTiff: boolean,
    fieldType: FieldType,
    length: number,
  ) {
    this.source = source;
    this.arrayOffset = arrayOffset;
    this.littleEndian = littleEndian;
    this.bigTiff = bigTiff;
    this.fieldType = fieldType;
    this.length = length;
    this.data = getArrayForSamples(fieldType, length);
    this.itemSize = getFieldTypeSize(fieldType);
    this.maskBitmap = new Uint8Array(Math.ceil(length / 8));
    this.fetchIndexPromises = new Map();
    this.fullFetchPromise = null;
  }

  async loadAll(): Promise<TypedArray> {
    if (!this.fullFetchPromise) {
      this.fullFetchPromise = this.source
        .fetch([
          {
            offset: this.arrayOffset,
            length: this.itemSize * this.length,
          },
        ])
        .then((data) => {
          const dataSlice = new DataSlice(
            data[0],
            this.arrayOffset,
            this.littleEndian,
            this.bigTiff,
          );
          const result = getValues(
            this.data,
            dataSlice,
            this.fieldType,
            this.length,
            this.arrayOffset,
            true,
          );

          this.maskBitmap.fill(0xff);
          this.fetchIndexPromises.clear();
          return result;
        });
    }
    return this.fullFetchPromise;
  }

  async get(index: number): Promise<number | bigint> {
    if (index < 0 || index >= this.data.length) {
      throw new RangeError(`Index ${index} out of bounds for length ${this.data.length}`);
    }

    const byteIndex = Math.floor(index / 8);
    const bitMask = 1 << (index % 8);
    const offset = this.arrayOffset + BigInt(index) * BigInt(this.itemSize);

    if ((this.maskBitmap[byteIndex] & bitMask) === 0) {
      let fetchPromise = this.fetchIndexPromises.get(index);
      if (!fetchPromise) {
        fetchPromise = this.source
          .fetch([
            {
              offset,
              length: this.itemSize,
            },
          ])
          .then((data) => {
            const dataSlice = new DataSlice(data[0], offset, this.littleEndian, this.bigTiff);
            const value = readSingleValue(dataSlice, this.fieldType, offset);

            if (this.data instanceof BigUint64Array || this.data instanceof BigInt64Array) {
              this.data[index] = value as bigint;
            } else {
              this.data[index] = value as number;
            }
            this.maskBitmap[byteIndex] |= bitMask;
            this.fetchIndexPromises.delete(index);
            return value;
          });
        this.fetchIndexPromises.set(index, fetchPromise);
      }
      return fetchPromise;
    }
    return this.data[index];
  }
}

export class ImageFileDirectory {
  readonly actualizedFields: Map<number, unknown>;
  readonly deferredFields: Map<number, () => Promise<unknown>>;
  private readonly deferredFieldsBeingResolved: Map<number, Promise<unknown>>;
  readonly deferredArrays: Map<number, DeferredArray>;
  readonly nextIFDByteOffset: bigint;

  constructor(
    actualizedFields: Map<number, unknown>,
    deferredFields: Map<number, () => Promise<unknown>>,
    deferredArrays: Map<number, DeferredArray>,
    nextIFDByteOffset: bigint,
  ) {
    this.actualizedFields = actualizedFields;
    this.deferredFields = deferredFields;
    this.deferredFieldsBeingResolved = new Map();
    this.deferredArrays = deferredArrays;
    this.nextIFDByteOffset = nextIFDByteOffset;
  }

  hasTag(tagIdentifier: TagName | number | string): boolean {
    const tag = resolveTag(tagIdentifier);
    return (
      this.actualizedFields.has(tag) || this.deferredFields.has(tag) || this.deferredArrays.has(tag)
    );
  }

  // biome-ignore lint/suspicious/noExplicitAny: dynamic TIFF tag value dispatch
  getValue<T extends EagerTagName | EagerTag = any>(
    tagIdentifier: T,
  ): T extends TagName ? TagValue<T> | undefined : unknown;
  // biome-ignore lint/suspicious/noExplicitAny: dynamic TIFF tag value dispatch
  getValue(tagIdentifier: number | string): any;
  getValue(tagIdentifier: number | string): unknown {
    const tag = resolveTag(tagIdentifier);

    if (this.deferredFields.has(tag) || this.deferredArrays.has(tag)) {
      const tagDef = tagDefinitions[tag];
      const tagName = tagDef?.name ?? `Tag${tag}`;
      throw new Error(
        `Field '${tagName}' (${tag}) is deferred. Use loadValue() to load it asynchronously.`,
      );
    }

    if (!this.actualizedFields.has(tag)) {
      return undefined;
    }

    return this.actualizedFields.get(tag);
  }

  // biome-ignore lint/suspicious/noExplicitAny: dynamic TIFF tag value dispatch
  async loadValue<T extends TagName = any>(tagIdentifier: T): Promise<TagValue<T> | undefined>;
  // biome-ignore lint/suspicious/noExplicitAny: dynamic TIFF tag value dispatch
  async loadValue(tagIdentifier: number | string): Promise<any>;
  async loadValue(tagIdentifier: number | string): Promise<unknown> {
    const tag = resolveTag(tagIdentifier);
    if (this.actualizedFields.has(tag)) {
      return this.actualizedFields.get(tag);
    }
    const resolving = this.deferredFieldsBeingResolved.get(tag);
    if (resolving) {
      return resolving;
    }
    const loaderFn = this.deferredFields.get(tag);
    if (loaderFn) {
      this.deferredFields.delete(tag);

      const valuePromise = (async () => {
        try {
          const value = await loaderFn();
          this.actualizedFields.set(tag, value);
          return value;
        } finally {
          this.deferredFieldsBeingResolved.delete(tag);
        }
      })();

      this.deferredFieldsBeingResolved.set(tag, valuePromise);
      return valuePromise;
    }

    const deferredArray = this.deferredArrays.get(tag);
    if (deferredArray) {
      return deferredArray.loadAll();
    }

    return undefined;
  }

  async loadValueIndexed(
    tagIdentifier: number | string,
    index: number,
  ): Promise<number | string | bigint | undefined> {
    const tag = resolveTag(tagIdentifier);
    if (this.actualizedFields.has(tag)) {
      const value = this.actualizedFields.get(tag) as ArrayLike<number | string | bigint>;
      return value[index];
    }
    const deferredArray = this.deferredArrays.get(tag);
    if (deferredArray) {
      return deferredArray.get(index);
    }
    if (this.hasTag(tag)) {
      const value = await this.loadValue(tag);
      if (value && typeof value !== 'number' && typeof value !== 'bigint') {
        return (value as ArrayLike<number | string | bigint>)[index];
      }
    }
    return undefined;
  }

  parseGeoKeyDirectory(): Partial<Record<GeoKeyName, unknown>> | null {
    const rawGeoKeyDirectory = this.getValue('GeoKeyDirectory') as Uint16Array | undefined;
    if (!rawGeoKeyDirectory) {
      return null;
    }

    const geoKeyDirectory: Partial<Record<GeoKeyName, unknown>> = {};
    const geoKeyLookup = geoKeyNames as Record<number, GeoKeyName>;

    for (let i = 4; i <= rawGeoKeyDirectory[3] * 4; i += 4) {
      const key = geoKeyLookup[rawGeoKeyDirectory[i]];
      const location = (rawGeoKeyDirectory[i + 1] as EagerTag) || null;
      const count = rawGeoKeyDirectory[i + 2];
      const offset = rawGeoKeyDirectory[i + 3];

      let value: unknown = null;
      if (!location) {
        value = offset;
      } else {
        value = this.getValue(location);
        if (typeof value === 'undefined' || value === null) {
          throw new Error(`Could not get value of geoKey '${key}'.`);
        }
        if (typeof value === 'string') {
          value = value.substring(offset, offset + count - 1);
        } else if (ArrayBuffer.isView(value) && 'subarray' in value) {
          const sub = (value as Uint8Array).subarray(offset, offset + count);
          value = count === 1 ? sub[0] : sub;
        }
      }
      geoKeyDirectory[key] = value;
    }
    return geoKeyDirectory;
  }

  toObject(): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    for (const [tag, value] of this.actualizedFields.entries()) {
      const tagDefinition = tagDefinitions[tag];
      const tagName = tagDefinition ? tagDefinition.name : `Tag${tag}`;
      obj[tagName] = value;
    }
    return obj;
  }
}

export class ImageFileDirectoryParser {
  readonly source: BaseSource;
  readonly littleEndian: boolean;
  readonly bigTiff: boolean;
  readonly eager: boolean;

  constructor(source: BaseSource, littleEndian: boolean, bigTiff: boolean, eager = false) {
    this.source = source;
    this.littleEndian = littleEndian;
    this.bigTiff = bigTiff;
    this.eager = eager;
  }

  async getSlice(offset: bigint | number, length?: number): Promise<DataSlice> {
    const startOffset = toBigInt(offset);
    const fallbackLength = this.bigTiff ? 4048 : 1024;
    const buffers = await this.source.fetch([
      {
        offset: startOffset,
        length: length !== undefined ? length : fallbackLength,
      },
    ]);
    return new DataSlice(buffers[0], startOffset, this.littleEndian, this.bigTiff);
  }

  async parseFileDirectoryAt(offset: bigint | number): Promise<ImageFileDirectory> {
    const startOffset = toBigInt(offset);
    const entrySize = this.bigTiff ? 20 : 12;
    const entrySizeBig = BigInt(entrySize);
    const offsetSize = this.bigTiff ? 8 : 2;
    const offsetSizeBig = BigInt(offsetSize);

    let dataSlice = await this.getSlice(startOffset);
    const numDirEntries = this.bigTiff
      ? safeNumber(dataSlice.readUint64(startOffset))
      : dataSlice.readUint16(startOffset);

    const byteSize = numDirEntries * (entrySize + (this.bigTiff ? 16 : 6));
    if (!dataSlice.covers(startOffset, byteSize)) {
      dataSlice = await this.getSlice(startOffset, byteSize);
    }

    const actualizedFields = new Map<number, unknown>();
    const deferredFields = new Map<number, () => Promise<unknown>>();
    const deferredArrays = new Map<number, DeferredArray>();

    let i = startOffset + offsetSizeBig;
    for (let entryCount = 0; entryCount < numDirEntries; i += entrySizeBig, ++entryCount) {
      const fieldTag = dataSlice.readUint16(i);
      const fieldType = dataSlice.readUint16(i + 2n) as FieldType;
      const typeCount = this.bigTiff
        ? safeNumber(dataSlice.readUint64(i + 4n))
        : dataSlice.readUint32(i + 4n);

      let fieldValues: unknown = null;
      let deferredFieldValues: (() => Promise<unknown>) | null = null;
      let deferredArray: DeferredArray | null = null;

      const fieldTypeLength = getFieldTypeSize(fieldType);
      const valueOffset = i + (this.bigTiff ? 12n : 8n);
      const isArray = tagDefinitions[fieldTag]?.isArray ?? false;
      const eager = tagDefinitions[fieldTag]?.eager || this.eager;

      if (fieldTypeLength * typeCount <= (this.bigTiff ? 8 : 4)) {
        fieldValues = getValues(
          getArrayForSamples(fieldType, typeCount),
          dataSlice,
          fieldType,
          typeCount,
          valueOffset,
          isArray,
        );
      } else {
        const actualOffset = dataSlice.readOffset(valueOffset);
        const length = fieldTypeLength * typeCount;

        if (dataSlice.covers(actualOffset, length)) {
          fieldValues = getValues(
            getArrayForSamples(fieldType, typeCount),
            dataSlice,
            fieldType,
            typeCount,
            actualOffset,
            isArray,
          );
        } else if (eager) {
          const fieldDataSlice = await this.getSlice(actualOffset, length);
          fieldValues = getValues(
            getArrayForSamples(fieldType, typeCount),
            fieldDataSlice,
            fieldType,
            typeCount,
            actualOffset,
            isArray,
          );
        } else if (isArray) {
          deferredArray = new DeferredArray(
            this.source,
            actualOffset,
            this.littleEndian,
            this.bigTiff,
            fieldType,
            typeCount,
          );
        } else {
          deferredFieldValues = async () => {
            const fieldDataSlice = await this.getSlice(actualOffset, length);
            return getValues(
              getArrayForSamples(fieldType, typeCount),
              fieldDataSlice,
              fieldType,
              typeCount,
              actualOffset,
              isArray,
            );
          };
        }
      }

      if (fieldValues !== null) {
        actualizedFields.set(fieldTag, fieldValues);
      } else if (deferredFieldValues !== null) {
        deferredFields.set(fieldTag, deferredFieldValues);
      } else if (deferredArray !== null) {
        deferredArrays.set(fieldTag, deferredArray);
      }
    }

    const nextIFDByteOffset = dataSlice.readOffset(
      startOffset + offsetSizeBig + entrySizeBig * BigInt(numDirEntries),
    );

    return new ImageFileDirectory(
      actualizedFields,
      deferredFields,
      deferredArrays,
      nextIFDByteOffset,
    );
  }
}
