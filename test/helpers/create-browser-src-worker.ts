import type { WorkerLike } from '../../src/worker/types.js';

export default function create(): WorkerLike {
  return new Worker(new URL('../../src/worker/decoder-browser.ts', import.meta.url), {
    type: 'module',
  });
}
