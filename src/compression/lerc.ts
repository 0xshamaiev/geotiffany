import { ZSTDDecoder } from 'zstddec';
import loadLerc from '#lerc-loader';
import { LercAddCompression, LercParameters } from '../globals.js';
import BaseDecoder from './basedecoder.js';
import { inflate } from './deflate.js';

export const zstd = new ZSTDDecoder();

export default class LercDecoder extends BaseDecoder {
  override async decodeBlock(buffer: ArrayBuffer): Promise<ArrayBuffer> {
    const addCompression = this.parameters.LercParameters?.[LercParameters.AddCompression];

    let decoded: Uint8Array = new Uint8Array(buffer);
    switch (addCompression) {
      case LercAddCompression.None:
      case undefined:
        break;
      case LercAddCompression.Deflate:
        decoded = new Uint8Array(await inflate(decoded as Uint8Array<ArrayBuffer>));
        break;
      case LercAddCompression.Zstandard:
        decoded = zstd.decode(decoded);
        break;
      default:
        throw new Error(
          `Unsupported LERC additional compression method identifier: ${addCompression}`,
        );
    }

    const decode = await loadLerc();
    const {
      pixels: [pixels],
    } = decode(decoded, {
      returnInterleaved: this.parameters.planarConfiguration === 1,
    });
    const { buffer: pixelBuffer, byteOffset, byteLength } = pixels;
    return byteLength === pixelBuffer.byteLength
      ? (pixelBuffer as ArrayBuffer)
      : (pixelBuffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer);
  }
}
