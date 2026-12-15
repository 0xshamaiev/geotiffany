import DataSlice from '../binary/dataslice.js';
import DataView64 from '../binary/dataview64.js';
import { AbortError, toBigInt } from '../binary/utils.js';
import type { ImageFileDirectory } from '../ifd/directory.js';
import { ImageFileDirectoryParser } from '../ifd/parser.js';
import GeoTIFFImage from '../image/image.js';
import type { BaseSource } from '../source/basesource.js';
import { GeoTIFFBase } from './base.js';

const utf8Decoder = new TextDecoder('utf-8');

function readAscii(dataSlice: DataSlice, count: number, offset: bigint): string {
  const localOffset = Number(offset - dataSlice.sliceOffset);
  const { dataView } = dataSlice;
  return utf8Decoder.decode(
    new Uint8Array(dataView.buffer, dataView.byteOffset + localOffset, count),
  );
}

/**
 * Error thrown when requesting an IFD or image index beyond the end of a TIFF's IFD chain.
 */
export class GeoTIFFImageIndexError extends Error {
  /** Requested out-of-range zero-based image index. */
  readonly index: number;

  constructor(index: number) {
    super(`No image at index ${index}`);
    this.index = index;
  }
}

/**
 * Configuration options for {@link GeoTIFF}.
 */
export interface GeoTIFFOptions {
  /**
   * When `true`, caches instantiated {@link GeoTIFFImage} objects and decoded tile/strip buffers
   * in memory.
   *
   * @defaultValue `false`
   */
  cache?: boolean;
}

/**
 * Reader for a single TIFF or BigTIFF file backed by a {@link BaseSource}.
 *
 * @remarks
 * Implements `AsyncDisposable` (`await using`) so underlying resources such as
 * Node.js file descriptors are automatically released when leaving scope.
 */
export class GeoTIFF extends GeoTIFFBase {
  /** Underlying byte-range data source. */
  readonly source: BaseSource;
  /** IFD parser configured for this file's endianness and TIFF/BigTIFF header. */
  readonly parser: ImageFileDirectoryParser;
  /** `true` for little-endian (`II`), `false` for big-endian (`MM`). */
  readonly littleEndian: boolean;
  /** `true` for BigTIFF (magic `43`), `false` for Classic TIFF (magic `42`). */
  readonly bigTiff: boolean;
  /** Byte offset of the first IFD (image index 0). */
  readonly firstIFDOffset: bigint;
  /** Whether image instances and decoded tiles are cached in memory. */
  readonly cache: boolean;
  /** Memoized IFD parsing promises indexed by zero-based IFD number. */
  readonly ifdRequests: Array<Promise<ImageFileDirectory> | undefined> = [];
  /** Set of visited IFD byte offsets used to detect cyclic IFD chains. */
  readonly visitedIFDOffsets: Set<bigint>;

  private readonly imageCache = new Map<number, GeoTIFFImage>();
  private ghostValues: Record<string, string> | null = null;

  constructor(
    source: BaseSource,
    littleEndian: boolean,
    bigTiff: boolean,
    firstIFDOffset: bigint | number,
    options: GeoTIFFOptions = {},
  ) {
    super();
    this.source = source;
    this.parser = new ImageFileDirectoryParser(source, littleEndian, bigTiff, false);
    this.littleEndian = littleEndian;
    this.bigTiff = bigTiff;
    this.firstIFDOffset = toBigInt(firstIFDOffset);
    this.cache = options.cache || false;
    this.visitedIFDOffsets = new Set([this.firstIFDOffset]);
  }

  /**
   * Fetches a byte range from {@link source} wrapped in a {@link DataSlice}.
   *
   * @param offset - Absolute byte offset in the file.
   * @param size - Optional byte length (defaults to 4048 for BigTIFF, 1024 for Classic TIFF).
   * @param signal - Optional abort signal.
   */
  async getSlice(offset: bigint | number, size?: number, signal?: AbortSignal): Promise<DataSlice> {
    const startOffset = toBigInt(offset);
    const sliceLength = size ?? (this.bigTiff ? 4048 : 1024);
    const [buffer] = await this.source.fetch(
      [{ offset: startOffset, length: sliceLength }],
      signal,
    );
    return new DataSlice(buffer, startOffset, this.littleEndian, this.bigTiff);
  }

  /**
   * Parses and caches the {@link ImageFileDirectory} at zero-based position `index`
   * by walking the TIFF IFD linked list.
   *
   * @param index - Zero-based IFD index.
   * @param signal - Optional abort signal.
   * @throws {@link GeoTIFFImageIndexError} If `index` exceeds the number of IFDs in the file.
   * @throws {@link Error} If a cyclic IFD chain is detected.
   */
  async requestIFD(index: number, signal?: AbortSignal): Promise<ImageFileDirectory> {
    if (signal?.aborted) {
      throw new AbortError('Request aborted');
    }
    const existing = this.ifdRequests[index];
    if (existing) {
      return existing;
    }

    if (index === 0) {
      let req!: Promise<ImageFileDirectory>;
      req = (async () => {
        try {
          return await this.parser.parseFileDirectoryAt(this.firstIFDOffset, signal);
        } catch (err) {
          if (this.ifdRequests[index] === req) {
            this.ifdRequests[index] = undefined;
          }
          throw err;
        }
      })();
      this.ifdRequests[index] = req;
      return req;
    }

    if (!this.ifdRequests[index - 1]) {
      try {
        this.ifdRequests[index - 1] = this.requestIFD(index - 1, signal);
      } catch (e) {
        if (e instanceof GeoTIFFImageIndexError) {
          throw new GeoTIFFImageIndexError(index);
        }
        throw e;
      }
    }

    let req!: Promise<ImageFileDirectory>;
    req = (async () => {
      let addedOffset: bigint | null = null;
      try {
        const previousPromise = this.ifdRequests[index - 1];
        if (!previousPromise) {
          throw new Error('Previous IFD request missing');
        }
        const { nextIFDByteOffset } = await previousPromise;
        if (nextIFDByteOffset === 0n) {
          throw new GeoTIFFImageIndexError(index);
        }
        if (this.visitedIFDOffsets.has(nextIFDByteOffset)) {
          throw new Error(`Invalid TIFF: cyclic IFD chain at byte offset ${nextIFDByteOffset}`);
        }
        this.visitedIFDOffsets.add(nextIFDByteOffset);
        addedOffset = nextIFDByteOffset;
        return await this.parser.parseFileDirectoryAt(nextIFDByteOffset, signal);
      } catch (err) {
        if (addedOffset !== null) {
          this.visitedIFDOffsets.delete(addedOffset);
        }
        if (!(err instanceof GeoTIFFImageIndexError) && this.ifdRequests[index] === req) {
          this.ifdRequests[index] = undefined;
        }
        throw err;
      }
    })();
    this.ifdRequests[index] = req;
    return req;
  }

