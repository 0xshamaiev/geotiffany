import type { TypedArrayWithDimensions } from '../types.js';

/**
 * Converts a single-band `WhiteIsZero` grayscale raster into interleaved 8-bit RGB.
 *
 * @param raster - Input grayscale raster with `width` and `height`.
 * @param max - Maximum possible sample value (`2 ** bitsPerSample - 1`).
 * @returns Interleaved 8-bit RGB buffer (`width * height * 3` bytes).
 */
export function fromWhiteIsZero(raster: TypedArrayWithDimensions, max: number): Uint8Array {
  const rgbRaster = new Uint8Array(raster.width * raster.height * 3);
  for (let i = 0, j = 0; i < raster.length; ++i, j += 3) {
    const value = 255 - Math.round((Number(raster[i]) / max) * 255);
    rgbRaster[j] = value;
    rgbRaster[j + 1] = value;
    rgbRaster[j + 2] = value;
  }
  return rgbRaster;
}

/**
 * Converts a single-band `BlackIsZero` grayscale raster into interleaved 8-bit RGB.
 *
 * @param raster - Input grayscale raster with `width` and `height`.
 * @param max - Maximum possible sample value (`2 ** bitsPerSample - 1`).
 * @returns Interleaved 8-bit RGB buffer (`width * height * 3` bytes).
 */
export function fromBlackIsZero(raster: TypedArrayWithDimensions, max: number): Uint8Array {
  const rgbRaster = new Uint8Array(raster.width * raster.height * 3);
  for (let i = 0, j = 0; i < raster.length; ++i, j += 3) {
    const value = Math.round((Number(raster[i]) / max) * 255);
    rgbRaster[j] = value;
    rgbRaster[j + 1] = value;
    rgbRaster[j + 2] = value;
  }
  return rgbRaster;
}

/**
 * Converts a palette-indexed raster into interleaved 8-bit RGB using a TIFF `ColorMap`.
 *
 * @param raster - Input palette-index raster with `width` and `height`.
 * @param colorMap - TIFF 16-bit `ColorMap` tag array (`[R..., G..., B...]`).
 * @returns Interleaved 8-bit RGB buffer (`width * height * 3` bytes).
 */
export function fromPalette(raster: TypedArrayWithDimensions, colorMap: Uint16Array): Uint8Array {
  const rgbRaster = new Uint8Array(raster.width * raster.height * 3);
  const greenOffset = colorMap.length / 3;
  const blueOffset = greenOffset * 2;
  for (let i = 0, j = 0; i < raster.length; ++i, j += 3) {
    const mapIndex = Number(raster[i]);
    rgbRaster[j] = (colorMap[mapIndex] / 65536) * 256;
    rgbRaster[j + 1] = (colorMap[mapIndex + greenOffset] / 65536) * 256;
    rgbRaster[j + 2] = (colorMap[mapIndex + blueOffset] / 65536) * 256;
  }
  return rgbRaster;
}

/**
 * Converts an interleaved 4-channel CMYK raster into interleaved 8-bit RGB.
 *
 * @param cmykRaster - Interleaved CMYK raster (`[C, M, Y, K, ...]`).
 * @returns Interleaved 8-bit RGB buffer (`width * height * 3` bytes).
 */
export function fromCMYK(cmykRaster: TypedArrayWithDimensions): Uint8Array {
  const rgbRaster = new Uint8Array(cmykRaster.width * cmykRaster.height * 3);
  for (let i = 0, j = 0; i < cmykRaster.length; i += 4, j += 3) {
    const c = Number(cmykRaster[i]);
    const m = Number(cmykRaster[i + 1]);
    const y = Number(cmykRaster[i + 2]);
    const k = Number(cmykRaster[i + 3]);

    rgbRaster[j] = Math.round(((255 - c) * (255 - k)) / 255);
    rgbRaster[j + 1] = Math.round(((255 - m) * (255 - k)) / 255);
    rgbRaster[j + 2] = Math.round(((255 - y) * (255 - k)) / 255);
  }
  return rgbRaster;
}

