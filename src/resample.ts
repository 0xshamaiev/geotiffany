import type { BigIntTypedArray, NumericTypedArray, TypedArray } from './types.js';
import { isBigIntTypedArray } from './utils.js';

function copyNewSize<T extends TypedArray>(
  array: T,
  width: number,
  height: number,
  samplesPerPixel = 1,
): T {
  const Ctor = Object.getPrototypeOf(array).constructor as new (length: number) => T;
  return new Ctor(width * height * samplesPerPixel);
}

export function resampleNearest(
  valueArrays: TypedArray[],
  inWidth: number,
  inHeight: number,
  outWidth: number,
  outHeight: number,
): TypedArray[] {
  const relX = inWidth / outWidth;
  const relY = inHeight / outHeight;
  const maxX = inWidth - 1;
  const maxY = inHeight - 1;
  return valueArrays.map((array) => {
    const newArray = copyNewSize(array, outWidth, outHeight);
    if (isBigIntTypedArray(array)) {
      const target = newArray as BigIntTypedArray;
      for (let y = 0; y < outHeight; ++y) {
        const srcRow = Math.min(Math.round(relY * y), maxY) * inWidth;
        const outRow = y * outWidth;
        for (let x = 0; x < outWidth; ++x) {
          const cx = Math.min(Math.round(relX * x), maxX);
          target[outRow + x] = array[srcRow + cx];
        }
      }
    } else {
      const target = newArray as NumericTypedArray;
      for (let y = 0; y < outHeight; ++y) {
        const srcRow = Math.min(Math.round(relY * y), maxY) * inWidth;
        const outRow = y * outWidth;
        for (let x = 0; x < outWidth; ++x) {
          const cx = Math.min(Math.round(relX * x), maxX);
          target[outRow + x] = array[srcRow + cx];
        }
      }
    }
    return newArray;
  });
}

function lerp(v0: number, v1: number, t: number): number {
  return (1 - t) * v0 + t * v1;
}

export function resampleBilinear(
  valueArrays: TypedArray[],
  inWidth: number,
  inHeight: number,
  outWidth: number,
  outHeight: number,
): TypedArray[] {
  const relX = inWidth / outWidth;
  const relY = inHeight / outHeight;
  const maxX = inWidth - 1;
  const maxY = inHeight - 1;

  return valueArrays.map((array) => {
    const newArray = copyNewSize(array, outWidth, outHeight);
    if (isBigIntTypedArray(array)) {
      const target = newArray as BigIntTypedArray;
      for (let y = 0; y < outHeight; ++y) {
        const rawY = relY * y;
        const yl = Math.floor(rawY);
        const yh = Math.min(Math.ceil(rawY), maxY);
        const ty = rawY - yl;
        const rowL = yl * inWidth;
        const rowH = yh * inWidth;
        const outRow = y * outWidth;

        for (let x = 0; x < outWidth; ++x) {
          const rawX = relX * x;
          const xl = Math.floor(rawX);
          const xh = Math.min(Math.ceil(rawX), maxX);
          const tx = rawX - xl;

          const ll = Number(array[rowL + xl]);
          const hl = Number(array[rowL + xh]);
          const lh = Number(array[rowH + xl]);
          const hh = Number(array[rowH + xh]);

          target[outRow + x] = BigInt(Math.round(lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), ty)));
        }
      }
    } else {
      const target = newArray as NumericTypedArray;
      for (let y = 0; y < outHeight; ++y) {
        const rawY = relY * y;
        const yl = Math.floor(rawY);
        const yh = Math.min(Math.ceil(rawY), maxY);
        const ty = rawY - yl;
        const rowL = yl * inWidth;
        const rowH = yh * inWidth;
        const outRow = y * outWidth;

        for (let x = 0; x < outWidth; ++x) {
          const rawX = relX * x;
          const xl = Math.floor(rawX);
          const xh = Math.min(Math.ceil(rawX), maxX);
          const tx = rawX - xl;

          const ll = array[rowL + xl];
          const hl = array[rowL + xh];
          const lh = array[rowH + xl];
          const hh = array[rowH + xh];

          target[outRow + x] = lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), ty);
        }
      }
    }
    return newArray;
  });
}

export function resample(
  valueArrays: TypedArray[],
  inWidth: number,
  inHeight: number,
  outWidth: number,
  outHeight: number,
  method = 'nearest',
): TypedArray[] {
  switch (method.toLowerCase()) {
    case 'nearest':
      return resampleNearest(valueArrays, inWidth, inHeight, outWidth, outHeight);
    case 'bilinear':
    case 'linear':
      return resampleBilinear(valueArrays, inWidth, inHeight, outWidth, outHeight);
    default:
      throw new Error(`Unsupported resampling method: '${method}'`);
  }
}

