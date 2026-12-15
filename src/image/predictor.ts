import { HOST_LITTLE_ENDIAN } from '../binary/utils.js';

function accumulateRow(
  row: Uint8Array | Uint16Array | Uint32Array | BigUint64Array,
  stride: number,
): void {
  const arr = row as Uint32Array;
  let remaining = arr.length - stride;
  let offset = 0;
  do {
    for (let i = stride; i > 0; i--) {
      arr[offset + stride] += arr[offset];
      offset++;
    }
    remaining -= stride;
  } while (remaining > 0);
}

function accumulateRowDataView16(
  dv: DataView,
  byteOffset: number,
  sampleCount: number,
  stride: number,
  littleEndian: boolean,
): void {
  const byteStride = stride * 2;
  const end = byteOffset + (sampleCount - stride) * 2;
  for (let offset = byteOffset; offset < end; offset += 2) {
    const sum =
      (dv.getUint16(offset + byteStride, littleEndian) + dv.getUint16(offset, littleEndian)) &
      0xffff;
    dv.setUint16(offset + byteStride, sum, littleEndian);
  }
}

function accumulateRowDataView32(
  dv: DataView,
  byteOffset: number,
  sampleCount: number,
  stride: number,
  littleEndian: boolean,
): void {
  const byteStride = stride * 4;
  const end = byteOffset + (sampleCount - stride) * 4;
  for (let offset = byteOffset; offset < end; offset += 4) {
    const sum =
      (dv.getUint32(offset + byteStride, littleEndian) + dv.getUint32(offset, littleEndian)) >>> 0;
    dv.setUint32(offset + byteStride, sum, littleEndian);
  }
}

function accumulateRowDataView64(
  dv: DataView,
  byteOffset: number,
  sampleCount: number,
  stride: number,
  littleEndian: boolean,
): void {
  const byteStride = stride * 8;
  const end = byteOffset + (sampleCount - stride) * 8;
  for (let offset = byteOffset; offset < end; offset += 8) {
    const sum = BigInt.asUintN(
      64,
      dv.getBigUint64(offset + byteStride, littleEndian) + dv.getBigUint64(offset, littleEndian),
    );
    dv.setBigUint64(offset + byteStride, sum, littleEndian);
  }
}

/**
 * Reverses TIFF Predictor 3 (floating-point byte-plane horizontal differencing) in place.
 */
function decodeRowFloatingPoint(
  row: Uint8Array,
  stride: number,
  bytesPerSample: number,
  littleEndian: boolean,
): void {
  let index = 0;
  let remaining = row.length;
  const sampleCount = remaining / bytesPerSample;

  while (remaining > stride) {
    for (let i = stride; i > 0; --i) {
      row[index + stride] += row[index];
      ++index;
    }
    remaining -= stride;
  }

  const copy = row.slice();
  if (littleEndian) {
    for (let i = 0; i < sampleCount; ++i) {
      for (let b = 0; b < bytesPerSample; ++b) {
        row[bytesPerSample * i + b] = copy[(bytesPerSample - b - 1) * sampleCount + i];
      }
    }
  } else {
    for (let i = 0; i < sampleCount; ++i) {
      for (let b = 0; b < bytesPerSample; ++b) {
        row[bytesPerSample * i + b] = copy[b * sampleCount + i];
      }
    }
  }
}

/**
 * Reverses TIFF horizontal differencing (`predictor === 2`) or floating-point
 * (`predictor === 3`) prediction in place on a decoded tile or strip buffer.
 *
 * @param block - Decompressed tile or strip byte buffer (mutated in place).
 * @param predictor - TIFF `Predictor` tag value (`1` = none, `2` = horizontal diff, `3` = float).
 * @param width - Width of the block in pixels.
 * @param height - Height of the block in rows.
 * @param bitsPerSample - Per-sample bit depths (must be uniform multiples of 8).
 * @param planarConfiguration - `1` for chunky (interleaved) or `2` for planar.
 * @param littleEndian - Byte order of the TIFF file.
 * @returns The same `block` buffer after reversing prediction.
 * @throws {@link Error} If the predictor or sample layout is unsupported.
 */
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

  const bits = bitsPerSample[0];
  for (let i = 0; i < bitsPerSample.length; ++i) {
    if (bitsPerSample[i] % 8 !== 0) {
      throw new Error('When decoding with predictor, only multiple of 8 bits are supported.');
    }
    if (bitsPerSample[i] !== bits) {
      throw new Error('When decoding with predictor, all samples must have the same size.');
    }
  }

  const bytesPerSample = bits / 8;
  const stride = planarConfiguration === 2 ? 1 : bitsPerSample.length;
  const samplesPerRow = stride * width;
  const rowBytes = samplesPerRow * bytesPerSample;
  const nativeEndian = littleEndian === HOST_LITTLE_ENDIAN;
  const dataView =
    predictor === 2 && !nativeEndian && bytesPerSample > 1 ? new DataView(block) : null;

  for (let rowIndex = 0; rowIndex < height; ++rowIndex) {
    const byteOffset = rowIndex * rowBytes;
    if (byteOffset + rowBytes > block.byteLength) {
      break;
    }

    if (predictor === 2) {
      switch (bits) {
        case 8:
          accumulateRow(new Uint8Array(block, byteOffset, samplesPerRow), stride);
          break;
        case 16:
          if (nativeEndian) {
            accumulateRow(new Uint16Array(block, byteOffset, samplesPerRow), stride);
          } else {
            accumulateRowDataView16(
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
            accumulateRow(new Uint32Array(block, byteOffset, samplesPerRow), stride);
          } else {
            accumulateRowDataView32(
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
            accumulateRow(new BigUint64Array(block, byteOffset, samplesPerRow), stride);
          } else {
            accumulateRowDataView64(
              dataView as DataView,
              byteOffset,
              samplesPerRow,
              stride,
              littleEndian,
            );
          }
          break;
        default:
          throw new Error(`Predictor 2 not allowed with ${bits} bits per sample.`);
      }
    } else {
      decodeRowFloatingPoint(
        new Uint8Array(block, byteOffset, rowBytes),
        stride,
        bytesPerSample,
        littleEndian,
      );
    }
  }

  return block;
}
