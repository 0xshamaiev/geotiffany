/* eslint-disable import/no-extraneous-dependencies */

import { readFileSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import resolve from '@rollup/plugin-node-resolve';
import { rollup } from 'rollup';

const require = createRequire(import.meta.url);
const wasm = readFileSync(require.resolve('lerc/lerc-wasm.wasm'));
const wasmUrl = `data:application/wasm;base64,${wasm.toString('base64')}`;

// Keep the browser bundle and Blob worker independent of the deployment URL.
const compressionDir = new URL('../dist-module/compression/', import.meta.url);
const browserDecoder = fileURLToPath(new URL('lerc-browser.js', compressionDir));
writeFileSync(new URL('lerc-wasm.js', compressionDir), `export default ${JSON.stringify(wasmUrl)};\n`);
writeFileSync(browserDecoder, `\
import { decode, load } from 'lerc';
import wasmUrl from './lerc-wasm.js';

export default async function loadLerc() {
  await load({ locateFile: () => wasmUrl });
  return decode;
}
`);

// Lerc's ESM entry has a Node-only dynamic import that browser bundlers still resolve.
const nodeModuleStub = '\0lerc-node-module';
rollup({
  input: browserDecoder,
  external: ['./lerc-wasm.js'],
  plugins: [
    {
      name: 'lerc-browser',
      resolveId(id) {
        return id === 'module' ? nodeModuleStub : null;
      },
      load(id) {
        return id === nodeModuleStub ? 'export const createRequire = undefined;' : null;
      },
      resolveImportMeta(property) {
        return property === 'url' ? 'globalThis.location.href' : null;
      },
    },
    resolve({ browser: true }),
  ],
}).then(async (bundle) => {
  try {
    await bundle.write({ file: browserDecoder, format: 'es', inlineDynamicImports: true });
  } finally {
    await bundle.close();
  }
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
