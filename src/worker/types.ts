/**
 * Minimal message event delivered by a {@link WorkerLike} instance.
 */
export interface WorkerMessageEvent<T = unknown> {
  data: T;
}

/**
 * Minimal cross-environment worker contract compatible with browser `Worker`
 * and Node.js `worker_threads` adapters.
 */
export interface WorkerLike {
  addEventListener(type: 'message', listener: (event: WorkerMessageEvent) => void): void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): unknown;
}

/**
 * Factory function creating a single {@link WorkerLike} instance for a {@link Pool}.
 */
export type WorkerFactory = () => WorkerLike | Promise<WorkerLike>;

/**
 * Bound decoder interface that decompresses raw tile/strip buffers.
 */
export interface DecoderWorker {
  /** Decodes a compressed tile/strip `ArrayBuffer` into raw sample bytes. */
  decode(buffer: ArrayBuffer): Promise<ArrayBuffer>;
}
