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

const utf8Decoder = new TextDecoder('utf-8');

function decodeAsciiBytes(bytes: Uint8Array): string {
  const end = bytes.length > 0 && bytes[bytes.length - 1] === 0 ? bytes.length - 1 : bytes.length;
  return utf8Decoder.decode(bytes.subarray(0, end));
}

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

function readSingleValueLocal(
  dv: DataView,
  fieldType: FieldType,
  localOffset: number,
  littleEndian: boolean,
): number | bigint {
  switch (fieldType) {
    case fieldTypes.BYTE:
    case fieldTypes.ASCII:
    case fieldTypes.UNDEFINED:
      return dv.getUint8(localOffset);
    case fieldTypes.SBYTE:
      return dv.getInt8(localOffset);
    case fieldTypes.SHORT:
      return dv.getUint16(localOffset, littleEndian);
    case fieldTypes.SSHORT:
      return dv.getInt16(localOffset, littleEndian);
    case fieldTypes.LONG:
    case fieldTypes.IFD:
    case fieldTypes.RATIONAL:
      return dv.getUint32(localOffset, littleEndian);
    case fieldTypes.SLONG:
    case fieldTypes.SRATIONAL:
      return dv.getInt32(localOffset, littleEndian);
    case fieldTypes.LONG8:
    case fieldTypes.IFD8:
      return dv.getBigUint64(localOffset, littleEndian);
    case fieldTypes.SLONG8:
      return dv.getBigInt64(localOffset, littleEndian);
    case fieldTypes.FLOAT:
      return dv.getFloat32(localOffset, littleEndian);
    case fieldTypes.DOUBLE:
      return dv.getFloat64(localOffset, littleEndian);
    default:
      throw new RangeError(`Invalid field type: ${fieldType}`);
  }
}

