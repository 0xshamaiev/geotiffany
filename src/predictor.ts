const HOST_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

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

function decodeRowAccDataView16(
  dv: DataView,
  byteOffset: number,
  sampleCount: number,
  stride: number,
  littleEndian: boolean,
): void {
  const byteStride = stride * 2;
  let offset = byteOffset;
  const end = byteOffset + (sampleCount - stride) * 2;
  while (offset < end) {
    const prev = dv.getUint16(offset, littleEndian);
    const curr = dv.getUint16(offset + byteStride, littleEndian);
    dv.setUint16(offset + byteStride, (curr + prev) & 0xffff, littleEndian);
    offset += 2;
  }
}

function decodeRowAccDataView32(
  dv: DataView,
  byteOffset: number,
  sampleCount: number,
  stride: number,
  littleEndian: boolean,
): void {
  const byteStride = stride * 4;
  let offset = byteOffset;
  const end = byteOffset + (sampleCount - stride) * 4;
  while (offset < end) {
    const prev = dv.getUint32(offset, littleEndian);
    const curr = dv.getUint32(offset + byteStride, littleEndian);
    dv.setUint32(offset + byteStride, (curr + prev) >>> 0, littleEndian);
    offset += 4;
  }
}

function decodeRowAccDataView64(
  dv: DataView,
  byteOffset: number,
  sampleCount: number,
  stride: number,
  littleEndian: boolean,
): void {
  const byteStride = stride * 8;
  let offset = byteOffset;
  const end = byteOffset + (sampleCount - stride) * 8;
  while (offset < end) {
    const prev = dv.getBigUint64(offset, littleEndian);
    const curr = dv.getBigUint64(offset + byteStride, littleEndian);
    dv.setBigUint64(offset + byteStride, BigInt.asUintN(64, curr + prev), littleEndian);
    offset += 8;
  }
}

function decodeRowFloatingPoint(
  row: Uint8Array,
  stride: number,
  bytesPerSample: number,
  littleEndian: boolean,
): void {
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
  if (littleEndian) {
    for (let i = 0; i < wc; ++i) {
      for (let b = 0; b < bytesPerSample; ++b) {
        row[bytesPerSample * i + b] = copy[(bytesPerSample - b - 1) * wc + i];
      }
    }
  } else {
    for (let i = 0; i < wc; ++i) {
      for (let b = 0; b < bytesPerSample; ++b) {
        row[bytesPerSample * i + b] = copy[b * wc + i];
      }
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
  littleEndian = true,
): ArrayBuffer {
  if (!predictor || predictor === 1) {
    return block;
  }
  if (predictor !== 2 && predictor !== 3) {
    throw new Error(`Unsupported predictor: ${predictor}`);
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
  const samplesPerRow = stride * width;
  const rowBytes = samplesPerRow * bytesPerSample;
  const nativeEndian = littleEndian === HOST_LITTLE_ENDIAN;
  const dataView =
    predictor === 2 && !nativeEndian && bytesPerSample > 1 ? new DataView(block) : null;

  for (let i = 0; i < height; ++i) {
    const byteOffset = i * rowBytes;
    if (byteOffset + rowBytes > block.byteLength) {
      break;
    }

    if (predictor === 2) {
      switch (bitsPerSample[0]) {
        case 8:
          decodeRowAcc(new Uint8Array(block, byteOffset, samplesPerRow), stride);
          break;
        case 16:
          if (nativeEndian) {
            decodeRowAcc(new Uint16Array(block, byteOffset, samplesPerRow), stride);
          } else {
            decodeRowAccDataView16(
              dataView as DataView,
              byteOffset,
              samplesPerRow,
              stride,
              littleEndian,
            );
          }
          break;
        case 32:
          if (nativeEndian) {
            decodeRowAcc(new Uint32Array(block, byteOffset, samplesPerRow), stride);
          } else {
            decodeRowAccDataView32(
              dataView as DataView,
              byteOffset,
              samplesPerRow,
              stride,
              littleEndian,
            );
          }
          break;
        case 64:
          if (nativeEndian) {
            decodeRowAccBigInt(new BigUint64Array(block, byteOffset, samplesPerRow), stride);
          } else {
            decodeRowAccDataView64(
              dataView as DataView,
              byteOffset,
              samplesPerRow,
              stride,
              littleEndian,
            );
          }
          break;
        default:
          throw new Error(`Predictor 2 not allowed with ${bitsPerSample[0]} bits per sample.`);
      }
    } else {
      const row = new Uint8Array(block, byteOffset, rowBytes);
      decodeRowFloatingPoint(row, stride, bytesPerSample, littleEndian);
    }
  }

  return block;
}
