import type { WorkerLike } from './types.js';

let blobUrlPromise: Promise<string> | null = null;

function getWorkerBlobUrl(): Promise<string> {
  blobUrlPromise ??= import('#worker-inline')
    .then(({ default: workerCode }) =>
      URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' })),
    )
    .catch((error: unknown) => {
      blobUrlPromise = null;
      throw error;
    });
  return blobUrlPromise;
}

export default async function create(): Promise<WorkerLike> {
  const url = await getWorkerBlobUrl();
  return new Worker(url, { type: 'module' });
}
