import BaseDecoder from './basedecoder.js';

const MIN_CODE_BITS = 9;
const MAX_CODE_BITS = 12;
const CLEAR_CODE = 256;
const EOI_CODE = 257;
const TABLE_SIZE = 4096;

/**
 * Reads an MSB-first variable-width LZW code (`bitLength` bits) starting at `bitPosition`.
 */
function readLzwCode(bytes: Uint8Array, bitPosition: number, bitLength: number): number {
  const byteIndex = Math.floor(bitPosition / 8);
  if (byteIndex >= bytes.length) {
    console.warn('ran off the end of the buffer before finding EOI_CODE (end on input code)');
    return EOI_CODE;
  }

  const bitOffset = bitPosition & 7;
  const firstBitsAvailable = 8 - bitOffset;
  const bitsAfterFirstByte = bitPosition + bitLength - (byteIndex + 1) * 8;
  const secondByteShift = Math.max(0, 8 * (byteIndex + 2) - (bitPosition + bitLength));
  const twoByteCapacity = (byteIndex + 2) * 8 - bitPosition;

  let code =
    (bytes[byteIndex] & ((1 << firstBitsAvailable) - 1)) << (bitLength - firstBitsAvailable);
  if (byteIndex + 1 < bytes.length) {
    code += (bytes[byteIndex + 1] >>> secondByteShift) << Math.max(0, bitLength - twoByteCapacity);
  }
  if (bitsAfterFirstByte > 8 && byteIndex + 2 < bytes.length) {
    const thirdByteShift = (byteIndex + 3) * 8 - (bitPosition + bitLength);
    code += bytes[byteIndex + 2] >>> thirdByteShift;
  }
  return code;
}

function appendReversed(dest: number[], reversed: number[]): void {
  for (let i = reversed.length - 1; i >= 0; i--) {
    dest.push(reversed[i]);
  }
}

function decompressLzw(input: ArrayBuffer): Uint8Array<ArrayBuffer> {
  const prefixTable = new Uint16Array(TABLE_SIZE);
  const suffixTable = new Uint8Array(TABLE_SIZE);
  for (let i = 0; i <= EOI_CODE; i++) {
    prefixTable[i] = TABLE_SIZE;
    suffixTable[i] = i;
  }

  let tableLength = 258;
  let codeBits = MIN_CODE_BITS;
  let bitPosition = 0;

  const bytes = new Uint8Array(input);
  const output: number[] = [];

  function resetTable(): void {
    tableLength = 258;
    codeBits = MIN_CODE_BITS;
  }

  function nextCode(): number {
    const code = readLzwCode(bytes, bitPosition, codeBits);
    bitPosition += codeBits;
    return code;
  }

  function addEntry(prefix: number, suffix: number): void {
    suffixTable[tableLength] = suffix;
    prefixTable[tableLength] = prefix;
    tableLength++;
  }

  function expandCodeReversed(code: number): number[] {
    const rev: number[] = [];
    for (let i = code; i !== TABLE_SIZE; i = prefixTable[i]) {
      rev.push(suffixTable[i]);
    }
    return rev;
  }

  let code = nextCode();
  let previousCode: number | undefined;

  while (code !== EOI_CODE) {
    if (code === CLEAR_CODE) {
      resetTable();
      do {
        code = nextCode();
      } while (code === CLEAR_CODE);

      if (code === EOI_CODE) {
        break;
      }
      if (code > CLEAR_CODE) {
        throw new Error(`corrupted code at scanline ${code}`);
      }
      appendReversed(output, expandCodeReversed(code));
      previousCode = code;
    } else if (code < tableLength) {
      const sequence = expandCodeReversed(code);
      appendReversed(output, sequence);
      if (previousCode !== undefined) {
        addEntry(previousCode, sequence[sequence.length - 1]);
      }
      previousCode = code;
    } else {
      if (previousCode === undefined) {
        throw new Error(`Invalid LZW code: ${code} with no previous code`);
      }
      const prevSequence = expandCodeReversed(previousCode);
      const firstChar = prevSequence[prevSequence.length - 1];
      appendReversed(output, prevSequence);
      output.push(firstChar);
      addEntry(previousCode, firstChar);
      previousCode = code;
    }

    if (tableLength + 1 >= 1 << codeBits) {
      if (codeBits === MAX_CODE_BITS) {
        previousCode = undefined;
      } else {
        codeBits++;
      }
    }
    code = nextCode();
  }

  return new Uint8Array(output);
}

/**
 * Decoder for TIFF LZW compression (`Compression = 5`, MSB-first 9..12-bit variable codes).
 */
export default class LZWDecoder extends BaseDecoder {
  override decodeBlock(buffer: ArrayBuffer): ArrayBuffer {
    return decompressLzw(buffer).buffer;
  }
}
