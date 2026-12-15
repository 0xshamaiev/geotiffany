import { makeFileSource } from '#file-source';
import BaseDecoder, { type BaseDecoderParameters } from './compression/basedecoder.js';
import { addDecoder, getDecoder } from './compression/index.js';
import DataSlice from './dataslice.js';
import DataView64 from './dataview64.js';
import * as globals from './globals.js';
import { registerTag } from './globals.js';
import GeoTIFFImage, {
  type ReadRastersOptions,
  type ReadRGBOptions,
  type TiePoint,
  type TypedArrayArrayWithDimensions,
} from './image.js';
import { ImageFileDirectory, ImageFileDirectoryParser } from './imagefiledirectory.js';
import { setLogger } from './logging.js';
import Pool, { setWorkerFactory } from './pool.js';
import * as rgb from './rgb.js';
import { makeBufferSource } from './source/arraybuffer.js';
import { BaseSource } from './source/basesource.js';
import { BlockedSource, type BlockedSourceOptions } from './source/blockedsource.js';
import { BaseClient, BaseResponse, type ClientRequestOptions } from './source/client/base.js';
import { makeBlobSource, makeFileReaderSource } from './source/filereader.js';
import {
  makeCustomSource,
  makeFetchSource,
  makeRemoteSource,
  type RemoteSourceOptions,
  type SourceOptions,
} from './source/remote.js';
import type {
  BigIntTypedArray,
  NumericTypedArray,
  NumericTypedArrayWithDimensions,
  ReadRasterResult,
  Slice,
  SliceWithData,
  TypedArray,
  TypedArrayWithDimensions,
} from './types.js';
import { AbortError, toBigInt } from './utils.js';
import type { DecoderWorker, WorkerFactory, WorkerLike } from './worker/types.js';
import { type GeotiffWriterMetadata, writeGeotiff } from './writer.js';

export type {
  BaseDecoderParameters,
  BigIntTypedArray,
  BlockedSourceOptions,
  ClientRequestOptions,
  DecoderWorker,
  GeotiffWriterMetadata,
  NumericTypedArray,
  NumericTypedArrayWithDimensions,
  ReadRasterResult,
  ReadRastersOptions,
  ReadRGBOptions,
  RemoteSourceOptions,
  Slice,
  SliceWithData,
  SourceOptions,
  TiePoint,
  TypedArray,
  TypedArrayArrayWithDimensions,
  TypedArrayWithDimensions,
  WorkerFactory,
  WorkerLike,
};
export {
  addDecoder,
  BaseClient,
  BaseDecoder,
  BaseResponse,
  BaseSource,
  BlockedSource,
  DataSlice,
  DataView64,
  GeoTIFFImage,
  getDecoder,
  globals,
  ImageFileDirectory,
  makeBlobSource,
  makeBufferSource,
  makeCustomSource,
  makeFetchSource,
  makeFileReaderSource,
  makeFileSource,
  makeRemoteSource,
  Pool,
  registerTag,
  rgb,
  setLogger,
  setWorkerFactory,
};

const utf8Decoder = new TextDecoder('utf-8');

function readAscii(dataSlice: DataSlice, count: number, offset: bigint): string {
  const localOffset = Number(offset - dataSlice.sliceOffset);
  const { dataView } = dataSlice;
  return utf8Decoder.decode(
    new Uint8Array(dataView.buffer, dataView.byteOffset + localOffset, count),
  );
}

export class GeoTIFFImageIndexError extends Error {
  readonly index: number;

  constructor(index: number) {
    super(`No image at index ${index}`);
    this.index = index;
  }
}

export interface ReadRastersWindowOptions {
  resX?: number;
  resY?: number;
  bbox?: number[];
}

export type GeoTIFFReadRastersOptions = ReadRastersOptions & ReadRastersWindowOptions;

