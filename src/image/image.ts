import { HOST_LITTLE_ENDIAN, safeNumber, toBigInt } from '../binary/utils.js';
import type BaseDecoder from '../compression/basedecoder.js';
import { getDecoder, getDecoderParameters } from '../compression/index.js';
import { ExtraSamplesValues, type GeoKeyName, photometricInterpretations } from '../globals.js';
import type { ImageFileDirectory } from '../ifd/directory.js';
import type Pool from '../pool.js';
import type { BaseSource } from '../source/basesource.js';
import type {
  ReadRasterResult,
  TypedArray,
  TypedArrayArrayWithDimensions,
  TypedArrayWithDimensions,
} from '../types.js';
import type { DecoderWorker } from '../worker/types.js';
import { normalizeArray } from './bit-unpack.js';
import { resample, resampleInterleaved } from './resample.js';
import {
  fromBlackIsZero,
  fromCIELab,
  fromCMYK,
  fromPalette,
  fromWhiteIsZero,
  fromYCbCr,
} from './rgb.js';
import {
  arrayForType,
  fillTypedArray,
  getDataViewReader,
  getSampleByteWidth,
  needsNormalization,
  type SampleReader,
} from './sample-format.js';
import {
  computeTileWindowRegion,
  copyContiguousRows,
  copyStridedByWidth,
  copyWithDataView,
} from './tile-copy.js';
import { findTagsByName, getAttribute } from './xml.js';

export type { TypedArrayArrayWithDimensions };

/**
 * Options controlling raster reading on {@link GeoTIFFImage.readRasters}.
 */
export interface ReadRastersOptions {
  /** Pixel subset `[minX, minY, maxX, maxY]` to read. Defaults to the full image. */
  window?: number[];
  /** Zero-based band/sample indices to read. Defaults to all samples. */
  samples?: number[];
  /** Optional worker {@link Pool} for parallel off-thread tile/strip decoding. */
  pool?: Pool | null;
  /** Target output width in pixels (triggers resampling when different from window width). */
  width?: number;
  /** Target output height in pixels (triggers resampling when different from window height). */
  height?: number;
  /** Resampling method (`'nearest'` or `'bilinear'`) when `width`/`height` resize the output. */
  resampleMethod?: string;
  /** Optional `AbortSignal` to cancel pending fetches. */
  signal?: AbortSignal;
  /** Initial fill value (scalar or per-band array for planar reads) for out-of-bounds pixels. */
  fillValue?: number | bigint | Array<number | bigint>;
  /** When `true`, returns a single interleaved `TypedArray`; otherwise returns per-band arrays. */
  interleave?: boolean;
}

/**
 * Options controlling RGB conversion on {@link GeoTIFFImage.readRGB}.
 */
export interface ReadRGBOptions {
  /** Pixel subset `[minX, minY, maxX, maxY]` to read. Defaults to the full image. */
  window?: number[];
  /** Optional worker {@link Pool} for parallel off-thread tile/strip decoding. */
  pool?: Pool | null;
  /** Target output width in pixels. */
  width?: number;
  /** Target output height in pixels. */
  height?: number;
  /** Resampling method (`'nearest'` or `'bilinear'`). */
  resampleMethod?: string;
  /** When `true`, includes alpha channel(s) on RGB images with `ExtraSamples`. */
  enableAlpha?: boolean;
  /** Optional `AbortSignal` to cancel pending fetches. */
  signal?: AbortSignal;
  /** When `true`, returns a single interleaved RGB(A) array; otherwise returns `[R, G, B]`. */
  interleave?: boolean;
}

/**
 * Georeferencing tie point mapping raster coordinates `(i, j, k)` to model coordinates `(x, y, z)`.
 */
export interface TiePoint {
  i: number;
  j: number;
  k: number;
  x: number;
  y: number;
  z: number;
}

interface DecodedTile {
  x: number;
  y: number;
  sample: number;
  data: ArrayBuffer;
}

function sumSlice(array: ArrayLike<number | bigint>, start: number, end: number): number {
  let total = 0;
  for (let i = start; i < end; ++i) {
    total += Number(array[i]);
  }
  return total;
}

/**
 * Represents a single image (IFD) inside a {@link GeoTIFF}, providing access to
 * image metadata, georeferencing transforms, individual tiles/strips, and raster reading.
 */
export class GeoTIFFImage {
  /** Parsed TIFF Image File Directory backing this image. */
  readonly fileDirectory: ImageFileDirectory;
  /** Whether the parent TIFF file uses little-endian byte order. */
  readonly littleEndian: boolean;
  /** Optional cache of decoded tile/strip promises indexed by tile/strip number. */
  readonly tiles: Array<Promise<ArrayBuffer> | undefined> | null;
  /** `true` if the image is stored in tiles; `false` if stored in strips. */
  readonly isTiled: boolean;
  /** TIFF `PlanarConfiguration`: `1` = chunky (interleaved), `2` = planar (separate bands). */
  readonly planarConfiguration: 1 | 2;
  /** Underlying byte-range source for fetching compressed tiles/strips. */
  readonly source: BaseSource;

