import { BaseClient, BaseResponse, type ClientRequestOptions } from './base.js';

class FetchResponse extends BaseResponse {
  private readonly response: Response;

  constructor(response: Response) {
    super();
    this.response = response;
  }

  override get status(): number {
    return this.response.status;
  }

  override getHeader(name: string): string | undefined {
    return this.response.headers.get(name) ?? undefined;
  }

  override async getData(): Promise<ArrayBuffer> {
    return this.response.arrayBuffer();
  }
}

/**
 * {@link BaseClient} implementation backed by the standard Web `fetch()` API.
 */
export class FetchClient extends BaseClient {
  private readonly credentials?: RequestCredentials;

  constructor(url: string, credentials?: RequestCredentials) {
    super(url);
    this.credentials = credentials;
  }

  override async request({ headers, signal }: ClientRequestOptions = {}): Promise<FetchResponse> {
    const response = await fetch(this.url, {
      headers,
      credentials: this.credentials,
      signal,
    });
    return new FetchResponse(response);
  }
}