class GeoTIFFBase {
  async getImage(_index = 0, _signal?: AbortSignal): Promise<GeoTIFFImage> {
    throw new Error('Not implemented');
  }

  async getImageCount(_signal?: AbortSignal): Promise<number> {
    throw new Error('Not implemented');
  }

  readRasters(
    options: GeoTIFFReadRastersOptions & { interleave: true },
  ): Promise<TypedArrayWithDimensions>;
  readRasters(
    options: GeoTIFFReadRastersOptions & { interleave: false },
  ): Promise<TypedArrayArrayWithDimensions>;
  readRasters(
    options: GeoTIFFReadRastersOptions & { interleave: boolean },
  ): Promise<ReadRasterResult>;
  readRasters(options?: GeoTIFFReadRastersOptions): Promise<TypedArrayArrayWithDimensions>;
  async readRasters(options: GeoTIFFReadRastersOptions = {}): Promise<ReadRasterResult> {
    const { window: imageWindow, width, height, signal } = options;
    let { resX, resY, bbox } = options;

    const firstImage = await this.getImage(0, signal);
    let usedImage = firstImage;
    const imageCount = await this.getImageCount(signal);
    const imgBBox = firstImage.getBoundingBox();

    if (imageWindow && bbox) {
      throw new Error('Both "bbox" and "window" passed.');
    }

    if (width || height) {
      if (imageWindow) {
        const [oX, oY] = firstImage.getOrigin();
        const [rX, rY] = firstImage.getResolution();

        bbox = [
          oX + imageWindow[0] * rX,
          oY + imageWindow[1] * rY,
          oX + imageWindow[2] * rX,
          oY + imageWindow[3] * rY,
        ];
      }

      const usedBBox = bbox || imgBBox;

      if (width) {
        if (resX) {
          throw new Error('Both width and resX passed');
        }
        resX = (usedBBox[2] - usedBBox[0]) / width;
      }
      if (height) {
        if (resY) {
          throw new Error('Both width and resY passed');
        }
        resY = (usedBBox[3] - usedBBox[1]) / height;
      }
    }

    if (resX || resY) {
      const allImages: GeoTIFFImage[] = [];
      for (let i = 0; i < imageCount; ++i) {
        const image = await this.getImage(i, signal);
        const subfileType = image.fileDirectory.getValue('SubfileType');
        const newSubfileType = image.fileDirectory.getValue('NewSubfileType');
        const newSubfileTypeBits = Number(newSubfileType || 0);
        const isMask = (newSubfileTypeBits & 4) !== 0;
        if (i === 0 || (!isMask && (subfileType === 2 || (newSubfileTypeBits & 1) !== 0))) {
          allImages.push(image);
        }
      }

      allImages.sort((a, b) => a.getWidth() - b.getWidth());
      for (let i = 0; i < allImages.length; ++i) {
        const image = allImages[i];
        const imgResX = (imgBBox[2] - imgBBox[0]) / image.getWidth();
        const imgResY = (imgBBox[3] - imgBBox[1]) / image.getHeight();

        usedImage = image;
        if ((resX && resX > imgResX) || (resY && resY > imgResY)) {
          break;
        }
      }
    }

    let wnd = imageWindow;
    if (bbox) {
      const [oX, oY] = firstImage.getOrigin();
      const [imageResX, imageResY] = usedImage.getResolution(firstImage);

      const rawWnd = [
        Math.round((bbox[0] - oX) / imageResX),
        Math.round((bbox[1] - oY) / imageResY),
        Math.round((bbox[2] - oX) / imageResX),
        Math.round((bbox[3] - oY) / imageResY),
      ];
      wnd = [
        Math.min(rawWnd[0], rawWnd[2]),
        Math.min(rawWnd[1], rawWnd[3]),
        Math.max(rawWnd[0], rawWnd[2]),
        Math.max(rawWnd[1], rawWnd[3]),
      ];
    }

    return usedImage.readRasters({ ...options, window: wnd } as ReadRastersOptions & {
      interleave: boolean;
    });
  }
}