export function resampleNearestInterleaved(
  valueArray: TypedArray,
  inWidth: number,
  inHeight: number,
  outWidth: number,
  outHeight: number,
  samples: number,
): TypedArray {
  const relX = inWidth / outWidth;
  const relY = inHeight / outHeight;
  const maxX = inWidth - 1;
  const maxY = inHeight - 1;
  const newArray = copyNewSize(valueArray, outWidth, outHeight, samples);

  if (isBigIntTypedArray(valueArray)) {
    const target = newArray as BigIntTypedArray;
    for (let y = 0; y < outHeight; ++y) {
      const srcRow = Math.min(Math.round(relY * y), maxY) * inWidth * samples;
      const outRow = y * outWidth * samples;
      for (let x = 0; x < outWidth; ++x) {
        const srcPixel = srcRow + Math.min(Math.round(relX * x), maxX) * samples;
        const outPixel = outRow + x * samples;
        for (let i = 0; i < samples; ++i) {
          target[outPixel + i] = valueArray[srcPixel + i];
        }
      }
    }
  } else {
    const target = newArray as NumericTypedArray;
    for (let y = 0; y < outHeight; ++y) {
      const srcRow = Math.min(Math.round(relY * y), maxY) * inWidth * samples;
      const outRow = y * outWidth * samples;
      for (let x = 0; x < outWidth; ++x) {
        const srcPixel = srcRow + Math.min(Math.round(relX * x), maxX) * samples;
        const outPixel = outRow + x * samples;
        for (let i = 0; i < samples; ++i) {
          target[outPixel + i] = valueArray[srcPixel + i];
        }
      }
    }
  }
  return newArray;
}

export function resampleBilinearInterleaved(
  valueArray: TypedArray,
  inWidth: number,
  inHeight: number,
  outWidth: number,
  outHeight: number,
  samples: number,
): TypedArray {
  const relX = inWidth / outWidth;
  const relY = inHeight / outHeight;
  const maxX = inWidth - 1;
  const maxY = inHeight - 1;
  const newArray = copyNewSize(valueArray, outWidth, outHeight, samples);

  if (isBigIntTypedArray(valueArray)) {
    const target = newArray as BigIntTypedArray;
    for (let y = 0; y < outHeight; ++y) {
      const rawY = relY * y;
      const yl = Math.floor(rawY);
      const yh = Math.min(Math.ceil(rawY), maxY);
      const ty = rawY - yl;
      const rowL = yl * inWidth * samples;
      const rowH = yh * inWidth * samples;
      const outRow = y * outWidth * samples;

      for (let x = 0; x < outWidth; ++x) {
        const rawX = relX * x;
        const xl = Math.floor(rawX);
        const xh = Math.min(Math.ceil(rawX), maxX);
        const tx = rawX - xl;
        const xlOff = xl * samples;
        const xhOff = xh * samples;
        const outPixel = outRow + x * samples;

        for (let i = 0; i < samples; ++i) {
          const ll = Number(valueArray[rowL + xlOff + i]);
          const hl = Number(valueArray[rowL + xhOff + i]);
          const lh = Number(valueArray[rowH + xlOff + i]);
          const hh = Number(valueArray[rowH + xhOff + i]);

          target[outPixel + i] = BigInt(Math.round(lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), ty)));
        }
      }
    }
  } else {
    const target = newArray as NumericTypedArray;
    for (let y = 0; y < outHeight; ++y) {
      const rawY = relY * y;
      const yl = Math.floor(rawY);
      const yh = Math.min(Math.ceil(rawY), maxY);
      const ty = rawY - yl;
      const rowL = yl * inWidth * samples;
      const rowH = yh * inWidth * samples;
      const outRow = y * outWidth * samples;

      for (let x = 0; x < outWidth; ++x) {
        const rawX = relX * x;
        const xl = Math.floor(rawX);
        const xh = Math.min(Math.ceil(rawX), maxX);
        const tx = rawX - xl;
        const xlOff = xl * samples;
        const xhOff = xh * samples;
        const outPixel = outRow + x * samples;

        for (let i = 0; i < samples; ++i) {
          const ll = valueArray[rowL + xlOff + i];
          const hl = valueArray[rowL + xhOff + i];
          const lh = valueArray[rowH + xlOff + i];
          const hh = valueArray[rowH + xhOff + i];

          target[outPixel + i] = lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), ty);
        }
      }
    }
  }
  return newArray;
}

export function resampleInterleaved(
  valueArray: TypedArray,
  inWidth: number,
  inHeight: number,
  outWidth: number,
  outHeight: number,
  samples: number,
  method = 'nearest',
): TypedArray {
  switch (method.toLowerCase()) {
    case 'nearest':
      return resampleNearestInterleaved(
        valueArray,
        inWidth,
        inHeight,
        outWidth,
        outHeight,
        samples,
      );
    case 'bilinear':
    case 'linear':
      return resampleBilinearInterleaved(
        valueArray,
        inWidth,
        inHeight,
        outWidth,
        outHeight,
        samples,
      );
    default:
      throw new Error(`Unsupported resampling method: '${method}'`);
  }
}
