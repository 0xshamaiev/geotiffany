import type { HuffmanNode } from './constants.js';

interface TreeCursor {
  children: HuffmanNode;
  index: number;
}

/**
 * Constructs a binary lookup tree from a JPEG `DHT` code-length histogram and symbol table.
 *
 * @param codeLengths - 16-byte array where entry `i` is the number of codes of length `i + 1`.
 * @param values - Ordered symbol values matching the code lengths.
 * @returns Root {@link HuffmanNode} of the decoding tree.
 */
export function buildHuffmanTable(codeLengths: Uint8Array, values: Uint8Array): HuffmanNode {
  let symbolIndex = 0;
  const stack: TreeCursor[] = [];
  let maxLength = 16;
  while (maxLength > 0 && !codeLengths[maxLength - 1]) {
    --maxLength;
  }
  stack.push({ children: [], index: 0 });

  let cursor: TreeCursor | undefined = stack[0];
  let child: TreeCursor;

  for (let i = 0; i < maxLength; i++) {
    for (let j = 0; j < codeLengths[i]; j++) {
      cursor = stack.pop();
      if (!cursor) {
        throw new Error('buildHuffmanTable: codeLength mismatch');
      }
      cursor.children[cursor.index] = values[symbolIndex];
      while (cursor.index > 0) {
        cursor = stack.pop();
        if (!cursor) {
          throw new Error('buildHuffmanTable: codeLength mismatch');
        }
      }
      cursor.index++;
      stack.push(cursor);
      while (stack.length <= i) {
        child = { children: [], index: 0 };
        stack.push(child);
        cursor.children[cursor.index] = child.children;
        cursor = child;
      }
      symbolIndex++;
    }
    if (i + 1 < maxLength) {
      child = { children: [], index: 0 };
      stack.push(child);
      cursor.children[cursor.index] = child.children;
      cursor = child;
    }
  }
  return stack[0].children;
}
