import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

const root = new URL('./', import.meta.url);
const require = createRequire(import.meta.url);
const lercWasmPath = require.resolve('lerc/lerc-wasm.wasm');
const lercWasmDataUrl = `data:application/wasm;base64,${readFileSync(lercWasmPath).toString('base64')}`;

const LERC_WASM_VIRTUAL_ID = '\0lerc-wasm-url';
const NODE_MODULE_STUB_ID = '\0lerc-node-module-stub';
const NODE_WORKER_THREADS_STUB_ID = '\0node-worker-threads-stub';

function createBrowserInstances() {
  return [{ browser: 'chromium' as const }, { browser: 'webkit' as const }];
}

/**
 * Vitest Browser Mode rewrites dynamic `import()` to call
 * `globalThis.__vitest_browser_runner__.wrapDynamicImport(...)`, which is only
 * defined on the main test frame and not inside Web Workers.
 */
function vitestWorkerRunnerShimPlugin() {
  return {
    name: 'geotiffany-vitest-worker-runner-shim',
    transform(code: string, id: string) {
      const cleanId = id.split('?')[0];
      if (cleanId.endsWith('/worker/decoder.ts') || cleanId.endsWith('/worker/decoder.js')) {
        return `globalThis.__vitest_browser_runner__ ??= { wrapDynamicImport: (fn) => fn() };\n${code}`;
      }
      return null;
    },
  };
}

function lercBrowserPlugin() {
  return {
    name: 'geotiffany-vitest-lerc-browser',
    resolveId(id: string) {
      if (id === 'virtual:lerc-wasm-url') {
        return LERC_WASM_VIRTUAL_ID;
      }
      if (id === 'module' || id === 'node:module') {
        return NODE_MODULE_STUB_ID;
      }
      if (id === 'node:worker_threads') {
        return NODE_WORKER_THREADS_STUB_ID;
      }
      return null;
    },
    load(id: string) {
      if (id === LERC_WASM_VIRTUAL_ID) {
        return `export default ${JSON.stringify(lercWasmDataUrl)};`;
      }
      if (id === NODE_MODULE_STUB_ID) {
        return 'export const createRequire = undefined;';
      }
      if (id === NODE_WORKER_THREADS_STUB_ID) {
        return 'export const parentPort = null;';
      }
      return null;
    },
  };
}

export default defineConfig({
  test: {
    projects: [
      {
        resolve: {
          alias: {
            '#worker-create': fileURLToPath(new URL('./src/worker/create-node.ts', root)),
            '#lerc-loader': fileURLToPath(new URL('./src/compression/lerc-node.ts', root)),
            '#deflate': fileURLToPath(new URL('./src/compression/deflate-node.ts', root)),
          },
        },
        test: {
          name: 'node',
          environment: 'node',
          include: ['test/**/*.spec.ts'],
          exclude: ['test/**/*.browser.spec.ts'],
        },
      },
      {
        plugins: [lercBrowserPlugin(), vitestWorkerRunnerShimPlugin()],
        resolve: {
          alias: {
            '#worker-create': fileURLToPath(new URL('./src/worker/create-browser.ts', root)),
            '#lerc-loader': fileURLToPath(new URL('./src/compression/lerc-browser.ts', root)),
            '#deflate': fileURLToPath(new URL('./src/compression/deflate-browser.ts', root)),
          },
        },
        worker: {
          format: 'es',
          plugins: () => [lercBrowserPlugin(), vitestWorkerRunnerShimPlugin()],
        },
        test: {
          name: 'browser',
          globalSetup: ['./test/helpers/browser-global-setup.ts'],
          include: ['test/**/*.browser.spec.ts'],
          exclude: ['test/**/*.dist.browser.spec.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: createBrowserInstances(),
          },
        },
      },
      {
        plugins: [vitestWorkerRunnerShimPlugin()],
        worker: {
          format: 'es',
          plugins: () => [vitestWorkerRunnerShimPlugin()],
        },
        test: {
          name: 'browser-dist',
          globalSetup: ['./test/helpers/browser-global-setup.ts'],
          include: ['test/**/*.dist.browser.spec.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: createBrowserInstances(),
          },
        },
      },
    ],
  },
});
