import { safeNumber } from '../binary/utils.js';
import type { Slice, SliceWithData } from '../types.js';
import { BaseSource } from './basesource.js';
import { BlockedSource, type BlockedSourceOptions } from './blockedsource.js';
import type { BaseClient, BaseResponse } from './client/base.js';
import { FetchClient } from './client/fetch.js';
import { parseByteRanges, parseContentRange, parseContentType } from './httputils.js';

/**
 * Configuration options for HTTP range-request sources.
 */
export interface RemoteSourceOptions {
  /** Additional HTTP headers sent with every range request. */
  headers?: Record<string, string>;
  /**
   * Maximum number of byte ranges to coalesce into a single multi-range `Range` header.
   * When `0`, each slice is requested individually.
   *
   * @defaultValue `0`
   */
  maxRanges?: number;
  /**
   * When `true`, accepts HTTP `200 OK` full-file responses when a server ignores `Range`.
   *
   * @defaultValue `false`
   */
  allowFullFile?: boolean;
  /** Fetch API credentials mode (`'omit'`, `'same-origin'`, or `'include'`). */
  credentials?: RequestCredentials;
}

/**
 * Combined remote HTTP and block-caching options accepted by `fromUrl`, `fromUrls`,
 * `fromCustomClient`, and source factory functions.
 */
export type SourceOptions = RemoteSourceOptions & BlockedSourceOptions;

class RemoteSource extends BaseSource {
  private readonly client: BaseClient;
  private readonly headers?: Record<string, string>;
  private readonly maxRanges: number;
  private readonly allowFullFile: boolean;
  private _fileSize: bigint | null = null;

  constructor(
    client: BaseClient,
    { headers, maxRanges = 0, allowFullFile = false }: RemoteSourceOptions = {},
  ) {
    super();
    this.client = client;
    this.headers = headers;
    this.maxRanges = maxRanges;
    this.allowFullFile = allowFullFile;
  }

  override get fileSize(): bigint | null {
    return this._fileSize;
  }

  override async fetch(slices: readonly Slice[], signal?: AbortSignal): Promise<ArrayBuffer[]> {
    if (this.maxRanges >= slices.length) {
      const results = await this.fetchSlices(slices, signal);
      return results.map((r) => r.data);
    }
    return Promise.all(slices.map(async (slice) => (await this.fetchSlice(slice, signal)).data));
  }

  private formatRange({ offset, length }: Slice): string {
    let end = offset + BigInt(length) - 1n;
    if (this._fileSize !== null && offset < this._fileSize && end >= this._fileSize) {
      end = this._fileSize - 1n;
    }
    return `${offset}-${end}`;
  }

  private async parseSingleRangeResponse(
    response: BaseResponse,
    fallbackOffset: bigint,
  ): Promise<SliceWithData> {
    if (response.status === 206) {
      const data = await response.getData();
      const { start, end, total } = parseContentRange(response.getHeader('content-range'));
      if (total !== null) {
        this._fileSize = total;
      }
      const resolvedStart = start ?? fallbackOffset;
      const resolvedLength =
        start !== null && end !== null
          ? Math.min(safeNumber(end + 1n - start), data.byteLength)
          : data.byteLength;
      return { data, offset: resolvedStart, length: resolvedLength };
    }

    if (!this.allowFullFile) {
      throw new Error('Server responded with full file');
    }
    const data = await response.getData();
    this._fileSize = BigInt(data.byteLength);
    return { data, offset: 0n, length: data.byteLength };
  }

  async fetchSlices(slices: readonly Slice[], signal?: AbortSignal): Promise<SliceWithData[]> {
    const response = await this.client.request({
      headers: {
        ...this.headers,
        Range: `bytes=${slices.map((slice) => this.formatRange(slice)).join(',')}`,
      },
      signal,
    });

    if (!response.ok) {
      throw new Error(`Error fetching data: HTTP ${response.status}`);
    }

    if (response.status === 206) {
      const { type, params } = parseContentType(response.getHeader('content-type'));
      if (type === 'multipart/byteranges') {
        const byteRanges = parseByteRanges(await response.getData(), params.boundary);
        if (byteRanges[0]?.fileSize !== undefined && byteRanges[0].fileSize !== null) {
          this._fileSize = byteRanges[0].fileSize;
        }
        return byteRanges;
      }

      const first = [await this.parseSingleRangeResponse(response, slices[0]?.offset ?? 0n)];
      if (slices.length > 1) {
        const others = await Promise.all(
          slices.slice(1).map((slice) => this.fetchSlice(slice, signal)),
        );
        return first.concat(others);
      }
      return first;
    }

    return [await this.parseSingleRangeResponse(response, 0n)];
  }

  override async fetchSlice(slice: Slice, signal?: AbortSignal): Promise<SliceWithData> {
    const response = await this.client.request({
      headers: {
        ...this.headers,
        Range: `bytes=${this.formatRange(slice)}`,
      },
      signal,
    });

    if (!response.ok) {
      throw new Error(`Error fetching data: HTTP ${response.status}`);
    }
    return this.parseSingleRangeResponse(response, slice.offset);
  }
}

function maybeWrapInBlockedSource(
  source: BaseSource,
  { blockSize, cacheSize }: BlockedSourceOptions,
): BaseSource {
  return blockSize === undefined ? source : new BlockedSource(source, { blockSize, cacheSize });
}

/**
 * Creates a remote HTTP {@link BaseSource} backed by the standard `fetch()` API,
 * optionally wrapped in a {@link BlockedSource} when `blockSize` is provided.
 *
 * @param url - Remote URL of the GeoTIFF file.
 * @param options - HTTP headers, credentials, multi-range, and block cache options.
 */
export function makeFetchSource(
  url: string,
  {
    headers = {},
    credentials,
    maxRanges = 0,
    allowFullFile = false,
    ...blockOptions
  }: SourceOptions = {},
): BaseSource {
  const client = new FetchClient(url, credentials);
  const source = new RemoteSource(client, { headers, maxRanges, allowFullFile });
  return maybeWrapInBlockedSource(source, blockOptions);
}

/**
 * Creates a remote {@link BaseSource} backed by a custom {@link BaseClient} implementation,
 * optionally wrapped in a {@link BlockedSource} when `blockSize` is provided.
 *
 * @param client - Custom HTTP client instance.
 * @param options - HTTP headers, multi-range, and block cache options.
 */
export function makeCustomSource(
  client: BaseClient,
  { headers = {}, maxRanges = 0, allowFullFile = false, ...blockOptions }: SourceOptions = {},
): BaseSource {
  const source = new RemoteSource(client, { headers, maxRanges, allowFullFile });
  return maybeWrapInBlockedSource(source, blockOptions);
}

/**
 * Creates a remote HTTP {@link BaseSource} for `url`. Alias for {@link makeFetchSource}.
 *
 * @param url - Remote URL of the GeoTIFF file.
 * @param options - HTTP headers, credentials, multi-range, and block cache options.
 */
export function makeRemoteSource(url: string, options: SourceOptions = {}): BaseSource {
  return makeFetchSource(url, options);
}