  constructor(
    fileDirectory: ImageFileDirectory,
    littleEndian: boolean,
    cache: boolean,
    source: BaseSource,
  ) {
    this.fileDirectory = fileDirectory;
    this.littleEndian = littleEndian;
    this.tiles = cache ? [] : null;
    this.isTiled = !fileDirectory.hasTag('StripOffsets');
    const planarConfiguration = fileDirectory.getValue('PlanarConfiguration') ?? 1;
    if (planarConfiguration !== 1 && planarConfiguration !== 2) {
      throw new Error('Invalid planar configuration.');
    }
    this.planarConfiguration = planarConfiguration;
    this.source = source;
  }

  /** Returns the underlying {@link ImageFileDirectory}. */
  getFileDirectory(): ImageFileDirectory {
    return this.fileDirectory;
  }

  /** Parses and returns the GeoTIFF GeoKeys for this image, or `null` if absent. */
  getGeoKeys(): Partial<Record<GeoKeyName, unknown>> | null {
    return this.fileDirectory.parseGeoKeyDirectory();
  }

  /** Returns the image width in pixels (`ImageWidth`). */
  getWidth(): number {
    return Number(this.fileDirectory.getValue('ImageWidth') || 0);
  }

  /** Returns the image height in pixels (`ImageLength`). */
  getHeight(): number {
    return Number(this.fileDirectory.getValue('ImageLength') || 0);
  }

  /** Returns the number of bands/samples per pixel (`SamplesPerPixel`, defaults to `1`). */
  getSamplesPerPixel(): number {
    return Number(this.fileDirectory.getValue('SamplesPerPixel') ?? 1);
  }

  /** Returns the width of a tile (or full image width for stripped images). */
  getTileWidth(): number {
    return this.isTiled ? Number(this.fileDirectory.getValue('TileWidth') || 0) : this.getWidth();
  }

  /** Returns the nominal height of a tile (or `RowsPerStrip` / image height for stripped images). */
  getTileHeight(): number {
    if (this.isTiled) {
      return Number(this.fileDirectory.getValue('TileLength') || 0);
    }
    const rowsPerStrip =
      this.fileDirectory.hasTag('RowsPerStrip') && this.fileDirectory.getValue('RowsPerStrip');
    return rowsPerStrip ? Math.min(Number(rowsPerStrip), this.getHeight()) : this.getHeight();
  }

  /** Alias for {@link getTileWidth}. */
  getBlockWidth(): number {
    return this.getTileWidth();
  }

  /**
   * Returns the actual row height of tile/strip row `y` (clamped at the bottom edge for strips).
   *
   * @param y - Zero-based tile or strip row index.
   */
  getBlockHeight(y: number): number {
    const tileHeight = this.getTileHeight();
    if (this.isTiled || (y + 1) * tileHeight <= this.getHeight()) {
      return tileHeight;
    }
    return this.getHeight() - y * tileHeight;
  }

  /** Returns the total decoded container byte size of one pixel across all samples. */
  getBytesPerPixel(): number {
    let bytes = 0;
    const bitsPerSample = (this.fileDirectory.getValue('BitsPerSample') || []) as ArrayLike<number>;
    for (let i = 0; i < bitsPerSample.length; ++i) {
      bytes += this.getSampleByteSize(i);
    }
    return bytes;
  }

  /**
   * Returns the decoded container byte width for sample `i`.
   *
   * @param i - Zero-based sample index.
   * @throws {@link RangeError} If `i` exceeds `BitsPerSample.length`.
   */
  getSampleByteSize(i: number): number {
    const bitsPerSample = (this.fileDirectory.getValue('BitsPerSample') || []) as ArrayLike<number>;
    if (i >= bitsPerSample.length) {
      throw new RangeError(`Sample index ${i} is out of range.`);
    }
    return getSampleByteWidth(bitsPerSample[i]);
  }

  /**
   * Returns the `DataView` getter method corresponding to sample `sampleIndex`.
   *
   * @param sampleIndex - Zero-based sample index.
   */
  getReaderForSample(sampleIndex: number): SampleReader {
    const bitsPerSample = (
      (this.fileDirectory.getValue('BitsPerSample') || []) as ArrayLike<number>
    )[sampleIndex];
    return getDataViewReader(this.getSampleFormat(sampleIndex), bitsPerSample);
  }

