export async function inflate(input: BufferSource): Promise<ArrayBuffer> {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(input).then(() => writer.close());
  writePromise.catch(() => {});

  const reader = ds.readable.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let totalLength = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value as Uint8Array<ArrayBuffer>);
    totalLength += value.byteLength;
  }

  await writePromise;

  if (chunks.length === 0) {
    return new ArrayBuffer(0);
  }
  if (chunks.length === 1) {
    const chunk = chunks[0];
    if (chunk.byteOffset === 0 && chunk.byteLength === chunk.buffer.byteLength) {
      return chunk.buffer;
    }
    return chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
  }

  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output.buffer;
}
