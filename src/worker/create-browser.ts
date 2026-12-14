import type { WorkerLike } from './types.js';

export default function create(): WorkerLike {
  const workerUrl = import.meta.url.endsWith('.ts')
    ? new URL('./decoder.ts', import.meta.url)
    : new URL('./decoder.js', import.meta.url);
  return new Worker(workerUrl, { type: 'module' });
}