  /**
   * Returns the TIFF `SampleFormat` for `sampleIndex` (`1` = uint, `2` = int, `3` = float).
   *
   * @param sampleIndex - Zero-based sample index.
   * @defaultValue `0`
   */
  getSampleFormat(sampleIndex = 0): number {
    const sampleFormat = this.fileDirectory.getValue('SampleFormat') as
      | ArrayLike<number>
      | number
      | undefined;
    if (sampleFormat === undefined) {
      return 1;
    }
    if (typeof sampleFormat === 'number') {
      return sampleFormat;
    }
    if (sampleIndex < sampleFormat.length && sampleFormat[sampleIndex] !== undefined) {
      return sampleFormat[sampleIndex];
    }
    if (sampleFormat.length === 1 && sampleFormat[0] !== undefined) {
      return sampleFormat[0];
    }
    return 1;
  }

  /**
   * Returns the `BitsPerSample` value for `sampleIndex`, or `0` if the tag is absent.
   *
   * @param sampleIndex - Zero-based sample index.
   * @defaultValue `0`
   */
  getBitsPerSample(sampleIndex = 0): number {
    const bitsPerSample = this.fileDirectory.getValue('BitsPerSample') as
      | ArrayLike<number>
      | undefined;
    return bitsPerSample ? bitsPerSample[sampleIndex] : 0;
  }

  /**
   * Creates or wraps a `TypedArray` matching the data type of `sampleIndex`.
   *
   * @param sampleIndex - Zero-based sample index.
   * @param sizeOrData - Element count to allocate or `ArrayBuffer` to wrap.
   */
  getArrayForSample(sampleIndex: number, sizeOrData: number | ArrayBuffer): TypedArray {
    return arrayForType(
      this.getSampleFormat(sampleIndex) as 1 | 2 | 3,
      this.getBitsPerSample(sampleIndex),
      sizeOrData,
    );
  }

  /**
   * Fetches, decompresses, and (if bit-packed) normalizes a single tile or strip.
   *
   * @param x - Zero-based tile column (`0` for stripped images).
   * @param y - Zero-based tile or strip row.
   * @param sample - Zero-based sample index (used only when `planarConfiguration === 2`).
   * @param poolOrDecoder - Bound worker pool or decoder instance.
   * @param signal - Optional abort signal.
   * @returns Decoded tile coordinates and raw pixel `ArrayBuffer`.
   */
  async getTileOrStrip(
    x: number,
    y: number,
    sample: number,
    poolOrDecoder: DecoderWorker | BaseDecoder,
    signal?: AbortSignal,
  ): Promise<DecodedTile> {
    const numTilesPerRow = Math.ceil(this.getWidth() / this.getTileWidth());
    const numTilesPerCol = Math.ceil(this.getHeight() / this.getTileHeight());
    const index =
      this.planarConfiguration === 1
        ? y * numTilesPerRow + x
        : sample * numTilesPerRow * numTilesPerCol + y * numTilesPerRow + x;

    const { tiles } = this;
    const cached = tiles?.[index];
    if (cached) {
      return { x, y, sample, data: await cached };
    }

    const offsetTag = this.isTiled ? 'TileOffsets' : 'StripOffsets';
    const byteCountTag = this.isTiled ? 'TileByteCounts' : 'StripByteCounts';
    const rawOffset = await this.fileDirectory.loadValueIndexed(offsetTag, index);
    const rawByteCount = await this.fileDirectory.loadValueIndexed(byteCountTag, index);

    const offset = toBigInt(rawOffset as number | bigint);
    const byteCount = safeNumber(rawByteCount as number | bigint);

    if (byteCount === 0) {
      const nPixels = this.getBlockHeight(y) * this.getTileWidth();
      const bytesPerPixel =
        this.planarConfiguration === 2 ? this.getSampleByteSize(sample) : this.getBytesPerPixel();
      const data = new ArrayBuffer(nPixels * bytesPerPixel);
      fillTypedArray(this.getArrayForSample(sample, data), this.getGDALNoData() ?? 0);
      return { x, y, sample, data };
    }

    const [slice] = await this.source.fetch([{ offset, length: byteCount }], signal);

    let request = tiles?.[index];
    if (!request) {
      request = (async () => {
        let data = await poolOrDecoder.decode(slice);
        const sampleFormat = this.getSampleFormat() as 1 | 2 | 3;
        const bitsPerSample = this.getBitsPerSample();
        if (needsNormalization(sampleFormat, bitsPerSample)) {
          data = normalizeArray(
            data,
            sampleFormat,
            this.planarConfiguration,
            this.getSamplesPerPixel(),
            bitsPerSample,
            this.getTileWidth(),
            this.getBlockHeight(y),
          );
        }
        return data;
      })();

      if (tiles !== null) {
        tiles[index] = request;
      }
    }

    return { x, y, sample, data: await request };
  }

