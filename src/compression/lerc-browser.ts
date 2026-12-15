import wasmUrl from 'virtual:lerc-wasm-url';
import { decode, load } from 'lerc';

let decoderPromise: Promise<typeof decode> | undefined;

async function init(): Promise<typeof decode> {
  await load({ locateFile: () => wasmUrl });
  return decode;
}

/**
 * Lazily initializes the LERC WASM module in browser environments using the inlined WASM data URL.
 */
export default function loadLerc(): Promise<typeof decode> {
  decoderPromise ??= init();
  return decoderPromise;
}