/**
 * Converts an interleaved 3-channel YCbCr raster into interleaved clamped 8-bit RGB.
 *
 * @param yCbCrRaster - Interleaved YCbCr raster (`[Y, Cb, Cr, ...]`).
 * @returns Interleaved `Uint8ClampedArray` RGB buffer (`width * height * 3` bytes).
 */
export function fromYCbCr(yCbCrRaster: TypedArrayWithDimensions): Uint8ClampedArray {
  const rgbRaster = new Uint8ClampedArray(yCbCrRaster.width * yCbCrRaster.height * 3);
  for (let i = 0, j = 0; i < yCbCrRaster.length; i += 3, j += 3) {
    const y = Number(yCbCrRaster[i]);
    const cb = Number(yCbCrRaster[i + 1]);
    const cr = Number(yCbCrRaster[i + 2]);

    rgbRaster[j] = y + 1.402 * (cr - 0x80);
    rgbRaster[j + 1] = y - 0.34414 * (cb - 0x80) - 0.71414 * (cr - 0x80);
    rgbRaster[j + 2] = y + 1.772 * (cb - 0x80);
  }
  return rgbRaster;
}

// D65 reference white point for CIE L*a*b* -> XYZ -> sRGB conversion
const Xn = 0.95047;
const Yn = 1.0;
const Zn = 1.08883;

/**
 * Converts an interleaved 3-channel CIE L*a*b* raster into interleaved 8-bit sRGB.
 *
 * @remarks
 * Based on the CIE Lab -> XYZ (D65) -> sRGB formulas from `antimatter15/rgb-lab`.
 *
 * @param cieLabRaster - Interleaved CIE L*a*b* raster (`[L*, a*, b*, ...]`).
 * @returns Interleaved 8-bit RGB buffer (`width * height * 3` bytes).
 */
export function fromCIELab(cieLabRaster: TypedArrayWithDimensions): Uint8Array {
  const rgbRaster = new Uint8Array(cieLabRaster.width * cieLabRaster.height * 3);

  for (let i = 0, j = 0; i < cieLabRaster.length; i += 3, j += 3) {
    const L = (Number(cieLabRaster[i]) * 100) / 255;
    // Sign-extend unsigned 8-bit chroma channels into signed int8
    const a_ = (Number(cieLabRaster[i + 1]) << 24) >> 24;
    const b_ = (Number(cieLabRaster[i + 2]) << 24) >> 24;

    let y = (L + 16) / 116;
    let x = a_ / 500 + y;
    let z = y - b_ / 200;

    x = Xn * (x * x * x > 0.008856 ? x * x * x : (x - 16 / 116) / 7.787);
    y = Yn * (y * y * y > 0.008856 ? y * y * y : (y - 16 / 116) / 7.787);
    z = Zn * (z * z * z > 0.008856 ? z * z * z : (z - 16 / 116) / 7.787);

    let r = x * 3.2406 + y * -1.5372 + z * -0.4986;
    let g = x * -0.9689 + y * 1.8758 + z * 0.0415;
    let b = x * 0.0557 + y * -0.204 + z * 1.057;

    r = r > 0.0031308 ? 1.055 * r ** (1 / 2.4) - 0.055 : 12.92 * r;
    g = g > 0.0031308 ? 1.055 * g ** (1 / 2.4) - 0.055 : 12.92 * g;
    b = b > 0.0031308 ? 1.055 * b ** (1 / 2.4) - 0.055 : 12.92 * b;

    rgbRaster[j] = Math.max(0, Math.min(1, r)) * 255;
    rgbRaster[j + 1] = Math.max(0, Math.min(1, g)) * 255;
    rgbRaster[j + 2] = Math.max(0, Math.min(1, b)) * 255;
  }
  return rgbRaster;
}