  private async _readRaster(
    imageWindow: number[],
    samples: number[],
    valueArrays: TypedArray | TypedArray[],
    interleave: boolean,
    poolOrDecoder: DecoderWorker | BaseDecoder,
    width?: number,
    height?: number,
    resampleMethod?: string,
    signal?: AbortSignal,
  ): Promise<ReadRasterResult> {
    const tileWidth = this.getTileWidth();
    const tileHeight = this.getTileHeight();
    const imageWidth = this.getWidth();
    const imageHeight = this.getHeight();

    const minXTile = Math.max(Math.floor(imageWindow[0] / tileWidth), 0);
    const maxXTile = Math.min(
      Math.ceil(imageWindow[2] / tileWidth),
      Math.ceil(imageWidth / tileWidth),
    );
    const minYTile = Math.max(Math.floor(imageWindow[1] / tileHeight), 0);
    const maxYTile = Math.min(
      Math.ceil(imageWindow[3] / tileHeight),
      Math.ceil(imageHeight / tileHeight),
    );
    const windowWidth = imageWindow[2] - imageWindow[0];
    const windowHeight = imageWindow[3] - imageWindow[1];
    const imageBytesPerPixel = this.getBytesPerPixel();

    const bitsPerSampleArr =
      this.planarConfiguration === 1
        ? ((await this.fileDirectory.loadValue('BitsPerSample')) as ArrayLike<number> | undefined)
        : undefined;
    if (
      this.planarConfiguration === 1 &&
      (!bitsPerSampleArr || typeof bitsPerSampleArr !== 'object')
    ) {
      throw new Error('Expected BitsPerSample to be an array or typed array.');
    }

    const sampleFormat0 = this.getSampleFormat(0);
    const bitsPerSample0 = this.getBitsPerSample(0);
    const normalizedBuffer = needsNormalization(sampleFormat0, bitsPerSample0);
    // normalizeArray() produces host-endian buffers; otherwise decoded tiles keep TIFF endianness.
    const bufferIsHostEndian = normalizedBuffer || this.littleEndian === HOST_LITTLE_ENDIAN;
    const effectiveLittleEndian = normalizedBuffer ? HOST_LITTLE_ENDIAN : this.littleEndian;

    const srcSampleOffsets: number[] = [];
    const sampleReaders: SampleReader[] = [];
    const sampleByteSizes: number[] = [];
    let uniformSamples = true;

    for (let i = 0; i < samples.length; ++i) {
      const sample = samples[i];
      sampleByteSizes.push(this.getSampleByteSize(sample));
      if (this.planarConfiguration === 1) {
        if (normalizedBuffer) {
          let offsetBytes = 0;
          for (let k = 0; k < sample; ++k) {
            offsetBytes += this.getSampleByteSize(k);
          }
          srcSampleOffsets.push(offsetBytes);
        } else {
          srcSampleOffsets.push(sumSlice(bitsPerSampleArr as ArrayLike<number>, 0, sample) / 8);
        }
      } else {
        srcSampleOffsets.push(0);
      }
      if (
        this.getSampleFormat(sample) !== sampleFormat0 ||
        this.getBitsPerSample(sample) !== bitsPerSample0
      ) {
        uniformSamples = false;
      }
      sampleReaders.push(this.getReaderForSample(sample));
    }

    const samplesPerPixel = this.getSamplesPerPixel();
    const allSamplesInOrder =
      samples.length === samplesPerPixel && samples.every((s, idx) => s === idx);
    const canFastInterleaveContiguous =
      interleave &&
      this.planarConfiguration === 1 &&
      allSamplesInOrder &&
      uniformSamples &&
      (sampleByteSizes[0] === 1 || bufferIsHostEndian) &&
      (valueArrays as TypedArray).BYTES_PER_ELEMENT === sampleByteSizes[0] &&
      imageBytesPerPixel === sampleByteSizes[0] * samplesPerPixel;

    const promises: Promise<void>[] = [];

    for (let yTile = minYTile; yTile < maxYTile; ++yTile) {
      for (let xTile = minXTile; xTile < maxXTile; ++xTile) {
        if (canFastInterleaveContiguous) {
          const target = valueArrays as TypedArray;
          promises.push(
            this.getTileOrStrip(xTile, yTile, 0, poolOrDecoder, signal).then((tile) => {
              const region = computeTileWindowRegion(
                tile.x,
                tile.y,
                tileWidth,
                tileHeight,
                this.getBlockHeight(tile.y),
                imageWidth,
                imageHeight,
                imageWindow,
                tile.data.byteLength,
                imageBytesPerPixel,
              );
              if (!region) {
                return;
              }
              copyContiguousRows(
                tile.data,
                target.buffer,
                target.byteOffset,
                region.effectiveTileWidth * imageBytesPerPixel,
                windowWidth * imageBytesPerPixel,
                region.xStart * imageBytesPerPixel,
                (region.xStart + region.xDstOffset) * imageBytesPerPixel,
                (region.xEnd - region.xStart) * imageBytesPerPixel,
                region.yStart,
                region.yEnd,
                region.yDstOffset,
              );
            }),
          );
          continue;
        }

        let tilePromise: Promise<DecodedTile> | undefined =
          this.planarConfiguration === 1
            ? this.getTileOrStrip(xTile, yTile, 0, poolOrDecoder, signal)
            : undefined;

        for (let si = 0; si < samples.length; ++si) {
          const sample = samples[si];
          const byteSize = sampleByteSizes[si];
          const sampleBytesPerPixel =
            this.planarConfiguration === 2 ? byteSize : imageBytesPerPixel;
          if (this.planarConfiguration === 2) {
            tilePromise = this.getTileOrStrip(xTile, yTile, sample, poolOrDecoder, signal);
          }
          if (!tilePromise) {
            throw new Error('Could not get tile or strip data.');
          }

          const sampleOffset = srcSampleOffsets[si];
          const target = interleave
            ? (valueArrays as TypedArray)
            : (valueArrays as TypedArray[])[si];
          const canBitCopy =
            (byteSize === 1 || bufferIsHostEndian) &&
            target.BYTES_PER_ELEMENT === byteSize &&
            (!interleave || uniformSamples) &&
            sampleOffset % byteSize === 0 &&
            sampleBytesPerPixel % byteSize === 0 &&
            (byteSize === 1 || byteSize === 2 || byteSize === 4 || byteSize === 8);

          promises.push(
            tilePromise.then((tile) => {
              const region = computeTileWindowRegion(
                tile.x,
                tile.y,
                tileWidth,
                tileHeight,
                this.getBlockHeight(tile.y),
                imageWidth,
                imageHeight,
                imageWindow,
                tile.data.byteLength,
                sampleBytesPerPixel,
              );
              if (!region) {
                return;
              }

              if (canBitCopy) {
                if (!interleave && sampleBytesPerPixel === byteSize && sampleOffset === 0) {
                  copyContiguousRows(
                    tile.data,
                    target.buffer,
                    target.byteOffset,
                    region.effectiveTileWidth * byteSize,
                    windowWidth * byteSize,
                    region.xStart * byteSize,
                    (region.xStart + region.xDstOffset) * byteSize,
                    (region.xEnd - region.xStart) * byteSize,
                    region.yStart,
                    region.yEnd,
                    region.yDstOffset,
                  );
                } else {
                  copyStridedByWidth(
                    byteSize,
                    tile.data,
                    target.buffer,
                    target.byteOffset,
                    region,
                    windowWidth,
                    sampleBytesPerPixel / byteSize,
                    sampleOffset / byteSize,
                    interleave ? samples.length : 1,
                    interleave ? si : 0,
                  );
                }
                return;
              }

              copyWithDataView(
                tile.data,
                target,
                sampleReaders[si],
                effectiveLittleEndian,
                region,
                windowWidth,
                sampleBytesPerPixel,
                sampleOffset,
                interleave ? samples.length : 1,
                interleave ? si : 0,
              );
            }),
          );
        }
      }
    }

    await Promise.all(promises);

    if ((width && windowWidth !== width) || (height && windowHeight !== height)) {
      const targetWidth = width ?? windowWidth;
      const targetHeight = height ?? windowHeight;
      const noData = this.getGDALNoData();
      const resampled = (
        interleave
          ? resampleInterleaved(
              valueArrays as TypedArray,
              windowWidth,
              windowHeight,
              targetWidth,
              targetHeight,
              samples.length,
              resampleMethod,
              noData,
            )
          : resample(
              valueArrays as TypedArray[],
              windowWidth,
              windowHeight,
              targetWidth,
              targetHeight,
              resampleMethod,
              noData,
            )
      ) as ReadRasterResult;
      resampled.width = targetWidth;
      resampled.height = targetHeight;
      return resampled;
    }

    const result = valueArrays as ReadRasterResult;
    result.width = width || windowWidth;
    result.height = height || windowHeight;
    return result;
  }

