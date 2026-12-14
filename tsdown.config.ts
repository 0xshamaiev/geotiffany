import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig } from 'tsdown';

const require = createRequire(import.meta.url);
const lercWasmPath = require.resolve('lerc/lerc-wasm.wasm');
const lercWasmDataUrl = `data:application/wasm;base64,${readFileSync(lercWasmPath).toString('base64')}`;

const LERC_WASM_VIRTUAL_ID = '\0lerc-wasm-url';
const NODE_MODULE_STUB_ID = '\0lerc-node-module-stub';

export default defineConfig([
  {
    entry: {
      geotiffany: 'src/geotiffany.ts',
      'worker/decoder': 'src/worker/decoder.ts',
      'worker/create-browser': 'src/worker/create-browser.ts',
      'worker/create-node': 'src/worker/create-node.ts',
      'compression/lerc-node': 'src/compression/lerc-node.ts',
      'compression/deflate-node': 'src/compression/deflate-node.ts',
      'compression/deflate-browser': 'src/compression/deflate-browser.ts',
    },
    format: ['esm'],
    platform: 'neutral',
    target: 'es2025',
    outDir: 'dist',
    clean: true,
    sourcemap: true,
    dts: {
      generator: 'tsgo',
    },
    deps: {
      neverBundle: [/^node:/, /^#/, 'lerc', 'quick-lru', 'zstddec', 'zstddec/stream'],
    },
  },
  {
    entry: {
      'compression/lerc-browser': 'src/compression/lerc-browser.ts',
    },
    format: ['esm'],
    platform: 'browser',
    target: 'es2025',
    outDir: 'dist',
    clean: false,
    sourcemap: true,
    dts: false,
    deps: {
      alwaysBundle: ['lerc'],
      onlyBundle: ['lerc'],
    },
    outputOptions: {
      codeSplitting: false,
    },
    plugins: [
      {
        name: 'geotiffany-lerc-browser',
        resolveId(id) {
          if (id === 'virtual:lerc-wasm-url') {
            return LERC_WASM_VIRTUAL_ID;
          }
          if (id === 'module' || id === 'node:module') {
            return NODE_MODULE_STUB_ID;
          }
          return null;
        },
        load(id) {
          if (id === LERC_WASM_VIRTUAL_ID) {
            return `export default ${JSON.stringify(lercWasmDataUrl)};`;
          }
          if (id === NODE_MODULE_STUB_ID) {
            return 'export const createRequire = undefined;';
          }
          return null;
        },
      },
    ],
  },
]);
