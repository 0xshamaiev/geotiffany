import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsdown';

const root = new URL('./', import.meta.url);
const require = createRequire(import.meta.url);
const lercWasmPath = require.resolve('lerc/lerc-wasm.wasm');
const lercWasmDataUrl = `data:application/wasm;base64,${readFileSync(lercWasmPath).toString('base64')}`;

const LERC_WASM_VIRTUAL_ID = '\0lerc-wasm-url';
const NODE_MODULE_STUB_ID = '\0lerc-node-module-stub';

function createLercBrowserPlugin() {
  return {
    name: 'geotiffany-lerc-browser',
    resolveId(id: string) {
      if (id === 'virtual:lerc-wasm-url') {
        return LERC_WASM_VIRTUAL_ID;
      }
      if (id === 'module' || id === 'node:module') {
        return NODE_MODULE_STUB_ID;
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
      return null;
    },
  };
}

function createBrowserSubpathPlugin() {
  const browserSubpaths: Record<string, string> = {
    '#deflate': fileURLToPath(new URL('./src/compression/deflate-browser.ts', root)),
    '#lerc-loader': fileURLToPath(new URL('./src/compression/lerc-browser.ts', root)),
    '#file-source': fileURLToPath(new URL('./src/source/file-browser.ts', root)),
  };
  return {
    name: 'geotiffany-browser-subpaths',
    resolveId(id: string) {
      return browserSubpaths[id] ?? null;
    },
  };
}

export default defineConfig([
  {
    entry: {
      geotiffany: 'src/geotiffany.ts',
      'source/file-node': 'src/source/file-node.ts',
      'source/file-browser': 'src/source/file-browser.ts',
      'worker/decoder-browser': 'src/worker/decoder-browser.ts',
      'worker/decoder-node': 'src/worker/decoder-node.ts',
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
    outputOptions: {
      comments: { jsdoc: false },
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
      comments: { jsdoc: false },
    },
    plugins: [createLercBrowserPlugin()],
  },
  {
    entry: {
      'worker/decoder-inline': 'src/worker/decoder-browser.ts',
    },
    format: ['esm'],
    platform: 'browser',
    target: 'es2025',
    outDir: 'dist',
    clean: false,
    sourcemap: false,
    minify: true,
    dts: false,
    deps: {
      alwaysBundle: ['lerc', 'zstddec', 'zstddec/stream'],
      onlyBundle: ['lerc', 'zstddec'],
    },
    outputOptions: {
      codeSplitting: false,
      comments: { jsdoc: false },
    },
    plugins: [
      createBrowserSubpathPlugin(),
      createLercBrowserPlugin(),
      {
        name: 'geotiffany-wrap-worker-inline',
        generateBundle(_options, bundle) {
          for (const chunk of Object.values(bundle)) {
            if (chunk.type === 'chunk' && chunk.isEntry) {
              chunk.code = `export default ${JSON.stringify(chunk.code)};\n`;
            }
          }
        },
      },
    ],
  },
]);
