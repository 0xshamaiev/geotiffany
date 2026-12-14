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
  return valueArrays.map((array) => {
    const newArray = copyNewSize(array, outWidth, outHeight);
    if (isBigIntTypedArray(array)) {
      const target = newArray as BigIntTypedArray;
      for (let y = 0; y < outHeight; ++y) {
        const cy = Math.min(Math.round(relY * y), inHeight - 1);
        for (let x = 0; x < outWidth; ++x) {
          const cx = Math.min(Math.round(relX * x), inWidth - 1);
          target[y * outWidth + x] = array[cy * inWidth + cx];
        }
      }
    } else {
      const target = newArray as NumericTypedArray;
      for (let y = 0; y < outHeight; ++y) {
        const cy = Math.min(Math.round(relY * y), inHeight - 1);
        for (let x = 0; x < outWidth; ++x) {
          const cx = Math.min(Math.round(relX * x), inWidth - 1);
          target[y * outWidth + x] = array[cy * inWidth + cx];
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

  return valueArrays.map((array) => {
    const newArray = copyNewSize(array, outWidth, outHeight);
    const bigIntTarget = isBigIntTypedArray(newArray);
    for (let y = 0; y < outHeight; ++y) {
      const rawY = relY * y;
      const yl = Math.floor(rawY);
      const yh = Math.min(Math.ceil(rawY), inHeight - 1);

      for (let x = 0; x < outWidth; ++x) {
        const rawX = relX * x;
        const tx = rawX % 1;
        const xl = Math.floor(rawX);
        const xh = Math.min(Math.ceil(rawX), inWidth - 1);

        const ll = Number(array[yl * inWidth + xl]);
        const hl = Number(array[yl * inWidth + xh]);
        const lh = Number(array[yh * inWidth + xl]);
        const hh = Number(array[yh * inWidth + xh]);

        const value = lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), rawY % 1);
        if (bigIntTarget) {
          (newArray as BigIntTypedArray)[y * outWidth + x] = BigInt(Math.round(value));
        } else {
          (newArray as NumericTypedArray)[y * outWidth + x] = value;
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
  const newArray = copyNewSize(valueArray, outWidth, outHeight, samples);

  if (isBigIntTypedArray(valueArray)) {
    const target = newArray as BigIntTypedArray;
    for (let y = 0; y < outHeight; ++y) {
      const cy = Math.min(Math.round(relY * y), inHeight - 1);
      for (let x = 0; x < outWidth; ++x) {
        const cx = Math.min(Math.round(relX * x), inWidth - 1);
        for (let i = 0; i < samples; ++i) {
          target[y * outWidth * samples + x * samples + i] =
            valueArray[cy * inWidth * samples + cx * samples + i];
        }
      }
    }
  } else {
    const target = newArray as NumericTypedArray;
    for (let y = 0; y < outHeight; ++y) {
      const cy = Math.min(Math.round(relY * y), inHeight - 1);
      for (let x = 0; x < outWidth; ++x) {
        const cx = Math.min(Math.round(relX * x), inWidth - 1);
        for (let i = 0; i < samples; ++i) {
          target[y * outWidth * samples + x * samples + i] =
            valueArray[cy * inWidth * samples + cx * samples + i];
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
  const newArray = copyNewSize(valueArray, outWidth, outHeight, samples);
  const bigIntTarget = isBigIntTypedArray(newArray);

  for (let y = 0; y < outHeight; ++y) {
    const rawY = relY * y;
    const yl = Math.floor(rawY);
    const yh = Math.min(Math.ceil(rawY), inHeight - 1);

    for (let x = 0; x < outWidth; ++x) {
      const rawX = relX * x;
      const tx = rawX % 1;
      const xl = Math.floor(rawX);
      const xh = Math.min(Math.ceil(rawX), inWidth - 1);

      for (let i = 0; i < samples; ++i) {
        const ll = Number(valueArray[yl * inWidth * samples + xl * samples + i]);
        const hl = Number(valueArray[yl * inWidth * samples + xh * samples + i]);
        const lh = Number(valueArray[yh * inWidth * samples + xl * samples + i]);
        const hh = Number(valueArray[yh * inWidth * samples + xh * samples + i]);

        const value = lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), rawY % 1);
        if (bigIntTarget) {
          (newArray as BigIntTypedArray)[y * outWidth * samples + x * samples + i] = BigInt(
            Math.round(value),
          );
        } else {
          (newArray as NumericTypedArray)[y * outWidth * samples + x * samples + i] = value;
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
