import { DCT_ZIG_ZAG, type HuffmanNode, type JpegComponent, type JpegFrame } from './constants.js';

type BlockDecodeFn = (component: JpegComponent, zz: Int32Array) => void;

/**
 * Decodes an entropy-coded JPEG scan segment (`SOS`) into the component 8x8 DCT coefficient blocks,
 * supporting both baseline sequential and progressive (DC/AC first & successive approximation) scans.
 *
 * @returns Number of bytes consumed from `data` starting at `initialOffset`.
 */
export function decodeScan(
  data: Uint8Array,
  initialOffset: number,
  frame: JpegFrame,
  components: JpegComponent[],
  resetInterval: number,
  spectralStart: number,
  spectralEnd: number,
  successivePrev: number,
  successive: number,
): number {
  const { mcusPerLine, progressive } = frame;
  if (components.length > 1 && (mcusPerLine === undefined || frame.mcusPerColumn === undefined)) {
    throw new Error('Missing MCU dimensions');
  }
  if (
    components.length === 1 &&
    (components[0].blocksPerLine === undefined || components[0].blocksPerColumn === undefined)
  ) {
    throw new Error('Missing block dimensions');
  }

  let offset = initialOffset;
  let bitsData = 0;
  let bitsCount = 0;

  function readBit(): number {
    if (bitsCount > 0) {
      bitsCount--;
      return (bitsData >> bitsCount) & 1;
    }
    bitsData = data[offset++];
    if (bitsData === 0xff) {
      const nextByte = data[offset++];
      if (nextByte) {
        throw new Error(`unexpected marker: ${((bitsData << 8) | nextByte).toString(16)}`);
      }
    }
    bitsCount = 7;
    return bitsData >>> 7;
  }

  function decodeHuffman(tree: HuffmanNode | undefined): number {
    if (!tree) {
      throw new Error('Huffman table not found');
    }
    let node: HuffmanNode = tree;
    while (true) {
      const next = node[readBit()];
      if (typeof next === 'number') {
        return next;
      }
      if (typeof next !== 'object') {
        throw new Error('invalid huffman sequence');
      }
      node = next;
    }
  }

  function receive(length: number): number {
    let n = 0;
    for (let rem = length; rem > 0; --rem) {
      n = (n << 1) | readBit();
    }
    return n;
  }

  function receiveAndExtend(length: number): number {
    const n = receive(length);
    return n >= 1 << (length - 1) ? n : n + (-1 << length) + 1;
  }

  function decodeBaseline(component: JpegComponent, zz: Int32Array): void {
    const t = decodeHuffman(component.huffmanTableDC);
    const diff = t === 0 ? 0 : receiveAndExtend(t);
    component.pred = (component.pred ?? 0) + diff;
    zz[0] = component.pred;

    let k = 1;
    while (k < 64) {
      const rs = decodeHuffman(component.huffmanTableAC);
      const s = rs & 15;
      const r = rs >> 4;
      if (s === 0) {
        if (r < 15) {
          break;
        }
        k += 16;
      } else {
        k += r;
        zz[DCT_ZIG_ZAG[k]] = receiveAndExtend(s);
        k++;
      }
    }
  }

  function decodeDCFirst(component: JpegComponent, zz: Int32Array): void {
    const t = decodeHuffman(component.huffmanTableDC);
    const value = receiveAndExtend(t);
    const diff = t === 0 ? 0 : value << successive;
    component.pred = (component.pred ?? 0) + diff;
    zz[0] = component.pred;
  }

  function decodeDCSuccessive(_component: JpegComponent, zz: Int32Array): void {
    zz[0] |= readBit() << successive;
  }

  let eobrun = 0;

  function decodeACFirst(component: JpegComponent, zz: Int32Array): void {
    if (eobrun > 0) {
      eobrun--;
      return;
    }
    let k = spectralStart;
    while (k <= spectralEnd) {
      const rs = decodeHuffman(component.huffmanTableAC);
      const s = rs & 15;
      const r = rs >> 4;
      if (s === 0) {
        if (r < 15) {
          eobrun = receive(r) + (1 << r) - 1;
          break;
        }
        k += 16;
      } else {
        k += r;
        zz[DCT_ZIG_ZAG[k]] = receiveAndExtend(s) * (1 << successive);
        k++;
      }
    }
  }

  let successiveACState = 0;
  let successiveACNextValue = 0;

  function decodeACSuccessive(component: JpegComponent, zz: Int32Array): void {
    let k = spectralStart;
    let r = 0;
    while (k <= spectralEnd) {
      const z = DCT_ZIG_ZAG[k];
      const direction = zz[z] < 0 ? -1 : 1;
      switch (successiveACState) {
        case 0: {
          const rs = decodeHuffman(component.huffmanTableAC);
          const s = rs & 15;
          r = rs >> 4;
          if (s === 0) {
            if (r < 15) {
              eobrun = receive(r) + (1 << r);
              successiveACState = 4;
            } else {
              r = 16;
              successiveACState = 1;
            }
          } else {
            if (s !== 1) {
              throw new Error('invalid ACn encoding');
            }
            successiveACNextValue = receiveAndExtend(s);
            successiveACState = r ? 2 : 3;
          }
          continue;
        }
        case 1:
        case 2:
          if (zz[z]) {
            zz[z] += (readBit() << successive) * direction;
          } else {
            r--;
            if (r === 0) {
              successiveACState = successiveACState === 2 ? 3 : 0;
            }
          }
          break;
        case 3:
          if (zz[z]) {
            zz[z] += (readBit() << successive) * direction;
          } else {
            zz[z] = successiveACNextValue << successive;
            successiveACState = 0;
          }
          break;
        case 4:
          if (zz[z]) {
            zz[z] += (readBit() << successive) * direction;
          }
          break;
      }
      k++;
    }
    if (successiveACState === 4) {
      eobrun--;
      if (eobrun === 0) {
        successiveACState = 0;
      }
    }
  }

  function decodeMcu(
    component: JpegComponent,
    decodeFunction: BlockDecodeFn,
    mcu: number,
    row: number,
    col: number,
  ): void {
    const blockRow = ((mcu / mcusPerLine) | 0) * component.v + row;
    const blockCol = (mcu % mcusPerLine) * component.h + col;
    if (!component.blocks) {
      throw new Error('Missing blocks');
    }
    decodeFunction(component, component.blocks[blockRow][blockCol]);
  }

  function decodeBlock(component: JpegComponent, decodeFunction: BlockDecodeFn, mcu: number): void {
    const blockRow = (mcu / component.blocksPerLine) | 0;
    const blockCol = mcu % component.blocksPerLine;
    if (!component.blocks) {
      throw new Error('Missing blocks');
    }
    decodeFunction(component, component.blocks[blockRow][blockCol]);
  }

  const componentsLength = components.length;
  const decodeFn: BlockDecodeFn = !progressive
    ? decodeBaseline
    : spectralStart === 0
      ? successivePrev === 0
        ? decodeDCFirst
        : decodeDCSuccessive
      : successivePrev === 0
        ? decodeACFirst
        : decodeACSuccessive;

  let mcu = 0;
  const mcuExpected =
    componentsLength === 1
      ? components[0].blocksPerLine * components[0].blocksPerColumn
      : mcusPerLine * frame.mcusPerColumn;
  const usedResetInterval = resetInterval || mcuExpected;

  while (mcu < mcuExpected) {
    for (let i = 0; i < componentsLength; i++) {
      components[i].pred = 0;
    }
    eobrun = 0;

    if (componentsLength === 1) {
      const component = components[0];
      for (let n = 0; n < usedResetInterval; n++) {
        decodeBlock(component, decodeFn, mcu++);
      }
    } else {
      for (let n = 0; n < usedResetInterval; n++) {
        for (let i = 0; i < componentsLength; i++) {
          const component = components[i];
          for (let j = 0; j < component.v; j++) {
            for (let k = 0; k < component.h; k++) {
              decodeMcu(component, decodeFn, mcu, j, k);
            }
          }
        }
        mcu++;
        if (mcu === mcuExpected) {
          break;
        }
      }
    }

    bitsCount = 0;
    const marker = (data[offset] << 8) | data[offset + 1];
    if (marker < 0xff00) {
      throw new Error('marker was not found');
    }
    if (marker >= 0xffd0 && marker <= 0xffd7) {
      offset += 2;
    } else {
      break;
    }
  }

  return offset - initialOffset;
}
