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

function isNoDataValue(value: number, noData: number, noDataIsNaN: boolean): boolean {
  return noDataIsNaN ? Number.isNaN(value) : value === noData || Number.isNaN(value);
}

function bilerpWithNoData(
  ll: number,
  hl: number,
  lh: number,
  hh: number,
  tx: number,
  ty: number,
  noData: number,
  noDataIsNaN: boolean,
): number {
  const oneMinusTx = 1 - tx;
  const oneMinusTy = 1 - ty;
  let weightSum = 0;
  let valueSum = 0;

  if (!isNoDataValue(ll, noData, noDataIsNaN)) {
    const w = oneMinusTx * oneMinusTy;
    weightSum += w;
    valueSum += ll * w;
  }
  if (!isNoDataValue(hl, noData, noDataIsNaN)) {
    const w = tx * oneMinusTy;
    weightSum += w;
    valueSum += hl * w;
  }
  if (!isNoDataValue(lh, noData, noDataIsNaN)) {
    const w = oneMinusTx * ty;
    weightSum += w;
    valueSum += lh * w;
  }
  if (!isNoDataValue(hh, noData, noDataIsNaN)) {
    const w = tx * ty;
    weightSum += w;
    valueSum += hh * w;
  }

  return weightSum > 0 ? valueSum / weightSum : noData;
}

