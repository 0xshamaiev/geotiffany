import type { Slice, SliceWithData } from '../types.js';
import { safeNumber } from '../utils.js';
import { BaseSource } from './basesource.js';
import { BlockedSource, type BlockedSourceOptions } from './blockedsource.js';
import type { BaseClient } from './client/base.js';
import { FetchClient } from './client/fetch.js';
import { parseByteRanges, parseContentRange, parseContentType } from './httputils.js';

export interface RemoteSourceOptions {
  headers?: Record<string, string>;
  maxRanges?: number;
  allowFullFile?: boolean;
  credentials?: RequestCredentials;
}

export type SourceOptions = RemoteSourceOptions & BlockedSourceOptions;

class RemoteSource extends BaseSource {
  private readonly client: BaseClient;
  private readonly headers?: Record<string, string>;
  private readonly maxRanges: number;
  private readonly allowFullFile: boolean;
  private _fileSize: bigint | null;

  constructor(
    client: BaseClient,
    { headers, maxRanges = 0, allowFullFile = false }: RemoteSourceOptions = {},
  ) {
    super();
    this.client = client;
    this.headers = headers;
    this.maxRanges = maxRanges;
    this.allowFullFile = allowFullFile;
    this._fileSize = null;
  }

  override async fetch(slices: readonly Slice[], signal?: AbortSignal): Promise<ArrayBuffer[]> {
    if (this.maxRanges >= slices.length) {
      const results = await this.fetchSlices(slices, signal);
      return results.map((r) => r.data);
    }

    return Promise.all(slices.map(async (slice) => (await this.fetchSlice(slice, signal)).data));
  }

  async fetchSlices(slices: readonly Slice[], signal?: AbortSignal): Promise<SliceWithData[]> {
    const response = await this.client.request({
      headers: {
        ...this.headers,
        Range: `bytes=${slices
          .map(({ offset, length }) => `${offset}-${offset + BigInt(length) - 1n}`)
          .join(',')}`,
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
        this._fileSize = byteRanges[0]?.fileSize ?? null;
        return byteRanges;
      }

      const data = await response.getData();
      const { start, end, total } = parseContentRange(response.getHeader('content-range'));
      this._fileSize = total;

      const resolvedStart = start ?? slices[0]?.offset ?? 0n;
      const resolvedLength =
        start !== null && end !== null ? safeNumber(end + 1n - start) : data.byteLength;

      const first: SliceWithData[] = [
        {
          data,
          offset: resolvedStart,
          length: resolvedLength,
        },
      ];

      if (slices.length > 1) {
        const others = await Promise.all(
          slices.slice(1).map((slice) => this.fetchSlice(slice, signal)),
        );
        return first.concat(others);
      }
      return first;
    }

    if (!this.allowFullFile) {
      throw new Error('Server responded with full file');
    }
    const data = await response.getData();
    this._fileSize = BigInt(data.byteLength);
    return [
      {
        data,
        offset: 0n,
        length: data.byteLength,
      },
    ];
  }

  override async fetchSlice(slice: Slice, signal?: AbortSignal): Promise<SliceWithData> {
    const { offset, length } = slice;
    const response = await this.client.request({
      headers: {
        ...this.headers,
        Range: `bytes=${offset}-${offset + BigInt(length) - 1n}`,
      },
      signal,
    });

    if (!response.ok) {
      throw new Error(`Error fetching data: HTTP ${response.status}`);
    }

    if (response.status === 206) {
      const data = await response.getData();
      const { total } = parseContentRange(response.getHeader('content-range'));
      this._fileSize = total;
      return {
        data,
        offset,
        length,
      };
    }

    if (!this.allowFullFile) {
      throw new Error('Server responded with full file');
    }

    const data = await response.getData();
    this._fileSize = BigInt(data.byteLength);
    return {
      data,
      offset: 0n,
      length: data.byteLength,
    };
  }

  override get fileSize(): bigint | null {
    return this._fileSize;
  }
}

function maybeWrapInBlockedSource(
  source: BaseSource,
  { blockSize, cacheSize }: BlockedSourceOptions,
): BaseSource {
  if (blockSize === undefined) {
    return source;
  }
  return new BlockedSource(source, { blockSize, cacheSize });
}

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

export function makeCustomSource(
  client: BaseClient,
  { headers = {}, maxRanges = 0, allowFullFile = false, ...blockOptions }: SourceOptions = {},
): BaseSource {
  const source = new RemoteSource(client, { headers, maxRanges, allowFullFile });
  return maybeWrapInBlockedSource(source, blockOptions);
}

export function makeRemoteSource(url: string, options: SourceOptions = {}): BaseSource {
  return makeFetchSource(url, options);
}
