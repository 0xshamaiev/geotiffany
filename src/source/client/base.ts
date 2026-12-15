/**
 * Abstract HTTP response wrapper returned by a {@link BaseClient}.
 */
export class BaseResponse {
  /** `true` when the HTTP status code is in the 2xx success range. */
  get ok(): boolean {
    return this.status >= 200 && this.status <= 299;
  }

  /** Numeric HTTP status code. */
  get status(): number {
    throw new Error('not implemented');
  }

  /**
   * Returns the value of a response header (case-insensitive), or `undefined` if absent.
   *
   * @param _headerName - Header name.
   */
  getHeader(_headerName: string): string | undefined {
    throw new Error('not implemented');
  }

  /** Reads the response body as an `ArrayBuffer`. */
  async getData(): Promise<ArrayBuffer> {
    throw new Error('not implemented');
  }
}

/**
 * Request options passed to {@link BaseClient.request}.
 */
export interface ClientRequestOptions {
  /** HTTP request headers (including `Range`). */
  headers?: Record<string, string>;
  /** Optional `AbortSignal` to cancel the underlying request. */
  signal?: AbortSignal;
}

/**
 * Abstract HTTP client interface used by `RemoteSource` and `fromCustomClient`.
 */
export class BaseClient {
  /** Target URL requested by this client. */
  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  /**
   * Executes an HTTP `GET` request against {@link url}.
   *
   * @param _options - Optional request headers and abort signal.
   */
  async request(_options?: ClientRequestOptions): Promise<BaseResponse> {
    throw new Error('request is not implemented');
  }
}
