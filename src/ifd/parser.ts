import DataSlice from '../binary/dataslice.js';
import { safeNumber, toBigInt } from '../binary/utils.js';
import { type FieldType, getFieldTypeSize, tagDefinitions } from '../globals.js';
import type { BaseSource } from '../source/basesource.js';
import { DeferredArray } from './deferred-array.js';
import { ImageFileDirectory } from './directory.js';
import { readFieldValues } from './field-reader.js';

/**
 * Binary parser for Classic TIFF (32-bit offsets) and BigTIFF (64-bit offsets)
 * Image File Directories.
 */
export class ImageFileDirectoryParser {
  readonly source: BaseSource;
  readonly littleEndian: boolean;
  readonly bigTiff: boolean;
  readonly eager: boolean;

  /**
   * Creates an IFD parser for a given data source and TIFF header configuration.
   *
   * @param source - Underlying byte-range source.
   * @param littleEndian - `true` for little-endian (`II`), `false` for big-endian (`MM`).
   * @param bigTiff - `true` for BigTIFF, `false` for Classic TIFF.
   * @param eager - When `true`, all out-of-line tag values are loaded immediately instead of lazily.
   */
  constructor(source: BaseSource, littleEndian: boolean, bigTiff: boolean, eager = false) {
    this.source = source;
    this.littleEndian = littleEndian;
    this.bigTiff = bigTiff;
    this.eager = eager;
  }

  /**
   * Fetches a byte slice starting at `offset` wrapped in a {@link DataSlice}.
   *
   * @param offset - Absolute byte offset in the source.
   * @param length - Optional byte count (defaults to 4048 for BigTIFF, 1024 for Classic TIFF).
   * @param signal - Optional abort signal.
   */
  async getSlice(
    offset: bigint | number,
    length?: number,
    signal?: AbortSignal,
  ): Promise<DataSlice> {
    const startOffset = toBigInt(offset);
    const sliceLength = length ?? (this.bigTiff ? 4048 : 1024);
    const [buffer] = await this.source.fetch(
      [{ offset: startOffset, length: sliceLength }],
      signal,
    );
    return new DataSlice(buffer, startOffset, this.littleEndian, this.bigTiff);
  }

  /**
   * Parses a single IFD starting at the given absolute byte offset.
   *
   * @param offset - Absolute file byte offset of the IFD entry count.
   * @param signal - Optional abort signal.
   * @returns Parsed {@link ImageFileDirectory}.
   */
  async parseFileDirectoryAt(
    offset: bigint | number,
    signal?: AbortSignal,
  ): Promise<ImageFileDirectory> {
    const startOffset = toBigInt(offset);
    const { bigTiff, littleEndian } = this;
    const entrySize = bigTiff ? 20 : 12;
    const countSize = bigTiff ? 8 : 2;
    const inlineByteLimit = bigTiff ? 8 : 4;
    const valueOffsetDelta = bigTiff ? 12 : 8;

    let dataSlice = await this.getSlice(startOffset, undefined, signal);
    const numDirEntries = bigTiff
      ? safeNumber(dataSlice.readUint64(startOffset))
      : dataSlice.readUint16(startOffset);

    const byteSize = numDirEntries * (entrySize + (bigTiff ? 16 : 6));
    if (!dataSlice.covers(startOffset, byteSize)) {
      dataSlice = await this.getSlice(startOffset, byteSize, signal);
    }

    const actualizedFields = new Map<number, unknown>();
    const deferredFields = new Map<number, (signal?: AbortSignal) => Promise<unknown>>();
    const deferredArrays = new Map<number, DeferredArray>();

    const dv = dataSlice.dataView;
    const { sliceOffset, sliceTop } = dataSlice;
    const startLocal = Number(startOffset - sliceOffset);

    let localPos = startLocal + countSize;
    for (let entryIndex = 0; entryIndex < numDirEntries; localPos += entrySize, ++entryIndex) {
      const fieldTag = dv.getUint16(localPos, littleEndian);
      const fieldType = dv.getUint16(localPos + 2, littleEndian) as FieldType;
      const typeCount = bigTiff
        ? safeNumber(dv.getBigUint64(localPos + 4, littleEndian))
        : dv.getUint32(localPos + 4, littleEndian);

      const byteLength = getFieldTypeSize(fieldType) * typeCount;
      const valueLocalOffset = localPos + valueOffsetDelta;
      const tagDef = tagDefinitions[fieldTag];
      const isArray = tagDef?.isArray ?? false;
      const eager = tagDef?.eager || this.eager;

      if (byteLength <= inlineByteLimit) {
        actualizedFields.set(
          fieldTag,
          readFieldValues(null, dv, littleEndian, fieldType, typeCount, valueLocalOffset, isArray),
        );
        continue;
      }

      const actualOffset = bigTiff
        ? dv.getBigUint64(valueLocalOffset, littleEndian)
        : BigInt(dv.getUint32(valueLocalOffset, littleEndian));

      if (sliceOffset <= actualOffset && sliceTop >= actualOffset + BigInt(byteLength)) {
        actualizedFields.set(
          fieldTag,
          readFieldValues(
            null,
            dv,
            littleEndian,
            fieldType,
            typeCount,
            Number(actualOffset - sliceOffset),
            isArray,
          ),
        );
      } else if (eager) {
        const fieldSlice = await this.getSlice(actualOffset, byteLength, signal);
        actualizedFields.set(
          fieldTag,
          readFieldValues(
            null,
            fieldSlice.dataView,
            littleEndian,
            fieldType,
            typeCount,
            Number(actualOffset - fieldSlice.sliceOffset),
            isArray,
          ),
        );
      } else if (isArray) {
        deferredArrays.set(
          fieldTag,
          new DeferredArray(this.source, actualOffset, littleEndian, bigTiff, fieldType, typeCount),
        );
      } else {
        deferredFields.set(fieldTag, async (loadSignal?: AbortSignal) => {
          const fieldSlice = await this.getSlice(actualOffset, byteLength, loadSignal);
          return readFieldValues(
            null,
            fieldSlice.dataView,
            littleEndian,
            fieldType,
            typeCount,
            Number(actualOffset - fieldSlice.sliceOffset),
            isArray,
          );
        });
      }
    }

    const nextIfdLocal = startLocal + countSize + entrySize * numDirEntries;
    const nextIFDByteOffset = bigTiff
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
