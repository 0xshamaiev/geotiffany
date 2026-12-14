import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { startStaticRangeServer } from './server.js';

const testDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const server = await startStaticRangeServer(testDir);
  project.provide('rangeServerUrl', server.baseUrl);
  return async () => {
    await server.close();
  };
}