export interface GeoTIFFOptions {
  cache?: boolean;
}

export class GeoTIFF extends GeoTIFFBase {
  readonly source: BaseSource;
  readonly parser: ImageFileDirectoryParser;
  readonly littleEndian: boolean;
  readonly bigTiff: boolean;
  readonly firstIFDOffset: bigint;
  readonly cache: boolean;
  readonly ifdRequests: Array<Promise<ImageFileDirectory> | undefined>;
  readonly visitedIFDOffsets: Set<bigint>;
  private readonly imageCache: Map<number, GeoTIFFImage>;
  private ghostValues: Record<string, string> | null;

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
    this.ifdRequests = [];
    this.visitedIFDOffsets = new Set([this.firstIFDOffset]);
    this.imageCache = new Map();
    this.ghostValues = null;
  }

  async getSlice(offset: bigint | number, size?: number, signal?: AbortSignal): Promise<DataSlice> {
    const startOffset = toBigInt(offset);
    const fallbackSize = this.bigTiff ? 4048 : 1024;
    const buffers = await this.source.fetch(
      [
        {
          offset: startOffset,
          length: size !== undefined ? size : fallbackSize,
        },
      ],
      signal,
    );
    return new DataSlice(buffers[0], startOffset, this.littleEndian, this.bigTiff);
  }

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
        const previousIfd = await previousPromise;
        const { nextIFDByteOffset } = previousIfd;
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

  override async getImageCount(signal?: AbortSignal): Promise<number> {
    let index = 0;
    let hasNext = true;
    while (hasNext) {
      try {
        await this.requestIFD(index, signal);
        ++index;
      } catch (e) {
        if (e instanceof GeoTIFFImageIndexError) {
          hasNext = false;
        } else {
          throw e;
        }
      }
    }
    return index;
  }

  async getGhostValues(): Promise<Record<string, string> | null> {
    const offset = this.bigTiff ? 16n : 8n;
    if (this.ghostValues !== null) {
      return this.ghostValues;
    }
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
      const fullString = readAscii(slice, metadataSize, offset);
      const ghostValues: Record<string, string> = {};
      for (const line of fullString.split('\n')) {
        if (line.length > 0) {
          const [key, value] = line.split('=');
          ghostValues[key] = value;
        }
      }
      this.ghostValues = ghostValues;
    }
    return this.ghostValues;
  }

  static async fromSource(
    source: BaseSource,
    options?: GeoTIFFOptions,
    signal?: AbortSignal,
  ): Promise<GeoTIFF> {
    const headerData = (await source.fetch([{ offset: 0n, length: 1024 }], signal))[0];
    const dataView = new DataView64(headerData);

    const BOM = dataView.getUint16(0, false);
    let littleEndian: boolean;
    if (BOM === 0x4949) {
      littleEndian = true;
    } else if (BOM === 0x4d4d) {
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
      const offsetByteSize = dataView.getUint16(4, littleEndian);
      if (offsetByteSize !== 8) {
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

  close(): Promise<void> | false {
    if (typeof this.source.close === 'function') {
      return this.source.close();
    }
    return false;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}

export default GeoTIFF;

export class MultiGeoTIFF extends GeoTIFFBase {
  readonly mainFile: GeoTIFF;
  readonly overviewFiles: GeoTIFF[];
  readonly imageFiles: GeoTIFF[];
  private fileDirectoriesPerFile: ImageFileDirectory[] | null = null;
  private imageCounts: number[] | null = null;
  private imageCount: number | null = null;

  constructor(mainFile: GeoTIFF, overviewFiles: GeoTIFF[]) {
    super();
    this.mainFile = mainFile;
    this.overviewFiles = overviewFiles;
    this.imageFiles = [mainFile, ...overviewFiles];
  }

  async parseFileDirectoriesPerFile(signal?: AbortSignal): Promise<ImageFileDirectory[]> {
    const requests = [
      this.mainFile.requestIFD(0, signal),
      ...this.overviewFiles.map((file) => file.requestIFD(0, signal)),
    ];
    this.fileDirectoriesPerFile = await Promise.all(requests);
    return this.fileDirectoriesPerFile;
  }

  override async getImage(index = 0, signal?: AbortSignal): Promise<GeoTIFFImage> {
    await this.getImageCount(signal);
    if (!this.imageCounts) {
      throw new Error('Image counts not available');
    }
    let visited = 0;
    let relativeIndex = 0;
    for (let i = 0; i < this.imageFiles.length; i++) {
      const imageFile = this.imageFiles[i];
      for (let ii = 0; ii < this.imageCounts[i]; ii++) {
        if (index === visited) {
          return imageFile.getImage(relativeIndex, signal);
        }
        visited++;
        relativeIndex++;
      }
      relativeIndex = 0;
    }

    throw new RangeError('Invalid image index');
  }

  override async getImageCount(signal?: AbortSignal): Promise<number> {
    if (this.imageCount !== null) {
      return this.imageCount;
    }
    const requests = [
      this.mainFile.getImageCount(signal),
      ...this.overviewFiles.map((file) => file.getImageCount(signal)),
    ];
    this.imageCounts = await Promise.all(requests);
    this.imageCount = this.imageCounts.reduce((count, ifds) => count + ifds, 0);
    return this.imageCount;
  }
}

export async function fromUrl(
  url: string,
  options: SourceOptions & GeoTIFFOptions = {},
  signal?: AbortSignal,
): Promise<GeoTIFF> {
  const { cache, ...sourceOptions } = options;
  const remoteOptions = { blockSize: 65536, ...sourceOptions };
  return GeoTIFF.fromSource(makeRemoteSource(url, remoteOptions), { cache }, signal);
}

export async function fromCustomClient(
  client: BaseClient,
  options: SourceOptions & GeoTIFFOptions = {},
  signal?: AbortSignal,
): Promise<GeoTIFF> {
  const { cache, ...sourceOptions } = options;
  const customOptions = { blockSize: 65536, ...sourceOptions };
  return GeoTIFF.fromSource(makeCustomSource(client, customOptions), { cache }, signal);
}

export async function fromArrayBuffer(
  arrayBuffer: ArrayBuffer,
  signal?: AbortSignal,
): Promise<GeoTIFF> {
  return GeoTIFF.fromSource(makeBufferSource(arrayBuffer), undefined, signal);
}

export async function fromFile(path: string, signal?: AbortSignal): Promise<GeoTIFF> {
  return GeoTIFF.fromSource(makeFileSource(path), undefined, signal);
}

export async function fromBlob(blob: Blob, signal?: AbortSignal): Promise<GeoTIFF> {
  return GeoTIFF.fromSource(makeFileReaderSource(blob), undefined, signal);
}

export async function fromUrls(
  mainUrl: string,
  overviewUrls: string[] = [],
  options: SourceOptions & GeoTIFFOptions = {},
  signal?: AbortSignal,
): Promise<MultiGeoTIFF> {
  const { cache, ...sourceOptions } = options;
  const remoteOptions = { blockSize: 65536, ...sourceOptions };
  const mainFile = await GeoTIFF.fromSource(
    makeRemoteSource(mainUrl, remoteOptions),
    { cache },
    signal,
  );
  const overviewFiles = await Promise.all(
    overviewUrls.map((url) =>
      GeoTIFF.fromSource(makeRemoteSource(url, remoteOptions), { cache }, signal),
    ),
  );

  return new MultiGeoTIFF(mainFile, overviewFiles);
}

export function writeArrayBuffer(
  values: number[] | number[][][] | TypedArray,
  metadata: GeotiffWriterMetadata,
): ArrayBuffer {
  return writeGeotiff(values, metadata);
}
