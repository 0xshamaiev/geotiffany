import type { decode as LercDecodeFn } from 'lerc';

let decoderPromise: Promise<typeof LercDecodeFn> | undefined;

async function load(): Promise<typeof LercDecodeFn> {
  const lerc = await import('lerc');
  await lerc.load();
  return lerc.decode;
}

export default function loadLerc(): Promise<typeof LercDecodeFn> {
  decoderPromise ??= load();
  return decoderPromise;
}
