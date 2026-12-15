import type { ImageFileDirectory } from '../ifd/directory.js';
import type GeoTIFFImage from '../image/image.js';
import { GeoTIFFBase } from './base.js';
import type { GeoTIFF } from './geotiff.js';

/**
 * Virtual GeoTIFF container combining a primary {@link GeoTIFF} with one or more
 * external overview files (for example `.ovr` sidecars) behind a unified IFD index space.
 */
export class MultiGeoTIFF extends GeoTIFFBase {
  /** Primary full-resolution GeoTIFF file. */
  readonly mainFile: GeoTIFF;
  /** External overview GeoTIFF files. */
  readonly overviewFiles: GeoTIFF[];
  /** Ordered list `[mainFile, ...overviewFiles]`. */
  readonly imageFiles: GeoTIFF[];

  private fileDirectoriesPerFile: ImageFileDirectory[] | null = null;
  private imageCounts: number[] | null = null;
  private imageCount: number | null = null;

  constructor(mainFile: GeoTIFF, overviewFiles: GeoTIFF[]) {
    super();
    this.mainFile = mainFile;
    this.overviewFiles = overviewFiles;
    this.imageFiles = [mainFile, ...overviewFiles];
  }

  /**
   * Parses the first IFD of the main file and every overview file in parallel.
   *
   * @param signal - Optional abort signal.
   */
  async parseFileDirectoriesPerFile(signal?: AbortSignal): Promise<ImageFileDirectory[]> {
    this.fileDirectoriesPerFile = await Promise.all(
      this.imageFiles.map((file) => file.requestIFD(0, signal)),
    );
    return this.fileDirectoriesPerFile;
  }

  /**
   * Returns the {@link GeoTIFFImage} at the combined zero-based index across
   * {@link mainFile} followed by {@link overviewFiles}.
   *
   * @param index - Zero-based image index across all constituent files.
   * @param signal - Optional abort signal.
   * @throws {@link RangeError} If `index` is out of range.
   */
  override async getImage(index = 0, signal?: AbortSignal): Promise<GeoTIFFImage> {
    await this.getImageCount(signal);
    if (!this.imageCounts) {
      throw new Error('Image counts not available');
    }

    let remaining = index;
    for (let i = 0; i < this.imageFiles.length; i++) {
      const count = this.imageCounts[i];
      if (remaining >= 0 && remaining < count) {
        return this.imageFiles[i].getImage(remaining, signal);
      }
      remaining -= count;
    }
    throw new RangeError('Invalid image index');
  }

  /**
   * Computes and caches the total image count across {@link mainFile} and all {@link overviewFiles}.
   *
   * @param signal - Optional abort signal.
   */
  override async getImageCount(signal?: AbortSignal): Promise<number> {
    if (this.imageCount !== null) {
      return this.imageCount;
    }
    this.imageCounts = await Promise.all(this.imageFiles.map((file) => file.getImageCount(signal)));
    this.imageCount = this.imageCounts.reduce((total, count) => total + count, 0);
    return this.imageCount;
  }
}