export function resampleBilinear(
  valueArrays: TypedArray[],
  inWidth: number,
  inHeight: number,
  outWidth: number,
  outHeight: number,
  noData: number | null = null,
): TypedArray[] {
  const relX = outWidth > 1 ? (inWidth - 1) / (outWidth - 1) : 0;
  const relY = outHeight > 1 ? (inHeight - 1) / (outHeight - 1) : 0;
  const maxX = inWidth - 1;
  const maxY = inHeight - 1;
  const hasNoData = noData !== null && noData !== undefined;
  const noDataIsNaN = hasNoData && Number.isNaN(noData);

  return valueArrays.map((array) => {
    const newArray = copyNewSize(array, outWidth, outHeight);
    if (isBigIntTypedArray(array)) {
      const target = newArray as BigIntTypedArray;
      const bigNoData = hasNoData && !noDataIsNaN ? BigInt(Math.trunc(noData)) : null;
      for (let y = 0; y < outHeight; ++y) {
        const rawY = relY * y;
        const yl = Math.min(Math.floor(rawY), maxY);
        const yh = Math.min(Math.ceil(rawY), maxY);
        const ty = Math.min(Math.max(rawY - yl, 0), 1);
        const rowL = yl * inWidth;
        const rowH = yh * inWidth;
        const outRow = y * outWidth;

        for (let x = 0; x < outWidth; ++x) {
          const rawX = relX * x;
          const xl = Math.min(Math.floor(rawX), maxX);
          const xh = Math.min(Math.ceil(rawX), maxX);
          const tx = Math.min(Math.max(rawX - xl, 0), 1);

          const ll = Number(array[rowL + xl]);
          const hl = Number(array[rowL + xh]);
          const lh = Number(array[rowH + xl]);
          const hh = Number(array[rowH + xh]);

          if (bigNoData !== null) {
            const res = bilerpWithNoData(ll, hl, lh, hh, tx, ty, noData as number, false);
            target[outRow + x] = res === noData ? bigNoData : BigInt(Math.round(res));
          } else {
            target[outRow + x] = BigInt(Math.round(lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), ty)));
          }
        }
      }
    } else {
      const target = newArray as NumericTypedArray;
      for (let y = 0; y < outHeight; ++y) {
        const rawY = relY * y;
        const yl = Math.min(Math.floor(rawY), maxY);
        const yh = Math.min(Math.ceil(rawY), maxY);
        const ty = Math.min(Math.max(rawY - yl, 0), 1);
        const rowL = yl * inWidth;
        const rowH = yh * inWidth;
        const outRow = y * outWidth;

        for (let x = 0; x < outWidth; ++x) {
          const rawX = relX * x;
          const xl = Math.min(Math.floor(rawX), maxX);
          const xh = Math.min(Math.ceil(rawX), maxX);
          const tx = Math.min(Math.max(rawX - xl, 0), 1);

          const ll = array[rowL + xl];
          const hl = array[rowL + xh];
          const lh = array[rowH + xl];
          const hh = array[rowH + xh];

          target[outRow + x] = hasNoData
            ? bilerpWithNoData(ll, hl, lh, hh, tx, ty, noData, noDataIsNaN)
            : lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), ty);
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
  noData: number | null = null,
): TypedArray[] {
  switch (method.toLowerCase()) {
    case 'nearest':
      return resampleNearest(valueArrays, inWidth, inHeight, outWidth, outHeight);
    case 'bilinear':
    case 'linear':
      return resampleBilinear(valueArrays, inWidth, inHeight, outWidth, outHeight, noData);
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
  noData: number | null = null,
): TypedArray {
  const relX = outWidth > 1 ? (inWidth - 1) / (outWidth - 1) : 0;
  const relY = outHeight > 1 ? (inHeight - 1) / (outHeight - 1) : 0;
  const maxX = inWidth - 1;
  const maxY = inHeight - 1;
  const hasNoData = noData !== null && noData !== undefined;
  const noDataIsNaN = hasNoData && Number.isNaN(noData);
  const newArray = copyNewSize(valueArray, outWidth, outHeight, samples);

  if (isBigIntTypedArray(valueArray)) {
    const target = newArray as BigIntTypedArray;
    const bigNoData = hasNoData && !noDataIsNaN ? BigInt(Math.trunc(noData)) : null;
    for (let y = 0; y < outHeight; ++y) {
      const rawY = relY * y;
      const yl = Math.min(Math.floor(rawY), maxY);
      const yh = Math.min(Math.ceil(rawY), maxY);
      const ty = Math.min(Math.max(rawY - yl, 0), 1);
      const rowL = yl * inWidth * samples;
      const rowH = yh * inWidth * samples;
      const outRow = y * outWidth * samples;

      for (let x = 0; x < outWidth; ++x) {
        const rawX = relX * x;
        const xl = Math.min(Math.floor(rawX), maxX);
        const xh = Math.min(Math.ceil(rawX), maxX);
        const tx = Math.min(Math.max(rawX - xl, 0), 1);
        const xlOff = xl * samples;
        const xhOff = xh * samples;
        const outPixel = outRow + x * samples;

        for (let i = 0; i < samples; ++i) {
          const ll = Number(valueArray[rowL + xlOff + i]);
          const hl = Number(valueArray[rowL + xhOff + i]);
          const lh = Number(valueArray[rowH + xlOff + i]);
          const hh = Number(valueArray[rowH + xhOff + i]);

          if (bigNoData !== null) {
            const res = bilerpWithNoData(ll, hl, lh, hh, tx, ty, noData as number, false);
            target[outPixel + i] = res === noData ? bigNoData : BigInt(Math.round(res));
          } else {
            target[outPixel + i] = BigInt(Math.round(lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), ty)));
          }
        }
      }
    }
  } else {
    const target = newArray as NumericTypedArray;
    for (let y = 0; y < outHeight; ++y) {
      const rawY = relY * y;
      const yl = Math.min(Math.floor(rawY), maxY);
      const yh = Math.min(Math.ceil(rawY), maxY);
      const ty = Math.min(Math.max(rawY - yl, 0), 1);
      const rowL = yl * inWidth * samples;
      const rowH = yh * inWidth * samples;
      const outRow = y * outWidth * samples;

      for (let x = 0; x < outWidth; ++x) {
        const rawX = relX * x;
        const xl = Math.min(Math.floor(rawX), maxX);
        const xh = Math.min(Math.ceil(rawX), maxX);
        const tx = Math.min(Math.max(rawX - xl, 0), 1);
        const xlOff = xl * samples;
        const xhOff = xh * samples;
        const outPixel = outRow + x * samples;

        for (let i = 0; i < samples; ++i) {
          const ll = valueArray[rowL + xlOff + i];
          const hl = valueArray[rowL + xhOff + i];
          const lh = valueArray[rowH + xlOff + i];
          const hh = valueArray[rowH + xhOff + i];

          target[outPixel + i] = hasNoData
            ? bilerpWithNoData(ll, hl, lh, hh, tx, ty, noData, noDataIsNaN)
            : lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), ty);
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
  noData: number | null = null,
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
        noData,
      );
    default:
      throw new Error(`Unsupported resampling method: '${method}'`);
  }
}