  /**
   * Returns the {@link GeoTIFFImage} at zero-based IFD position `index`.
   *
   * @param index - Zero-based image index.
   * @param signal - Optional abort signal.
   * @defaultValue `0`
   */
  override async getImage(index = 0, signal?: AbortSignal): Promise<GeoTIFFImage> {
    if (signal?.aborted) {
      throw new AbortError('Request aborted');
    }
    if (this.cache) {
      const cached = this.imageCache.get(index);
      if (cached) {
        return cached;
      }
    }
    const image = new GeoTIFFImage(
      await this.requestIFD(index, signal),
      this.littleEndian,
      this.cache,
      this.source,
    );
    if (this.cache) {
      this.imageCache.set(index, image);
    }
    return image;
  }

  /**
   * Walks the IFD chain and returns the total number of images in the file.
   *
   * @param signal - Optional abort signal.
   */
  override async getImageCount(signal?: AbortSignal): Promise<number> {
    let index = 0;
    while (true) {
      try {
        await this.requestIFD(index, signal);
        ++index;
      } catch (e) {
        if (e instanceof GeoTIFFImageIndexError) {
          return index;
        }
        throw e;
      }
    }
  }

  /**
   * Parses GDAL structural ghost header metadata (present in Cloud-Optimized GeoTIFFs)
   * stored immediately after the TIFF/BigTIFF header.
   *
   * @returns Key-value map of GDAL ghost header entries, or `null` if absent.
   */
  async getGhostValues(): Promise<Record<string, string> | null> {
    if (this.ghostValues !== null) {
      return this.ghostValues;
    }
    const offset = this.bigTiff ? 16n : 8n;
    const detectionString = 'GDAL_STRUCTURAL_METADATA_SIZE=';
    const heuristicAreaSize = detectionString.length + 100;
    let slice = await this.getSlice(offset, heuristicAreaSize);

    if (detectionString === readAscii(slice, detectionString.length, offset)) {
      const valuesString = readAscii(slice, heuristicAreaSize, offset);
      const firstLine = valuesString.split('\n')[0];
      const metadataSize = Number(firstLine.split('=')[1].split(' ')[0]) + firstLine.length;
      if (metadataSize > heuristicAreaSize) {
        slice = await this.getSlice(offset, metadataSize);
      }
      const ghostValues: Record<string, string> = {};
      for (const line of readAscii(slice, metadataSize, offset).split('\n')) {
        if (line.length > 0) {
          const [key, value] = line.split('=');
          ghostValues[key] = value;
        }
      }
      this.ghostValues = ghostValues;
    }
    return this.ghostValues;
  }

  /**
   * Parses the TIFF/BigTIFF file header from `source` and constructs a {@link GeoTIFF} reader.
   *
   * @param source - Byte-range source to read from.
   * @param options - Optional {@link GeoTIFFOptions}.
   * @param signal - Optional abort signal.
   * @throws {@link TypeError} If the byte order mark or magic number is invalid.
   * @throws {@link Error} If a BigTIFF declares an unsupported offset byte size.
   */
  static async fromSource(
    source: BaseSource,
    options?: GeoTIFFOptions,
    signal?: AbortSignal,
  ): Promise<GeoTIFF> {
    const [headerData] = await source.fetch([{ offset: 0n, length: 1024 }], signal);
    const dataView = new DataView64(headerData);

    const bom = dataView.getUint16(0, false);
    let littleEndian: boolean;
    if (bom === 0x4949) {
      littleEndian = true;
    } else if (bom === 0x4d4d) {
      littleEndian = false;
    } else {
      throw new TypeError('Invalid byte order value.');
    }

    const magicNumber = dataView.getUint16(2, littleEndian);
    let bigTiff: boolean;
    if (magicNumber === 42) {
      bigTiff = false;
    } else if (magicNumber === 43) {
      bigTiff = true;
      if (dataView.getUint16(4, littleEndian) !== 8) {
        throw new Error('Unsupported offset byte-size.');
      }
    } else {
      throw new TypeError('Invalid magic number.');
    }

    const firstIFDOffset = bigTiff
      ? dataView.getUint64(8, littleEndian)
      : BigInt(dataView.getUint32(4, littleEndian));
    return new GeoTIFF(source, littleEndian, bigTiff, firstIFDOffset, options);
  }

  /**
   * Closes the underlying {@link source} if it supports closing.
   *
   * @returns The close promise from the source, or `false` if no `close` method exists.
   */
  close(): Promise<void> | false {
    return typeof this.source.close === 'function' ? this.source.close() : false;
  }

  /** Automatically closes the underlying source when used with `await using`. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}

export default GeoTIFF;