  /**
   * Reads raster pixel values for the requested window and sample bands, optionally
   * interleaving bands, resampling to target dimensions, or decoding via a worker pool.
   *
   * @param options - Raster reading options.
   * @returns Planar array of band `TypedArray`s or a single interleaved `TypedArray`,
   * annotated with `width` and `height`.
   */
  readRasters(
    options: ReadRastersOptions & { interleave: true },
  ): Promise<TypedArrayWithDimensions>;
  readRasters(
    options: ReadRastersOptions & { interleave: false },
  ): Promise<TypedArrayArrayWithDimensions>;
  readRasters(options: ReadRastersOptions & { interleave: boolean }): Promise<ReadRasterResult>;
  readRasters(options?: ReadRastersOptions): Promise<TypedArrayArrayWithDimensions>;
  async readRasters(options: ReadRastersOptions = {}): Promise<ReadRasterResult> {
    const {
      window: wnd,
      samples: inputSamples,
      pool = null,
      width,
      height,
      resampleMethod,
      fillValue,
      signal,
    } = options;
    const samples = inputSamples ? [...inputSamples] : [];
    const interleave = Boolean('interleave' in options && options.interleave);
    const imageWindow = wnd || [0, 0, this.getWidth(), this.getHeight()];

    if (imageWindow[0] > imageWindow[2] || imageWindow[1] > imageWindow[3]) {
      throw new Error('Invalid subsets');
    }

    const numPixels = (imageWindow[2] - imageWindow[0]) * (imageWindow[3] - imageWindow[1]);
    const samplesPerPixel = this.getSamplesPerPixel();

    if (samples.length === 0) {
      for (let i = 0; i < samplesPerPixel; ++i) {
        samples.push(i);
      }
    } else {
      for (const sample of samples) {
        if (sample >= samplesPerPixel) {
          throw new RangeError(`Invalid sample index '${sample}'.`);
        }
      }
    }

    let valueArrays: TypedArray | TypedArray[];
    if (interleave) {
      const sampleFormat = this.fileDirectory.getValue('SampleFormat') as
        | ArrayLike<number>
        | number
        | undefined;
      const format =
        typeof sampleFormat === 'number'
          ? sampleFormat
          : sampleFormat && sampleFormat.length > 0
            ? Math.max(...Array.from(sampleFormat, Number))
            : 1;
      if (format !== 1 && format !== 2 && format !== 3) {
        throw new Error('Unsupported sample format for interleaved data. Must be 1, 2, or 3.');
      }
      const bitsPerSampleRaw = this.fileDirectory.getValue('BitsPerSample') as
        | ArrayLike<number>
        | undefined;
      const bitsPerSample = bitsPerSampleRaw
        ? Math.max(...Array.from(bitsPerSampleRaw, Number))
        : 8;
      valueArrays = arrayForType(format, bitsPerSample, numPixels * samples.length);
      if (fillValue !== undefined && fillValue !== 0 && fillValue !== 0n) {
        if (Array.isArray(fillValue)) {
          throw new Error('When reading interleaved data, fillValue must be a single value.');
        }
        fillTypedArray(valueArrays, fillValue);
      }
    } else {
      valueArrays = [];
      for (let i = 0; i < samples.length; ++i) {
        const valueArray = this.getArrayForSample(samples[i], numPixels);
        if (Array.isArray(fillValue) && i < fillValue.length) {
          fillTypedArray(valueArray, fillValue[i]);
        } else if (
          fillValue !== undefined &&
          !Array.isArray(fillValue) &&
          fillValue !== 0 &&
          fillValue !== 0n
        ) {
          fillTypedArray(valueArray, fillValue);
        }
        valueArrays.push(valueArray);
      }
    }

    const compression = Number(this.fileDirectory.getValue('Compression') || 1);
    const decoderParameters = await getDecoderParameters(
      compression,
      this.fileDirectory,
      this.littleEndian,
    );
    const poolOrDecoder = pool
      ? pool.bindParameters(compression, decoderParameters)
      : await getDecoder(compression, decoderParameters);

    return this._readRaster(
      imageWindow,
      samples,
      valueArrays,
      interleave,
      poolOrDecoder,
      width,
      height,
      resampleMethod,
      signal,
    );
  }

