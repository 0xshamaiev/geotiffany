import type { GeoTIFFImage, ReadRastersOptions } from '../image/image.js';
import type {
  ReadRasterResult,
  TypedArrayArrayWithDimensions,
  TypedArrayWithDimensions,
} from '../types.js';

/**
 * Spatial subset and overview-selection options accepted by {@link GeoTIFFBase.readRasters}.
 */
export interface ReadRastersWindowOptions {
  /** Desired horizontal resolution in model units per pixel (selects matching overview). */
  resX?: number;
  /** Desired vertical resolution in model units per pixel (selects matching overview). */
  resY?: number;
  /** Model-space bounding box `[minX, minY, maxX, maxY]` to read. Mutually exclusive with `window`. */
  bbox?: number[];
}

/**
 * Combined options for reading rasters directly from a {@link GeoTIFF} or {@link MultiGeoTIFF}.
 */
export type GeoTIFFReadRastersOptions = ReadRastersOptions & ReadRastersWindowOptions;

/**
 * Shared base class for {@link GeoTIFF} and {@link MultiGeoTIFF}, providing
 * overview selection and model-space `bbox` conversion on top of {@link GeoTIFFImage.readRasters}.
 */
export abstract class GeoTIFFBase {
  /**
   * Returns the {@link GeoTIFFImage} at the given zero-based IFD index.
   *
   * @param index - Zero-based image index.
   * @param signal - Optional abort signal.
   */
  abstract getImage(index?: number, signal?: AbortSignal): Promise<GeoTIFFImage>;

  /**
   * Returns the total number of images (IFDs) available in this dataset.
   *
   * @param signal - Optional abort signal.
   */
  abstract getImageCount(signal?: AbortSignal): Promise<number>;

  /**
   * Reads raster data across the dataset, automatically picking the most suitable overview
   * when `resX`, `resY`, `width`, or `height` are specified and converting `bbox` to pixel bounds.
   *
   * @param options - Spatial window, overview resolution, resampling, and band options.
   * @returns Planar band arrays or an interleaved `TypedArray`, annotated with `width` and `height`.
   */
  readRasters(
    options: GeoTIFFReadRastersOptions & { interleave: true },
  ): Promise<TypedArrayWithDimensions>;
  readRasters(
    options: GeoTIFFReadRastersOptions & { interleave: false },
  ): Promise<TypedArrayArrayWithDimensions>;
  readRasters(
    options: GeoTIFFReadRastersOptions & { interleave: boolean },
  ): Promise<ReadRasterResult>;
  readRasters(options?: GeoTIFFReadRastersOptions): Promise<TypedArrayArrayWithDimensions>;
  async readRasters(options: GeoTIFFReadRastersOptions = {}): Promise<ReadRasterResult> {
    const { window: imageWindow, width, height, signal } = options;
    let { resX, resY, bbox } = options;

    if (imageWindow && bbox) {
      throw new Error('Both "bbox" and "window" passed.');
    }

    const firstImage = await this.getImage(0, signal);
    const imageCount = await this.getImageCount(signal);
    const imgBBox = firstImage.getBoundingBox();

    if (width || height) {
      if (imageWindow) {
        const [oX, oY] = firstImage.getOrigin();
        const [rX, rY] = firstImage.getResolution();
        bbox = [
          oX + imageWindow[0] * rX,
          oY + imageWindow[1] * rY,
          oX + imageWindow[2] * rX,
          oY + imageWindow[3] * rY,
        ];
      }

      const usedBBox = bbox || imgBBox;
      if (width) {
        if (resX) {
          throw new Error('Both width and resX passed');
        }
        resX = (usedBBox[2] - usedBBox[0]) / width;
      }
      if (height) {
        if (resY) {
          throw new Error('Both height and resY passed');
        }
        resY = (usedBBox[3] - usedBBox[1]) / height;
      }
    }

    let usedImage = firstImage;
    if (resX || resY) {
      const candidateOverviews: GeoTIFFImage[] = [];
      for (let i = 0; i < imageCount; ++i) {
        const image = await this.getImage(i, signal);
        const subfileType = image.fileDirectory.getValue('SubfileType');
        const newSubfileTypeBits = Number(image.fileDirectory.getValue('NewSubfileType') || 0);
        const isMask = (newSubfileTypeBits & 4) !== 0;
        if (i === 0 || (!isMask && (subfileType === 2 || (newSubfileTypeBits & 1) !== 0))) {
          candidateOverviews.push(image);
        }
      }

      candidateOverviews.sort((a, b) => a.getWidth() - b.getWidth());
      for (const image of candidateOverviews) {
        const imgResX = (imgBBox[2] - imgBBox[0]) / image.getWidth();
        const imgResY = (imgBBox[3] - imgBBox[1]) / image.getHeight();
        usedImage = image;
        if ((resX && resX > imgResX) || (resY && resY > imgResY)) {
          break;
        }
      }
    }

    let pixelWindow = imageWindow;
    if (bbox) {
      const [oX, oY] = firstImage.getOrigin();
      const [imageResX, imageResY] = usedImage.getResolution(firstImage);
      const rawWindow = [
        Math.round((bbox[0] - oX) / imageResX),
        Math.round((bbox[1] - oY) / imageResY),
        Math.round((bbox[2] - oX) / imageResX),
        Math.round((bbox[3] - oY) / imageResY),
      ];
      pixelWindow = [
        Math.min(rawWindow[0], rawWindow[2]),
        Math.min(rawWindow[1], rawWindow[3]),
        Math.max(rawWindow[0], rawWindow[2]),
        Math.max(rawWindow[1], rawWindow[3]),
      ];
    }

    return usedImage.readRasters({ ...options, window: pixelWindow } as ReadRastersOptions & {
      interleave: boolean;
    });
  }
}
