import { makeFileSource } from '#file-source';
import DataSlice from './binary/dataslice.js';
import DataView64 from './binary/dataview64.js';
import BaseDecoder, { type BaseDecoderParameters } from './compression/basedecoder.js';
import { addDecoder, getDecoder } from './compression/index.js';
import * as globals from './globals.js';
import { registerTag } from './globals.js';
import { ImageFileDirectory } from './ifd/directory.js';
import GeoTIFFImage, {
  type ReadRastersOptions,
  type ReadRGBOptions,
  type TiePoint,
  type TypedArrayArrayWithDimensions,
} from './image/image.js';
import * as rgb from './image/rgb.js';
import { type Logger, setLogger } from './logging.js';
import Pool, { setWorkerFactory } from './pool.js';
import { makeBufferSource } from './source/arraybuffer.js';
import { BaseSource } from './source/basesource.js';
import { makeBlobSource, makeFileReaderSource } from './source/blob.js';
import { BlockedSource, type BlockedSourceOptions } from './source/blockedsource.js';
import { BaseClient, BaseResponse, type ClientRequestOptions } from './source/client/base.js';
import {
  makeCustomSource,
  makeFetchSource,
  makeRemoteSource,
  type RemoteSourceOptions,
  type SourceOptions,
} from './source/remote.js';
import type { GeoTIFFReadRastersOptions, ReadRastersWindowOptions } from './tiff/base.js';
import { GeoTIFF, GeoTIFFImageIndexError, type GeoTIFFOptions } from './tiff/geotiff.js';
import { MultiGeoTIFF } from './tiff/multi-geotiff.js';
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
import type { DecoderWorker, WorkerFactory, WorkerLike } from './worker/types.js';
import { type GeotiffWriterMetadata, writeGeotiff } from './writer/writer.js';

export type {
  BaseDecoderParameters,
  BigIntTypedArray,
  BlockedSourceOptions,
  ClientRequestOptions,
  DecoderWorker,
  GeoTIFFOptions,
  GeoTIFFReadRastersOptions,
  GeotiffWriterMetadata,
  Logger,
  NumericTypedArray,
  NumericTypedArrayWithDimensions,
  ReadRasterResult,
  ReadRastersOptions,
  ReadRastersWindowOptions,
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
  GeoTIFF,
  GeoTIFFImage,
  GeoTIFFImageIndexError,
  getDecoder,
  globals,
  ImageFileDirectory,
  MultiGeoTIFF,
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

export default GeoTIFF;

/**
 * Opens a remote GeoTIFF or Cloud-Optimized GeoTIFF over HTTP Range requests.
 *
 * @param url - URL of the TIFF or BigTIFF file.
 * @param options - HTTP headers, credentials, block caching (`blockSize` defaults to `65536`), and GeoTIFF caching options.
 * @param signal - Optional abort signal.
 * @returns Parsed {@link GeoTIFF} reader.
 *
 * @example
 * ```ts
 * const tiff = await fromUrl('https://example.com/dem.tif');
 * const image = await tiff.getImage();
 * const rasters = await image.readRasters();
 * ```
 */
export async function fromUrl(
  url: string,
  options: SourceOptions & GeoTIFFOptions = {},
  signal?: AbortSignal,
): Promise<GeoTIFF> {
  const { cache, ...sourceOptions } = options;
  return GeoTIFF.fromSource(
    makeRemoteSource(url, { blockSize: 65536, ...sourceOptions }),
    { cache },
    signal,
  );
}

/**
 * Opens a remote GeoTIFF using a caller-provided {@link BaseClient} transport.
 *
 * @param client - Custom HTTP client implementation.
 * @param options - Request headers, block caching (`blockSize` defaults to `65536`), and GeoTIFF caching options.
 * @param signal - Optional abort signal.
 * @returns Parsed {@link GeoTIFF} reader.
 */
export async function fromCustomClient(
  client: BaseClient,
  options: SourceOptions & GeoTIFFOptions = {},
  signal?: AbortSignal,
): Promise<GeoTIFF> {
  const { cache, ...sourceOptions } = options;
  return GeoTIFF.fromSource(
    makeCustomSource(client, { blockSize: 65536, ...sourceOptions }),
    { cache },
    signal,
  );
}

/**
 * Opens a GeoTIFF directly from an in-memory `ArrayBuffer`.
 *
 * @param arrayBuffer - Complete TIFF or BigTIFF file bytes.
 * @param signal - Optional abort signal.
 * @returns Parsed {@link GeoTIFF} reader.
 */
export async function fromArrayBuffer(
  arrayBuffer: ArrayBuffer,
  signal?: AbortSignal,
): Promise<GeoTIFF> {
  return GeoTIFF.fromSource(makeBufferSource(arrayBuffer), undefined, signal);
}

/**
 * Opens a local GeoTIFF file from the Node.js filesystem.
 *
 * @remarks
 * Only supported in Node.js environments. Use `await using` or call `tiff.close()` when done
 * to release the underlying file descriptor deterministically.
 *
 * @param path - Filesystem path to the TIFF or BigTIFF file.
 * @param signal - Optional abort signal.
 * @returns Parsed {@link GeoTIFF} reader.
 */
export async function fromFile(path: string, signal?: AbortSignal): Promise<GeoTIFF> {
  return GeoTIFF.fromSource(makeFileSource(path), undefined, signal);
}

/**
 * Opens a GeoTIFF from a Web `Blob` or `File`.
 *
 * @param blob - `Blob` or `File` instance.
 * @param signal - Optional abort signal.
 * @returns Parsed {@link GeoTIFF} reader.
 */
export async function fromBlob(blob: Blob, signal?: AbortSignal): Promise<GeoTIFF> {
  return GeoTIFF.fromSource(makeFileReaderSource(blob), undefined, signal);
}

/**
 * Opens a primary remote GeoTIFF together with one or more external overview files
 * (for example `.ovr` sidecars) as a unified {@link MultiGeoTIFF}.
 *
 * @param mainUrl - URL of the primary full-resolution GeoTIFF.
 * @param overviewUrls - Ordered URLs of external overview files.
 * @param options - HTTP headers, credentials, block caching, and GeoTIFF caching options.
 * @param signal - Optional abort signal.
 * @returns Parsed {@link MultiGeoTIFF} reader.
 */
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

/**
 * Serializes pixel data and GeoTIFF metadata into an uncompressed Classic TIFF `ArrayBuffer`.
 *
 * @param values - Flattened interleaved pixel array (`number[]` or `TypedArray`) or 3D `[band][row][col]` array.
 * @param metadata - TIFF tags and GeoKey properties describing the output image.
 * @returns Encoded GeoTIFF `ArrayBuffer`.
 */
export function writeArrayBuffer(
  values: number[] | number[][][] | TypedArray,
  metadata: GeotiffWriterMetadata,
): ArrayBuffer {
  return writeGeotiff(values, metadata);
}