  /**
   * Reads raster data and converts it into 8-bit RGB (or RGBA when `enableAlpha` is enabled)
   * according to the image's `PhotometricInterpretation` tag.
   *
   * @param options - RGB reading options.
   * @returns Planar `[R, G, B]` arrays or a single interleaved RGB(A) `TypedArray`,
   * annotated with `width` and `height`.
   */
  readRGB(options: ReadRGBOptions & { interleave: true }): Promise<TypedArrayWithDimensions>;
  readRGB(options: ReadRGBOptions & { interleave: false }): Promise<TypedArrayArrayWithDimensions>;
  readRGB(options: ReadRGBOptions & { interleave: boolean }): Promise<ReadRasterResult>;
  readRGB(options?: ReadRGBOptions): Promise<TypedArrayArrayWithDimensions>;
  async readRGB(options: ReadRGBOptions = {}): Promise<ReadRasterResult> {
    const {
      window,
      pool = null,
      width,
      height,
      resampleMethod,
      enableAlpha = false,
      signal,
    } = options;
    const interleave = ('interleave' in options && options.interleave) ?? false;
    const imageWindow = window || [0, 0, this.getWidth(), this.getHeight()];

    if (imageWindow[0] > imageWindow[2] || imageWindow[1] > imageWindow[3]) {
      throw new Error('Invalid subsets');
    }

    const pi = this.fileDirectory.getValue('PhotometricInterpretation');

    if (pi === photometricInterpretations.RGB) {
      let samples = [0, 1, 2];
      const extraSamples = this.fileDirectory.getValue('ExtraSamples') as
        | ArrayLike<number>
        | undefined;
      if (extraSamples && extraSamples[0] !== ExtraSamplesValues.Unspecified && enableAlpha) {
        const bitsPerSample = (this.fileDirectory.getValue('BitsPerSample') ||
          []) as ArrayLike<number>;
        samples = Array.from({ length: bitsPerSample.length }, (_, i) => i);
      }
      return this.readRasters({
        window,
        interleave,
        samples,
        pool,
        width,
        height,
        resampleMethod,
        signal,
      });
    }

    let samples: number[];
    switch (pi) {
      case photometricInterpretations.WhiteIsZero:
      case photometricInterpretations.BlackIsZero:
      case photometricInterpretations.Palette:
        samples = [0];
        break;
      case photometricInterpretations.CMYK:
        samples = [0, 1, 2, 3];
        break;
      case photometricInterpretations.YCbCr:
      case photometricInterpretations.CIELab:
        samples = [0, 1, 2];
        break;
      default:
        throw new Error('Invalid or unsupported photometric interpretation.');
    }

    const raster = await this.readRasters({
      window: imageWindow,
      interleave: true,
      samples,
      pool,
      width,
      height,
      resampleMethod,
      signal,
    });

    const max = 2 ** this.getBitsPerSample(0) - 1;
    let data: Uint8Array | Uint8ClampedArray | TypedArray[];
    switch (pi) {
      case photometricInterpretations.WhiteIsZero:
        data = fromWhiteIsZero(raster, max);
        break;
      case photometricInterpretations.BlackIsZero:
        data = fromBlackIsZero(raster, max);
        break;
      case photometricInterpretations.Palette:
        data = fromPalette(raster, (await this.fileDirectory.loadValue('ColorMap')) as Uint16Array);
        break;
      case photometricInterpretations.CMYK:
        data = fromCMYK(raster);
        break;
      case photometricInterpretations.YCbCr:
        data = fromYCbCr(raster);
        break;
      case photometricInterpretations.CIELab:
        data = fromCIELab(raster);
        break;
      default:
        throw new Error('Unsupported photometric interpretation.');
    }

    if (!interleave) {
      const rgb = data as Uint8Array | Uint8ClampedArray;
      const channelLength = rgb.length / 3;
      const red = new Uint8Array(channelLength);
      const green = new Uint8Array(channelLength);
      const blue = new Uint8Array(channelLength);
      for (let i = 0, j = 0; i < rgb.length; i += 3, ++j) {
        red[j] = rgb[i];
        green[j] = rgb[i + 1];
        blue[j] = rgb[i + 2];
      }
      data = [red, green, blue];
    }

    const result = data as ReadRasterResult;
    result.width = raster.width;
    result.height = raster.height;
    return result;
  }

