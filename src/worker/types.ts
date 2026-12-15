export interface WorkerMessageEvent<T = unknown> {
  data: T;
}

export interface WorkerLike {
  addEventListener(type: 'message', listener: (event: WorkerMessageEvent) => void): void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): unknown;
}

export type WorkerFactory = () => WorkerLike | Promise<WorkerLike>;

export interface DecoderWorker {
  decode(buffer: ArrayBuffer): Promise<ArrayBuffer>;
}
