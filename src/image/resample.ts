import { isBigIntTypedArray } from '../binary/utils.js';
import type { BigIntTypedArray, NumericTypedArray, TypedArray } from '../types.js';

function allocateSameType<T extends TypedArray>(
  array: T,
  width: number,
  height: number,
  samplesPerPixel = 1,
): T {
  const Ctor = Object.getPrototypeOf(array).constructor as new (length: number) => T;
  return new Ctor(width * height * samplesPerPixel);
}

function lerp(v0: number, v1: number, t: number): number {
  return (1 - t) * v0 + t * v1;
}

function isNoDataValue(value: number, noData: number, noDataIsNaN: boolean): boolean {
  return noDataIsNaN ? Number.isNaN(value) : value === noData || Number.isNaN(value);
}

/**
 * NoData-aware bilinear interpolation: skips NoData/NaN corners and renormalizes
 * the remaining corner weights, returning `noData` if all four corners are NoData.
 */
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

/**
 * Resamples planar raster band arrays using nearest-neighbor interpolation.
 *
 * @param valueArrays - Input per-band `TypedArray`s.
 * @param inWidth - Source raster width in pixels.
 * @param inHeight - Source raster height in pixels.
 * @param outWidth - Target raster width in pixels.
 * @param outHeight - Target raster height in pixels.
 * @returns Newly allocated resampled per-band `TypedArray`s.
 */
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
    const out = allocateSameType(array, outWidth, outHeight);
    const src = array as NumericTypedArray;
    const dst = out as NumericTypedArray;
    for (let y = 0; y < outHeight; ++y) {
      const srcRow = Math.min(Math.round(relY * y), maxY) * inWidth;
      const outRow = y * outWidth;
      for (let x = 0; x < outWidth; ++x) {
        dst[outRow + x] = src[srcRow + Math.min(Math.round(relX * x), maxX)];
      }
    }
    return out;
  });
}

/**
 * Resamples planar raster band arrays using bilinear interpolation.
 *
 * @param valueArrays - Input per-band `TypedArray`s.
 * @param inWidth - Source raster width in pixels.
 * @param inHeight - Source raster height in pixels.
 * @param outWidth - Target raster width in pixels.
 * @param outHeight - Target raster height in pixels.
 * @param noData - Optional NoData sentinel excluded from bilinear weights.
 * @returns Newly allocated resampled per-band `TypedArray`s.
 */
export function resampleBilinear(
  valueArrays: TypedArray[],
  inWidth: number,
  inHeight: number,
  outWidth: number,
  outHeight: number,
  noData: number | null = null,
): TypedArray[] {
  return valueArrays.map((array) =>
    resampleBilinearInterleaved(array, inWidth, inHeight, outWidth, outHeight, 1, noData),
  );
}

/**
 * Resamples planar raster band arrays using the specified resampling method.
 *
 * @param valueArrays - Input per-band `TypedArray`s.
 * @param inWidth - Source raster width in pixels.
 * @param inHeight - Source raster height in pixels.
 * @param outWidth - Target raster width in pixels.
 * @param outHeight - Target raster height in pixels.
 * @param method - Resampling method (`'nearest'`, `'bilinear'`, or `'linear'`).
 * @param noData - Optional NoData sentinel value.
 * @throws {@link Error} If `method` is not supported.
 */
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

/**
 * Resamples an interleaved multi-band raster using nearest-neighbor interpolation.
 *
 * @param valueArray - Input interleaved `TypedArray`.
 * @param inWidth - Source raster width in pixels.
 * @param inHeight - Source raster height in pixels.
 * @param outWidth - Target raster width in pixels.
 * @param outHeight - Target raster height in pixels.
 * @param samples - Number of interleaved samples per pixel.
 * @returns Newly allocated resampled interleaved `TypedArray`.
 */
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
  const out = allocateSameType(valueArray, outWidth, outHeight, samples);
  const src = valueArray as NumericTypedArray;
  const dst = out as NumericTypedArray;

  for (let y = 0; y < outHeight; ++y) {
    const srcRow = Math.min(Math.round(relY * y), maxY) * inWidth * samples;
    const outRow = y * outWidth * samples;
    for (let x = 0; x < outWidth; ++x) {
      const srcPixel = srcRow + Math.min(Math.round(relX * x), maxX) * samples;
      const outPixel = outRow + x * samples;
      for (let i = 0; i < samples; ++i) {
        dst[outPixel + i] = src[srcPixel + i];
      }
    }
  }
  return out;
}

/**
 * Resamples an interleaved (or single-band when `samples === 1`) raster using bilinear interpolation.
 *
 * @param valueArray - Input interleaved `TypedArray`.
 * @param inWidth - Source raster width in pixels.
 * @param inHeight - Source raster height in pixels.
 * @param outWidth - Target raster width in pixels.
 * @param outHeight - Target raster height in pixels.
 * @param samples - Number of interleaved samples per pixel.
 * @param noData - Optional NoData sentinel excluded from bilinear weights.
 * @returns Newly allocated resampled interleaved `TypedArray`.
 */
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
  const out = allocateSameType(valueArray, outWidth, outHeight, samples);
  const isBigInt = isBigIntTypedArray(valueArray);
  const bigNoData = isBigInt && hasNoData && !noDataIsNaN ? BigInt(Math.trunc(noData)) : null;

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

      if (isBigInt) {
        const target = out as BigIntTypedArray;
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
      } else {
        const src = valueArray as NumericTypedArray;
        const target = out as NumericTypedArray;
        for (let i = 0; i < samples; ++i) {
          const ll = src[rowL + xlOff + i];
          const hl = src[rowL + xhOff + i];
          const lh = src[rowH + xlOff + i];
          const hh = src[rowH + xhOff + i];
          target[outPixel + i] = hasNoData
            ? bilerpWithNoData(ll, hl, lh, hh, tx, ty, noData, noDataIsNaN)
            : lerp(lerp(ll, hl, tx), lerp(lh, hh, tx), ty);
        }
      }
    }
  }
  return out;
}

/**
 * Resamples an interleaved multi-band raster using the specified resampling method.
 *
 * @param valueArray - Input interleaved `TypedArray`.
 * @param inWidth - Source raster width in pixels.
 * @param inHeight - Source raster height in pixels.
 * @param outWidth - Target raster width in pixels.
 * @param outHeight - Target raster height in pixels.
 * @param samples - Number of interleaved samples per pixel.
 * @param method - Resampling method (`'nearest'`, `'bilinear'`, or `'linear'`).
 * @param noData - Optional NoData sentinel value.
 * @throws {@link Error} If `method` is not supported.
 */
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