  /**
   * Returns all georeferencing tie points parsed from the `ModelTiepoint` tag.
   */
  async getTiePoints(): Promise<TiePoint[]> {
    if (!this.fileDirectory.hasTag('ModelTiepoint')) {
      return [];
    }
    const modelTiePoint = (await this.fileDirectory.loadValue('ModelTiepoint')) as
      | ArrayLike<number>
      | undefined;
    if (!modelTiePoint || typeof modelTiePoint !== 'object') {
      throw new Error('Expected ModelTiepoint to be an array or typed array.');
    }

    const tiePoints: TiePoint[] = [];
    for (let i = 0; i < modelTiePoint.length; i += 6) {
      tiePoints.push({
        i: modelTiePoint[i],
        j: modelTiePoint[i + 1],
        k: modelTiePoint[i + 2],
        x: modelTiePoint[i + 3],
        y: modelTiePoint[i + 4],
        z: modelTiePoint[i + 5],
      });
    }
    return tiePoints;
  }

  /**
   * Parses the XML `GDAL_METADATA` tag (Tag 42112) into a key-value map.
   *
   * @param sample - Optional zero-based band index to filter `<Item sample="...">` entries;
   * pass `null` (default) for dataset-level metadata items without a `sample` attribute.
   * @returns Metadata map, or `null` if the tag is absent.
   */
  async getGDALMetadata(sample: number | null = null): Promise<Record<string, string> | null> {
    if (!this.fileDirectory.hasTag('GDAL_METADATA')) {
      return null;
    }
    const rawXml = (await this.fileDirectory.loadValue('GDAL_METADATA')) as string;
    const items = findTagsByName(rawXml, 'Item').filter((item) =>
      sample === null
        ? getAttribute(item, 'sample') === undefined
        : Number(getAttribute(item, 'sample')) === sample,
    );

    const metadata: Record<string, string> = {};
    for (const item of items) {
      const name = getAttribute(item, 'name');
      if (name !== undefined) {
        metadata[name] = item.inner;
      }
    }
    return metadata;
  }

