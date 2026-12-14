import { describe, expect, it } from 'vitest';

import {
  BaseClient,
  BaseResponse,
  type ClientRequestOptions,
  makeCustomSource,
} from '../src/geotiffany.js';

class MockRangeResponse extends BaseResponse {
  private readonly _status: number;
  private readonly _headers: Record<string, string>;
  private readonly _data: ArrayBuffer;

  constructor(status: number, headers: Record<string, string>, data: ArrayBuffer) {
    super();
    this._status = status;
    this._headers = headers;
    this._data = data;
  }

  override get status(): number {
    return this._status;
  }

  override getHeader(headerName: string): string | undefined {
    return this._headers[headerName.toLowerCase()];
  }

  override async getData(): Promise<ArrayBuffer> {
    return this._data;
  }
}

class MockRangeClient extends BaseClient {
  readonly backing: Uint8Array;
  readonly seenRanges: string[] = [];
  includeContentRange = true;

  constructor(backing: Uint8Array) {
    super('https://example.test/sample.tif');
    this.backing = backing;
  }

  override async request(options: ClientRequestOptions = {}): Promise<BaseResponse> {
    const range = options.headers?.Range ?? '';
    this.seenRanges.push(range);

    const match = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (!match) {
      throw new Error(`Unexpected Range header: ${range}`);
    }
    const start = Number(match[1]);
    const requestedEnd = Number(match[2]);
    const clampedEnd = Math.min(requestedEnd, this.backing.byteLength - 1);
    const slice = this.backing.slice(start, clampedEnd + 1);
    const headers: Record<string, string> = {};
    if (this.includeContentRange) {
      headers['content-range'] = `bytes ${start}-${clampedEnd}/${this.backing.byteLength}`;
    }
    return new MockRangeResponse(206, headers, slice.buffer);
  }
}

describe('RemoteSource EOF slice length and clamping', () => {
  it('returns actual byteLength on EOF slice instead of requested length', async () => {
    const backing = new Uint8Array(100);
    for (let i = 0; i < backing.length; ++i) {
      backing[i] = i;
    }
    const client = new MockRangeClient(backing);
    const source = makeCustomSource(client, { blockSize: undefined });

    const slice = await source.fetchSlice({ offset: 80n, length: 50 });
    expect(slice.offset).toBe(80n);
    expect(slice.length).toBe(20);
    expect(slice.data.byteLength).toBe(20);
    expect(source.fileSize).toBe(100n);
  });

  it('falls back to data.byteLength when Content-Range header is absent', async () => {
    const backing = new Uint8Array(50);
    const client = new MockRangeClient(backing);
    client.includeContentRange = false;
    const source = makeCustomSource(client, { blockSize: undefined });

    const slice = await source.fetchSlice({ offset: 30n, length: 64 });
    expect(slice.offset).toBe(30n);
    expect(slice.length).toBe(20);
    expect(slice.data.byteLength).toBe(20);
  });

  it('clamps outgoing Range header to fileSize - 1 once fileSize is known', async () => {
    const backing = new Uint8Array(100);
    const client = new MockRangeClient(backing);
    const source = makeCustomSource(client, { blockSize: undefined });

    // First request learns fileSize = 100
    await source.fetchSlice({ offset: 0n, length: 32 });
    expect(client.seenRanges[0]).toBe('bytes=0-31');
    expect(source.fileSize).toBe(100n);

    // Second request past EOF should clamp Range end to 99
    const last = await source.fetchSlice({ offset: 64n, length: 64 });
    expect(client.seenRanges[1]).toBe('bytes=64-99');
    expect(last.length).toBe(36);
    expect(last.data.byteLength).toBe(36);

    // Missing Content-Range on a subsequent request should not wipe out known fileSize
    client.includeContentRange = false;
    await source.fetchSlice({ offset: 90n, length: 20 });
    expect(client.seenRanges[2]).toBe('bytes=90-99');
    expect(source.fileSize).toBe(100n);
  });
});
