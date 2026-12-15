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
    this.worker.addEventListener('message', (e) => this._onWorkerMessage(e));
  }

  newJobId(): number {
    return this.jobIdCounter++;
  }

  getJobCount(): number {
    return this.jobs.size;
  }

  private _onWorkerMessage(e: WorkerMessageEvent): void {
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
    const jobId = this.newJobId();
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

export class Pool {
  private workerWrappers: Promise<WorkerWrapper[]> | null;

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

  async [Symbol.asyncDispose](): Promise<void> {
    await this.destroy();
  }
}

export default Pool;