  /**
   * Returns the numeric NoData sentinel parsed from `GDAL_NODATA` (Tag 42113), or `null` if absent.
   */
  getGDALNoData(): number | null {
    const str =
      this.fileDirectory.hasTag('GDAL_NODATA') &&
      (this.fileDirectory.getValue('GDAL_NODATA') as string | undefined);
    if (!str) {
      return null;
    }
    const clean = str.endsWith('\u0000') ? str.slice(0, -1) : str;
    return clean ? Number(clean) : null;
  }

  /**
   * Computes the `[originX, originY, originZ]` model-space coordinate of pixel `(0, 0, 0)`.
   *
   * @throws {@link Error} If the image lacks an affine geotransform.
   */
  getOrigin(): [number, number, number] {
    const tiePoints = this.fileDirectory.getValue('ModelTiepoint') as ArrayLike<number> | undefined;
    const modelPixelScale = this.fileDirectory.getValue('ModelPixelScale') as
      | ArrayLike<number>
      | undefined;
    const modelTransformation = this.fileDirectory.getValue('ModelTransformation') as
      | ArrayLike<number>
      | undefined;

    if (tiePoints && tiePoints.length === 6 && modelPixelScale) {
      return [
        tiePoints[3] - tiePoints[0] * modelPixelScale[0],
        tiePoints[4] + tiePoints[1] * modelPixelScale[1],
        tiePoints[5] - tiePoints[2] * (modelPixelScale[2] || 0),
      ];
    }
    if (
      tiePoints &&
      tiePoints.length === 6 &&
      tiePoints[0] === 0 &&
      tiePoints[1] === 0 &&
      tiePoints[2] === 0
    ) {
      return [tiePoints[3], tiePoints[4], tiePoints[5]];
    }
    if (modelTransformation) {
      return [modelTransformation[3], modelTransformation[7], modelTransformation[11]];
    }
    throw new Error('The image does not have an affine transformation.');
  }

  /**
   * Returns the `[resX, resY, resZ]` pixel size in model coordinates.
   *
   * @param referenceImage - Optional full-resolution image used to derive overview resolution
   * when this image does not define its own scale or transformation matrix.
   * @throws {@link Error} If resolution cannot be determined.
   */
  getResolution(referenceImage: GeoTIFFImage | null = null): [number, number, number] {
    const modelPixelScale = this.fileDirectory.getValue('ModelPixelScale') as
      | ArrayLike<number>
      | undefined;
    const modelTransformation = this.fileDirectory.getValue('ModelTransformation') as
      | ArrayLike<number>
      | undefined;

    if (modelPixelScale) {
      return [modelPixelScale[0], -modelPixelScale[1], modelPixelScale[2]];
    }
    if (modelTransformation) {
      if (modelTransformation[1] === 0 && modelTransformation[4] === 0) {
        return [modelTransformation[0], modelTransformation[5], modelTransformation[10]];
      }
      return [
        Math.hypot(modelTransformation[0], modelTransformation[4]),
        -Math.hypot(modelTransformation[1], modelTransformation[5]),
        modelTransformation[10],
      ];
    }
    if (referenceImage) {
      const [refResX, refResY, refResZ] = referenceImage.getResolution();
      return [
        (refResX * referenceImage.getWidth()) / this.getWidth(),
        (refResY * referenceImage.getHeight()) / this.getHeight(),
        (refResZ * referenceImage.getWidth()) / this.getWidth(),
      ];
    }
    throw new Error('The image does not have an affine transformation.');
  }

  /**
   * Returns `true` when `GTRasterTypeGeoKey` indicates `RasterPixelIsArea` (`1`).
   */
  pixelIsArea(): boolean {
    return this.getGeoKeys()?.GTRasterTypeGeoKey === 1;
  }

  /**
   * Computes the image's model-space bounding box `[minX, minY, maxX, maxY]`.
   *
   * @param tilegrid - When `true`, computes the bounding box from origin + resolution
   * rather than projecting all four corners through `ModelTransformation`.
   */
  getBoundingBox(tilegrid = false): [number, number, number, number] {
    const height = this.getHeight();
    const width = this.getWidth();
    const modelTransformation = this.fileDirectory.getValue('ModelTransformation') as
      | ArrayLike<number>
      | undefined;

    if (modelTransformation && !tilegrid) {
      const [a, b, , d, e, f, , h] = Array.from(modelTransformation);
      const corners: Array<[number, number]> = [
        [0, 0],
        [0, height],
        [width, 0],
        [width, height],
      ];
      const xs = corners.map(([i, j]) => d + a * i + b * j);
      const ys = corners.map(([i, j]) => h + e * i + f * j);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }

    const [x1, y1] = this.getOrigin();
    const [resX, resY] = this.getResolution();
    const x2 = x1 + resX * width;
    const y2 = y1 + resY * height;
    return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
  }
}

export default GeoTIFFImage;
