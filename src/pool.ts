import create from '#worker-create';
import type { BaseDecoderParameters } from './compression/basedecoder.js';
import { getDecoder, preferWorker } from './compression/index.js';
import type {
  DecoderWorker,
  WorkerFactory,
  WorkerLike,
  WorkerMessageEvent,
} from './worker/types.js';

export type { DecoderWorker, WorkerFactory, WorkerLike };

const defaultPoolSize = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;

let defaultWorkerFactory: WorkerFactory | null = null;

/**
 * Configures a global default worker factory used by `new Pool()` when no explicit
 * `createWorker` argument is passed.
 *
 * @remarks
 * Useful in strict-CSP environments that disallow `blob:` workers, with bundler-managed
 * worker entries (`import 'geotiffany/worker'`), or when registering custom decoders.
 * Pass `null` (or no argument) to restore the built-in default worker factory.
 *
 * @param factory - Custom {@link WorkerFactory}, or `null` to reset.
 */
export function setWorkerFactory(factory: WorkerFactory | null = null): void {
  defaultWorkerFactory = factory;
}

interface JobHandlers {
  resolve: (result: { decoded: ArrayBuffer }) => void;
  reject: (error: Error) => void;
}

class WorkerWrapper {
  readonly worker: WorkerLike;
  private jobIdCounter = 0;
  private readonly jobs = new Map<number, JobHandlers>();

  constructor(worker: WorkerLike) {
    this.worker = worker;
    this.worker.addEventListener('message', (e) => this.onWorkerMessage(e));
  }

  getJobCount(): number {
    return this.jobs.size;
  }

  private onWorkerMessage(e: WorkerMessageEvent): void {
    const { jobId, error, ...result } = e.data as {
      jobId: number;
      error?: string;
      decoded: ArrayBuffer;
    };
    const job = this.jobs.get(jobId);
    if (!job) {
      return;
    }
    this.jobs.delete(jobId);

    if (error) {
      job.reject(new Error(error));
    } else {
      job.resolve(result);
    }
  }

  submitJob(
    message: Record<string, unknown>,
    transferables?: Transferable[],
  ): Promise<{ decoded: ArrayBuffer }> {
    const jobId = this.jobIdCounter++;
    return new Promise((resolve, reject) => {
      this.jobs.set(jobId, { resolve, reject });
      if (transferables) {
        this.worker.postMessage({ ...message, jobId }, transferables);
      } else {
        this.worker.postMessage({ ...message, jobId });
      }
    });
  }

  terminate(): unknown {
    return this.worker.terminate();
  }
}

const finalizationRegistry = new FinalizationRegistry<WorkerLike>((worker) => {
  void worker.terminate();
});

/**
 * Pool of background decoder workers (Web Workers in browsers, `worker_threads` in Node.js)
 * that distributes tile/strip decompression across the least-busy worker.
 *
 * @remarks
 * Supports `await using` (`Symbol.asyncDispose`) and registers workers with a
 * `FinalizationRegistry` to avoid leaking threads if `destroy()` is omitted.
 */
export class Pool {
  private workerWrappers: Promise<WorkerWrapper[]> | null;

  /**
   * Creates a new decoder worker pool.
   *
   * @param size - Number of workers to spawn (defaults to `navigator.hardwareConcurrency || 2`).
   * Pass `0` or `null` to decode on the main thread.
   * @param createWorker - Optional custom {@link WorkerFactory} overriding the default factory.
   */
  constructor(size: number | null = defaultPoolSize, createWorker?: WorkerFactory) {
    this.workerWrappers = null;
    if (size) {
      const factory = createWorker ?? defaultWorkerFactory ?? create;
      this.workerWrappers = (async () => {
        const wrappers: WorkerWrapper[] = [];
        try {
          for (let i = 0; i < size; i++) {
            const worker = await factory();
            const wrapper = new WorkerWrapper(worker);
            wrappers.push(wrapper);
            finalizationRegistry.register(wrapper, worker, wrapper);
          }
          return wrappers;
        } catch (error) {
          for (const wrapper of wrappers) {
            finalizationRegistry.unregister(wrapper);
            void wrapper.terminate();
          }
          throw error;
        }
      })();
    }
  }

  /**
   * Binds compression and TIFF decoder parameters to a {@link DecoderWorker} handle
   * that dispatches each block to the least-loaded worker (or main thread when `preferWorker` is `false`).
   *
   * @param compression - TIFF `Compression` tag identifier.
   * @param decoderParameters - Parameters extracted from the image's IFD.
   */
  bindParameters(
    compression: number | undefined,
    decoderParameters: BaseDecoderParameters,
  ): DecoderWorker {
    return {
      decode: async (buffer: ArrayBuffer): Promise<ArrayBuffer> => {
        if (preferWorker(compression) && this.workerWrappers) {
          const wrappers = await this.workerWrappers;
          const workerWrapper = wrappers.reduce((a, b) =>
            a.getJobCount() < b.getJobCount() ? a : b,
          );
          const { decoded } = await workerWrapper.submitJob(
            { compression, decoderParameters, buffer },
            [buffer],
          );
          return decoded;
        }
        const decoder = await getDecoder(compression, decoderParameters);
        return decoder.decode(buffer);
      },
    };
  }

  /**
   * Terminates all workers managed by this pool.
   */
  async destroy(): Promise<void> {
    if (this.workerWrappers) {
      const pending = this.workerWrappers;
      this.workerWrappers = null;
      const wrappers = await pending.catch(() => [] as WorkerWrapper[]);
      for (const wrapper of wrappers) {
        finalizationRegistry.unregister(wrapper);
      }
      await Promise.all(wrappers.map((worker) => worker.terminate()));
    }
  }

  /** Automatically destroys the worker pool when used with `await using`. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.destroy();
  }
}

export default Pool;
