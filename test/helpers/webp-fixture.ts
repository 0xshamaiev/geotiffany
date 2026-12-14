// 2x2 lossless VP8L WebP with 4 distinct opaque RGBA pixels:
// (0,0) = [255, 0, 0, 255], (1,0) = [0, 255, 0, 255]
// (0,1) = [0, 0, 255, 255], (1,1) = [255, 255, 0, 255]
export const WEBP_2X2_LOSSLESS = new Uint8Array([
  82, 73, 70, 70, 44, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 76, 31, 0, 0, 0, 47, 1, 64, 0, 0, 31, 32,
  16, 72, 218, 31, 122, 141, 249, 23, 16, 20, 249, 63, 218, 252, 7, 95, 36, 224, 7, 8, 17, 253, 15,
  1, 0,
]);

export const WEBP_2X2_RGBA_EXPECTED = new Uint8Array([
  255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255,
]);

export const WEBP_2X2_RGB_EXPECTED = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]);

const TYPE_SHORT = 3;
const TYPE_LONG = 4;

/**
 * Construct a minimal little-endian classic TIFF containing the 2x2 WebP strip
 * using TIFF Compression 50001 (WebP / WebImageDecoder).
 */
export function buildWebPTiff(samplesPerPixel: 3 | 4 = 4): ArrayBuffer {
  const ifdOffset = 8;
  const numEntries = 10;
  const ifdSize = 2 + numEntries * 12 + 4;
  const bitsPerSampleOffset = ifdOffset + ifdSize;
  const bitsPerSampleBytes = samplesPerPixel * 2;
  const stripOffset = bitsPerSampleOffset + bitsPerSampleBytes;
  const totalBytes = stripOffset + WEBP_2X2_LOSSLESS.byteLength;

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // TIFF Header (little-endian 'II', magic 42, first IFD offset 8)
  view.setUint16(0, 0x4949, false);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);

  let pos = ifdOffset;
  view.setUint16(pos, numEntries, true);
  pos += 2;

  const writeEntry = (tag: number, type: number, count: number, value: number): void => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    if (type === TYPE_SHORT && count === 1) {
      view.setUint16(pos + 8, value, true);
      view.setUint16(pos + 10, 0, true);
    } else {
      view.setUint32(pos + 8, value, true);
    }
    pos += 12;
  };

  // Tags must be in ascending numeric order
  writeEntry(256, TYPE_SHORT, 1, 2); // ImageWidth
  writeEntry(257, TYPE_SHORT, 1, 2); // ImageLength
  writeEntry(258, TYPE_SHORT, samplesPerPixel, bitsPerSampleOffset); // BitsPerSample
  writeEntry(259, TYPE_SHORT, 1, 50001); // Compression = WebP
  writeEntry(262, TYPE_SHORT, 1, 2); // PhotometricInterpretation = RGB
  writeEntry(273, TYPE_LONG, 1, stripOffset); // StripOffsets
  writeEntry(277, TYPE_SHORT, 1, samplesPerPixel); // SamplesPerPixel
  writeEntry(278, TYPE_SHORT, 1, 2); // RowsPerStrip
  writeEntry(279, TYPE_LONG, 1, WEBP_2X2_LOSSLESS.byteLength); // StripByteCounts
  writeEntry(284, TYPE_SHORT, 1, 1); // PlanarConfiguration = Chunky

  // Next IFD offset = 0
  view.setUint32(pos, 0, true);

  // Out-of-line BitsPerSample shorts: [8, 8, 8] or [8, 8, 8, 8]
  for (let i = 0; i < samplesPerPixel; i++) {
    view.setUint16(bitsPerSampleOffset + i * 2, 8, true);
  }

  // WebP strip payload
  bytes.set(WEBP_2X2_LOSSLESS, stripOffset);

  return buffer;
}
