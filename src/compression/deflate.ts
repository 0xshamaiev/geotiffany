import BaseDecoder from './basedecoder.js';

export async function inflate(input: BufferSource): Promise<ArrayBuffer> {
  const stream = new Blob([input]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Response(stream).arrayBuffer();
}

export default class DeflateDecoder extends BaseDecoder {
  override async decodeBlock(buffer: ArrayBuffer): Promise<ArrayBuffer> {
    return inflate(buffer);
  }
}
