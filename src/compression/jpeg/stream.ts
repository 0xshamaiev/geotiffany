import {
  type AdobeInfo,
  DCT_ZIG_ZAG,
  type HuffmanNode,
  type JfifInfo,
  type JpegComponent,
  type JpegFrame,
} from './constants.js';
import { buildHuffmanTable } from './huffman.js';
import { buildComponentData } from './idct.js';
import { decodeScan } from './scan.js';

function prepareComponents(frame: JpegFrame): void {
  let maxH = 0;
  let maxV = 0;
  for (const component of Object.values(frame.components)) {
    if (maxH < component.h) maxH = component.h;
    if (maxV < component.v) maxV = component.v;
  }

  const mcusPerLine = Math.ceil(frame.samplesPerLine / 8 / maxH);
  const mcusPerColumn = Math.ceil(frame.scanLines / 8 / maxV);

  for (const component of Object.values(frame.components)) {
    const blocksPerLine = Math.ceil((Math.ceil(frame.samplesPerLine / 8) * component.h) / maxH);
    const blocksPerColumn = Math.ceil((Math.ceil(frame.scanLines / 8) * component.v) / maxV);
    const blocksPerLineForMcu = mcusPerLine * component.h;
    const blocksPerColumnForMcu = mcusPerColumn * component.v;

    const blocks: Int32Array[][] = [];
    for (let i = 0; i < blocksPerColumnForMcu; i++) {
      const row: Int32Array[] = [];
      for (let j = 0; j < blocksPerLineForMcu; j++) {
        row.push(new Int32Array(64));
      }
      blocks.push(row);
    }
    component.blocksPerLine = blocksPerLine;
    component.blocksPerColumn = blocksPerColumn;
    component.blocks = blocks;
  }

  frame.maxH = maxH;
  frame.maxV = maxV;
  frame.mcusPerLine = mcusPerLine;
  frame.mcusPerColumn = mcusPerColumn;
}

/**
 * Stateful JPEG marker stream parser supporting shared TIFF `JPEGTables` headers
 * reused across multiple tiles or strips via {@link resetFrames}.
 */
export class JpegStreamReader {
  jfif: JfifInfo | null = null;
  adobe: AdobeInfo | null = null;
  resetInterval = 0;
  quantizationTables: Int32Array[] = [];
  huffmanTablesAC: HuffmanNode[] = [];
  huffmanTablesDC: HuffmanNode[] = [];
  frames: JpegFrame[] = [];

  /** Clears decoded frame data while retaining parsed quantization and Huffman tables. */
  resetFrames(): void {
    this.frames = [];
  }

