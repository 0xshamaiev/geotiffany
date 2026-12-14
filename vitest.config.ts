import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = new URL('./', import.meta.url);

export default defineConfig({
  test: {
    projects: [
      {
        resolve: {
          alias: {
            '#worker-create': fileURLToPath(new URL('./src/worker/create-node.ts', root)),
            '#lerc-loader': fileURLToPath(new URL('./src/compression/lerc-node.ts', root)),
          },
        },
        test: {
          name: 'node',
          environment: 'node',
          include: ['test/**/*.spec.ts'],
          exclude: ['test/**/*.browser.spec.ts'],
        },
      },
    ],
  },
});
