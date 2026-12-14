function decodeRowAcc(row: Uint8Array | Uint16Array | Uint32Array, stride: number): void {
  let length = row.length - stride;
  let offset = 0;
  do {
    for (let i = stride; i > 0; i--) {
      row[offset + stride] += row[offset];
      offset++;
    }
    length -= stride;
  } while (length > 0);
}

function decodeRowAccBigInt(row: BigUint64Array, stride: number): void {
  let length = row.length - stride;
  let offset = 0;
  do {
    for (let i = stride; i > 0; i--) {
      row[offset + stride] += row[offset];
      offset++;
    }
    length -= stride;
  } while (length > 0);
}

function decodeRowFloatingPoint(row: Uint8Array, stride: number, bytesPerSample: number): void {
  let index = 0;
  let count = row.length;
  const wc = count / bytesPerSample;

  while (count > stride) {
    for (let i = stride; i > 0; --i) {
      row[index + stride] += row[index];
      ++index;
    }
    count -= stride;
  }

  const copy = row.slice();
  for (let i = 0; i < wc; ++i) {
    for (let b = 0; b < bytesPerSample; ++b) {
      row[bytesPerSample * i + b] = copy[(bytesPerSample - b - 1) * wc + i];
    }
  }
}

export function applyPredictor(
  block: ArrayBuffer,
  predictor: number,
  width: number,
  height: number,
  bitsPerSample: number[],
  planarConfiguration: number,
): ArrayBuffer {
  if (!predictor || predictor === 1) {
    return block;
  }

  for (let i = 0; i < bitsPerSample.length; ++i) {
    if (bitsPerSample[i] % 8 !== 0) {
      throw new Error('When decoding with predictor, only multiple of 8 bits are supported.');
    }
    if (bitsPerSample[i] !== bitsPerSample[0]) {
      throw new Error('When decoding with predictor, all samples must have the same size.');
    }
  }

  const bytesPerSample = bitsPerSample[0] / 8;
  const stride = planarConfiguration === 2 ? 1 : bitsPerSample.length;

  for (let i = 0; i < height; ++i) {
    const byteOffset = i * stride * width * bytesPerSample;
    if (byteOffset >= block.byteLength) {
      break;
    }

    if (predictor === 2) {
      switch (bitsPerSample[0]) {
        case 8:
          decodeRowAcc(new Uint8Array(block, byteOffset, stride * width), stride);
          break;
        case 16:
          decodeRowAcc(new Uint16Array(block, byteOffset, stride * width), stride);
          break;
        case 32:
          decodeRowAcc(new Uint32Array(block, byteOffset, stride * width), stride);
          break;
        case 64:
          decodeRowAccBigInt(new BigUint64Array(block, byteOffset, stride * width), stride);
          break;
        default:
          throw new Error(`Predictor 2 not allowed with ${bitsPerSample[0]} bits per sample.`);
      }
    } else if (predictor === 3) {
      const row = new Uint8Array(block, byteOffset, stride * width * bytesPerSample);
      decodeRowFloatingPoint(row, stride, bytesPerSample);
    }
  }

  return block;
}
