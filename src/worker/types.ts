export interface WorkerMessageEvent<T = unknown> {
  data: T;
}

export interface WorkerLike {
  addEventListener(type: 'message', listener: (event: WorkerMessageEvent) => void): void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): unknown;
}

export interface DecoderWorker {
  decode(buffer: ArrayBuffer): Promise<ArrayBuffer>;
}