function getValuesLocal(
  outValues: TypedArray | null,
  dv: DataView,
  littleEndian: boolean,
  fieldType: FieldType,
  count: number,
  localOffset: number,
  isArray: true,
): TypedArray;
function getValuesLocal(
  outValues: TypedArray | null,
  dv: DataView,
  littleEndian: boolean,
  fieldType: FieldType,
  count: number,
  localOffset: number,
  isArray?: boolean,
): FieldReadResult;
function getValuesLocal(
  outValues: TypedArray | null,
  dv: DataView,
  littleEndian: boolean,
  fieldType: FieldType,
  count: number,
  localOffset: number,
  isArray = false,
): FieldReadResult {
  if (fieldType === fieldTypes.ASCII && outValues === null) {
    return decodeAsciiBytes(new Uint8Array(dv.buffer, dv.byteOffset + localOffset, count));
  }

  const isRational = fieldType === fieldTypes.RATIONAL || fieldType === fieldTypes.SRATIONAL;
  if (
    count === 1 &&
    !isArray &&
    !isRational &&
    fieldType !== fieldTypes.ASCII &&
    outValues === null
  ) {
    return readSingleValueLocal(dv, fieldType, localOffset, littleEndian);
  }

  const values = outValues ?? getArrayForSamples(fieldType, count);
  switch (fieldType) {
    case fieldTypes.BYTE:
    case fieldTypes.ASCII:
    case fieldTypes.UNDEFINED: {
      const out = values as Uint8Array;
      out.set(new Uint8Array(dv.buffer, dv.byteOffset + localOffset, count));
      break;
    }
    case fieldTypes.SBYTE: {
      const out = values as Int8Array;
      out.set(new Int8Array(dv.buffer, dv.byteOffset + localOffset, count));
      break;
    }
    case fieldTypes.SHORT: {
      const out = values as Uint16Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 2) {
        out[i] = dv.getUint16(off, littleEndian);
      }
      break;
    }
    case fieldTypes.SSHORT: {
      const out = values as Int16Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 2) {
        out[i] = dv.getInt16(off, littleEndian);
      }
      break;
    }
    case fieldTypes.LONG:
    case fieldTypes.IFD: {
      const out = values as Uint32Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 4) {
        out[i] = dv.getUint32(off, littleEndian);
      }
      break;
    }
    case fieldTypes.SLONG: {
      const out = values as Int32Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 4) {
        out[i] = dv.getInt32(off, littleEndian);
      }
      break;
    }
    case fieldTypes.LONG8:
    case fieldTypes.IFD8: {
      const out = values as BigUint64Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 8) {
        out[i] = dv.getBigUint64(off, littleEndian);
      }
      break;
    }
    case fieldTypes.SLONG8: {
      const out = values as BigInt64Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 8) {
        out[i] = dv.getBigInt64(off, littleEndian);
      }
      break;
    }
    case fieldTypes.RATIONAL: {
      const out = values as Uint32Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 8) {
        out[i * 2] = dv.getUint32(off, littleEndian);
        out[i * 2 + 1] = dv.getUint32(off + 4, littleEndian);
      }
      break;
    }
    case fieldTypes.SRATIONAL: {
      const out = values as Int32Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 8) {
        out[i * 2] = dv.getInt32(off, littleEndian);
        out[i * 2 + 1] = dv.getInt32(off + 4, littleEndian);
      }
      break;
    }
    case fieldTypes.FLOAT: {
      const out = values as Float32Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 4) {
        out[i] = dv.getFloat32(off, littleEndian);
      }
      break;
    }
    case fieldTypes.DOUBLE: {
      const out = values as Float64Array;
      for (let i = 0, off = localOffset; i < count; ++i, off += 8) {
        out[i] = dv.getFloat64(off, littleEndian);
      }
      break;
    }
    default:
      throw new RangeError(`Invalid field type: ${fieldType}`);
  }

  if (fieldType === fieldTypes.ASCII) {
    return decodeAsciiBytes(values as Uint8Array);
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
          const dv = new DataView(data[0]);
          const result = getValuesLocal(
            this.data,
            dv,
            this.littleEndian,
            this.fieldType,
            this.length,
            0,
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
            const value = readSingleValueLocal(
              new DataView(data[0]),
              this.fieldType,
              0,
              this.littleEndian,
            );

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
    const offsetSize = this.bigTiff ? 8 : 2;
    const inlineByteLimit = this.bigTiff ? 8 : 4;
    const valueOffsetDelta = this.bigTiff ? 12 : 8;
    const littleEndian = this.littleEndian;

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

    const dv = dataSlice.dataView;
    const sliceOffset = dataSlice.sliceOffset;
    const sliceTop = dataSlice.sliceTop;
    const startLocal = Number(startOffset - sliceOffset);

    let localPos = startLocal + offsetSize;
    for (let entryCount = 0; entryCount < numDirEntries; localPos += entrySize, ++entryCount) {
      const fieldTag = dv.getUint16(localPos, littleEndian);
      const fieldType = dv.getUint16(localPos + 2, littleEndian) as FieldType;
      const typeCount = this.bigTiff
        ? safeNumber(dv.getBigUint64(localPos + 4, littleEndian))
        : dv.getUint32(localPos + 4, littleEndian);

      let fieldValues: unknown = null;
      let deferredFieldValues: (() => Promise<unknown>) | null = null;
      let deferredArray: DeferredArray | null = null;

      const fieldTypeLength = getFieldTypeSize(fieldType);
      const valueLocalOffset = localPos + valueOffsetDelta;
      const tagDef = tagDefinitions[fieldTag];
      const isArray = tagDef?.isArray ?? false;
      const eager = tagDef?.eager || this.eager;

      if (fieldTypeLength * typeCount <= inlineByteLimit) {
        fieldValues = getValuesLocal(
          null,
          dv,
          littleEndian,
          fieldType,
          typeCount,
          valueLocalOffset,
          isArray,
        );
      } else {
        const actualOffset = this.bigTiff
          ? dv.getBigUint64(valueLocalOffset, littleEndian)
          : BigInt(dv.getUint32(valueLocalOffset, littleEndian));
        const length = fieldTypeLength * typeCount;

        if (sliceOffset <= actualOffset && sliceTop >= actualOffset + BigInt(length)) {
          fieldValues = getValuesLocal(
            null,
            dv,
            littleEndian,
            fieldType,
            typeCount,
            Number(actualOffset - sliceOffset),
            isArray,
          );
        } else if (eager) {
          const fieldDataSlice = await this.getSlice(actualOffset, length);
          fieldValues = getValuesLocal(
            null,
            fieldDataSlice.dataView,
            littleEndian,
            fieldType,
            typeCount,
            Number(actualOffset - fieldDataSlice.sliceOffset),
            isArray,
          );
        } else if (isArray) {
          deferredArray = new DeferredArray(
            this.source,
            actualOffset,
            littleEndian,
            this.bigTiff,
            fieldType,
            typeCount,
          );
        } else {
          deferredFieldValues = async () => {
            const fieldDataSlice = await this.getSlice(actualOffset, length);
            return getValuesLocal(
              null,
              fieldDataSlice.dataView,
              littleEndian,
              fieldType,
              typeCount,
              Number(actualOffset - fieldDataSlice.sliceOffset),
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

    const nextIfdLocal = startLocal + offsetSize + entrySize * numDirEntries;
    const nextIFDByteOffset = this.bigTiff
      ? dv.getBigUint64(nextIfdLocal, littleEndian)
      : BigInt(dv.getUint32(nextIfdLocal, littleEndian));

    return new ImageFileDirectory(
      actualizedFields,
      deferredFields,
      deferredArrays,
      nextIFDByteOffset,
    );
  }
}
