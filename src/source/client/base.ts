export class BaseResponse {
  get ok(): boolean {
    return this.status >= 200 && this.status <= 299;
  }

  get status(): number {
    throw new Error('not implemented');
  }

  getHeader(_headerName: string): string | undefined {
    throw new Error('not implemented');
  }

  async getData(): Promise<ArrayBuffer> {
    throw new Error('not implemented');
  }
}

export interface ClientRequestOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export class BaseClient {
  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  async request(_options?: ClientRequestOptions): Promise<BaseResponse> {
    throw new Error('request is not implemented');
  }
}