  /**
   * Parses a JPEG byte stream (either a standalone `JPEGTables` segment or a full tile/strip).
   *
   * @param data - Raw JPEG bytes starting with the `0xFFD8` (SOI) marker.
   */
  parse(data: Uint8Array): void {
    let offset = 0;

    const readUint16 = (): number => {
      const value = (data[offset] << 8) | data[offset + 1];
      offset += 2;
      return value;
    };

    const readDataBlock = (): Uint8Array => {
      const length = readUint16();
      const slice = data.subarray(offset, offset + length - 2);
      offset += slice.length;
      return slice;
    };

    if (readUint16() !== 0xffd8) {
      throw new Error('SOI not found');
    }

    let marker = readUint16();
    while (marker !== 0xffd9) {
      switch (marker) {
        case 0xff00:
          break;

        // APP0..APP15 and COM segments
        case 0xffe0:
        case 0xffe1:
        case 0xffe2:
        case 0xffe3:
        case 0xffe4:
        case 0xffe5:
        case 0xffe6:
        case 0xffe7:
        case 0xffe8:
        case 0xffe9:
        case 0xffea:
        case 0xffeb:
        case 0xffec:
        case 0xffed:
        case 0xffee:
        case 0xffef:
        case 0xfffe: {
          const appData = readDataBlock();
          if (
            marker === 0xffe0 &&
            appData[0] === 0x4a &&
            appData[1] === 0x46 &&
            appData[2] === 0x49 &&
            appData[3] === 0x46 &&
            appData[4] === 0
          ) {
            this.jfif = {
              version: { major: appData[5], minor: appData[6] },
              densityUnits: appData[7],
              xDensity: (appData[8] << 8) | appData[9],
              yDensity: (appData[10] << 8) | appData[11],
              thumbWidth: appData[12],
              thumbHeight: appData[13],
              thumbData: appData.subarray(14, 14 + 3 * appData[12] * appData[13]),
            };
          } else if (
            marker === 0xffee &&
            appData[0] === 0x41 &&
            appData[1] === 0x64 &&
            appData[2] === 0x6f &&
            appData[3] === 0x62 &&
            appData[4] === 0x65 &&
            appData[5] === 0
          ) {
            this.adobe = {
              version: appData[6],
              flags0: (appData[7] << 8) | appData[8],
              flags1: (appData[9] << 8) | appData[10],
              transformCode: appData[11],
            };
          }
          break;
        }

        // DQT (Define Quantization Table)
        case 0xffdb: {
          const tablesEnd = readUint16() + offset - 2;
          while (offset < tablesEnd) {
            const spec = data[offset++];
            const precision = spec >> 4;
            const tableData = new Int32Array(64);
            if (precision === 0) {
              for (let j = 0; j < 64; j++) tableData[DCT_ZIG_ZAG[j]] = data[offset++];
            } else if (precision === 1) {
              for (let j = 0; j < 64; j++) tableData[DCT_ZIG_ZAG[j]] = readUint16();
            } else {
              throw new Error('DQT: invalid table spec');
            }
            this.quantizationTables[spec & 15] = tableData;
          }
          break;
        }

        // SOF0 (Baseline), SOF1 (Extended), SOF2 (Progressive)
        case 0xffc0:
        case 0xffc1:
        case 0xffc2: {
          readUint16();
          const frame: JpegFrame = {
            extended: marker === 0xffc1,
            progressive: marker === 0xffc2,
            precision: data[offset++],
            scanLines: readUint16(),
            samplesPerLine: readUint16(),
            components: {},
            componentsOrder: [],
            maxH: 0,
            maxV: 0,
            mcusPerLine: 0,
            mcusPerColumn: 0,
          };
          const componentsCount = data[offset++];
          for (let i = 0; i < componentsCount; i++) {
            const componentId = data[offset];
            frame.componentsOrder.push(componentId);
            frame.components[componentId] = {
              h: data[offset + 1] >> 4,
              v: data[offset + 1] & 15,
              quantizationIdx: data[offset + 2],
              blocksPerLine: 0,
              blocksPerColumn: 0,
              blocks: [],
            };
            offset += 3;
          }
          prepareComponents(frame);
          this.frames.push(frame);
          break;
        }

        // DHT (Define Huffman Table)
        case 0xffc4: {
          const huffmanLength = readUint16();
          for (let i = 2; i < huffmanLength; ) {
            const spec = data[offset++];
            const codeLengths = new Uint8Array(16);
            let sum = 0;
            for (let j = 0; j < 16; j++, offset++) {
              codeLengths[j] = data[offset];
              sum += codeLengths[j];
            }
            const huffmanValues = new Uint8Array(sum);
            for (let j = 0; j < sum; j++, offset++) {
              huffmanValues[j] = data[offset];
            }
            i += 17 + sum;

            const table = buildHuffmanTable(codeLengths, huffmanValues);
            if (spec >> 4 === 0) {
              this.huffmanTablesDC[spec & 15] = table;
            } else {
              this.huffmanTablesAC[spec & 15] = table;
            }
          }
          break;
        }

        // DRI (Define Restart Interval)
        case 0xffdd:
          readUint16();
          this.resetInterval = readUint16();
          break;

        // SOS (Start of Scan)
        case 0xffda: {
          readUint16();
          const selectorsCount = data[offset++];
          const components: JpegComponent[] = [];
          const frame = this.frames[0];
          for (let i = 0; i < selectorsCount; i++) {
            const component = frame.components[data[offset++]];
            const tableSpec = data[offset++];
            component.huffmanTableDC = this.huffmanTablesDC[tableSpec >> 4];
            component.huffmanTableAC = this.huffmanTablesAC[tableSpec & 15];
            components.push(component);
          }
          const spectralStart = data[offset++];
          const spectralEnd = data[offset++];
          const successiveApproximation = data[offset++];
          offset += decodeScan(
            data,
            offset,
            frame,
            components,
            this.resetInterval,
            spectralStart,
            spectralEnd,
            successiveApproximation >> 4,
            successiveApproximation & 15,
          );
          break;
        }

        case 0xffff:
          if (data[offset] !== 0xff) {
            offset--;
          }
          break;

        default:
          if (data[offset - 3] === 0xff && data[offset - 2] >= 0xc0 && data[offset - 2] <= 0xfe) {
            offset -= 3;
            break;
          }
          throw new Error(`unknown JPEG marker ${marker.toString(16)}`);
      }
      marker = readUint16();
    }
  }

  /**
   * Reconstructs interleaved 8-bit component pixels from the parsed frame.
   *
   * @returns Interleaved pixel buffer (`width * height * components.length`).
   */
  getResult(): Uint8Array<ArrayBuffer> {
    const { frames } = this;
    if (frames.length === 0) {
      throw new Error('no frames were decoded');
    }
    if (frames.length > 1) {
      console.warn('more than one frame is not supported');
    }

    for (const frame of frames) {
      for (const component of Object.values(frame.components)) {
        if (typeof component.quantizationIdx === 'number') {
          component.quantizationTable = this.quantizationTables[component.quantizationIdx];
          delete component.quantizationIdx;
        }
      }
    }

    const frame = frames[0];
    if (!frame.maxH || !frame.maxV) {
      throw new Error('Invalid frame dimensions');
    }

    const { components, componentsOrder, samplesPerLine: width, scanLines: height } = frame;
    const outComponents = componentsOrder.map((id) => {
      const component = components[id];
      return {
        lines: buildComponentData(component),
        scaleX: component.h / frame.maxH,
        scaleY: component.v / frame.maxV,
      };
    });

    const out = new Uint8Array(width * height * outComponents.length);
    let oi = 0;
    for (let y = 0; y < height; ++y) {
      for (let x = 0; x < width; ++x) {
        for (let i = 0; i < outComponents.length; ++i) {
          const component = outComponents[i];
          out[oi++] = component.lines[0 | (y * component.scaleY)][0 | (x * component.scaleX)];
        }
      }
    }
    return out;
  }
}
