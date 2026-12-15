import { type Transferable as NodeTransferable, Worker as NodeWorker } from 'node:worker_threads';
import type { WorkerLike, WorkerMessageEvent } from './types.js';

function getWorkerExecArgv(): string[] {
  const args: string[] = [];
  for (let i = 0; i < process.execArgv.length; i++) {
    const arg = process.execArgv[i];
    if (arg === '--input-type') {
      i++;
      continue;
    }
    if (arg.startsWith('--input-type=')) {
      continue;
    }
    args.push(arg);
  }
  return args;
}

class NodeWorkerAdapter implements WorkerLike {
  private readonly worker: NodeWorker;

  constructor(url: URL) {
    this.worker = new NodeWorker(url, { execArgv: getWorkerExecArgv() });
  }

  addEventListener(_type: 'message', listener: (event: WorkerMessageEvent) => void): void {
    this.worker.on('message', (data: unknown) => {
      listener({ data });
    });
  }

  postMessage(message: unknown, transfer?: Transferable[]): void {
    if (transfer) {
      this.worker.postMessage(message, transfer as unknown as readonly NodeTransferable[]);
    } else {
      this.worker.postMessage(message);
    }
  }

  terminate(): Promise<number> {
    return this.worker.terminate();
  }
}

/**
 * Instantiates a Node.js `worker_threads` decoder worker adapted to {@link WorkerLike}.
 */
export default function create(): WorkerLike {
  const workerUrl = import.meta.url.endsWith('.ts')
    ? new URL('../../dist/worker/decoder-node.js', import.meta.url)
    : new URL('./decoder-node.js', import.meta.url);
  return new NodeWorkerAdapter(workerUrl);
}
