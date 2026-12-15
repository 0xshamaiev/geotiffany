import BaseDecoder, { type BaseDecoderParameters } from './basedecoder.js';

/**
 * Decoder for browser-native image encodings such as WebP (`Compression = 50001`),
 * powered by `createImageBitmap` and a 2D `<canvas>` or `OffscreenCanvas`.
 */
export default class WebImageDecoder extends BaseDecoder {
  constructor(parameters: BaseDecoderParameters) {
    super(parameters);
    if (typeof createImageBitmap === 'undefined') {
      throw new Error('Cannot decode WebImage as `createImageBitmap` is not available');
    }
    if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') {
      throw new Error(
        'Cannot decode WebImage as neither `document` nor `OffscreenCanvas` is not available',
      );
    }
  }

  override async decodeBlock(buffer: ArrayBuffer): Promise<ArrayBuffer> {
    const imageBitmap = await createImageBitmap(new Blob([buffer]));

    let canvas: HTMLCanvasElement | OffscreenCanvas;
    if (typeof document !== 'undefined') {
      canvas = document.createElement('canvas');
      canvas.width = imageBitmap.width;
      canvas.height = imageBitmap.height;
    } else {
      canvas = new OffscreenCanvas(imageBitmap.width, imageBitmap.height);
    }

    const ctx = canvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) {
      throw new Error('Could not obtain 2D rendering context for WebImage decoding');
    }
    ctx.drawImage(imageBitmap, 0, 0);
    const imageData = ctx.getImageData(0, 0, imageBitmap.width, imageBitmap.height).data;

    const samplesPerPixel = this.parameters.samplesPerPixel || 4;
    if (samplesPerPixel === 4) {
      return imageData.buffer;
    }
    if (samplesPerPixel === 3) {
      const rgb = new Uint8ClampedArray(imageBitmap.width * imageBitmap.height * 3);
      for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
        rgb[i] = imageData[j];
        rgb[i + 1] = imageData[j + 1];
        rgb[i + 2] = imageData[j + 2];
      }
      return rgb.buffer;
    }
    throw new Error(`Unsupported SamplesPerPixel value: ${samplesPerPixel}`);
  }
}
