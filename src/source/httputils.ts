import type { SliceWithData } from '../types.js';
import { safeNumber } from '../utils.js';

const CRLFCRLF = '\r\n\r\n';

function parseHeaders(text: string): Record<string, string> {
  const entries: Array<[string, string]> = text
    .split('\r\n')
    .filter((line) => line.includes(':'))
    .map((line) => {
      const colonIndex = line.indexOf(':');
      const key = line.slice(0, colonIndex).trim().toLowerCase();
      const value = line.slice(colonIndex + 1).trim();
      return [key, value];
    });
  return Object.fromEntries(entries);
}

export interface ParsedContentType {
  type: string | null;
  params: Record<string, string>;
}

export function parseContentType(rawContentType: string | undefined): ParsedContentType {
  if (!rawContentType) {
    return { type: null, params: {} };
  }
  const [type, ...rawParams] = rawContentType.split(';').map((s) => s.trim());
  const paramsItems: Array<[string, string]> = rawParams
    .filter((param) => param.includes('='))
    .map((param) => {
      const eqIndex = param.indexOf('=');
      return [param.slice(0, eqIndex).trim(), param.slice(eqIndex + 1).trim()];
    });
  return { type: type ?? null, params: Object.fromEntries(paramsItems) };
}

export interface ParsedContentRange {
  start: bigint | null;
  end: bigint | null;
  total: bigint | null;
}

export function parseContentRange(rawContentRange: string | undefined): ParsedContentRange {
  if (!rawContentRange) {
    return { start: null, end: null, total: null };
  }

  const match = rawContentRange.match(/bytes (\d+)-(\d+)\/(\d+|\*)/);
  if (!match) {
    return { start: null, end: null, total: null };
  }

  const [, rawStart, rawEnd, rawTotal] = match;
  return {
    start: BigInt(rawStart),
    end: BigInt(rawEnd),
    total: rawTotal === '*' ? null : BigInt(rawTotal),
  };
}

export interface ParsedByteRange extends SliceWithData {
  headers: Record<string, string>;
  fileSize: bigint | null;
}

export function parseByteRanges(
  responseArrayBuffer: ArrayBuffer,
  boundary: string,
): ParsedByteRange[] {
  let offset = -1;
  const decoder = new TextDecoder('ascii');
  const out: ParsedByteRange[] = [];

  const startBoundary = `--${boundary}`;
  const endBoundary = `${startBoundary}--`;

  for (let i = 0; i < 10 && i + startBoundary.length <= responseArrayBuffer.byteLength; ++i) {
    const text = decoder.decode(new Uint8Array(responseArrayBuffer, i, startBoundary.length));
    if (text === startBoundary) {
      offset = i;
      break;
    }
  }

  if (offset === -1) {
    throw new Error('Could not find initial boundary');
  }

  while (offset < responseArrayBuffer.byteLength) {
    const text = decoder.decode(
      new Uint8Array(
        responseArrayBuffer,
        offset,
        Math.min(startBoundary.length + 1024, responseArrayBuffer.byteLength - offset),
      ),
    );

    if (text.length === 0 || text.startsWith(endBoundary)) {
      break;
    }

    if (!text.startsWith(startBoundary)) {
      throw new Error('Part does not start with boundary');
    }

    const innerText = text.slice(startBoundary.length + 2);
    if (innerText.length === 0) {
      break;
    }

    const endOfHeaders = innerText.indexOf(CRLFCRLF);
    const headers = parseHeaders(innerText.slice(0, endOfHeaders));
    const { start, end, total } = parseContentRange(headers['content-range']);
    if (start === null || end === null) {
      throw new Error('Invalid Content-Range header in multipart/byteranges part');
    }

    const startOfData = offset + startBoundary.length + 2 + endOfHeaders + CRLFCRLF.length;
    const length = safeNumber(end + 1n - start);
    out.push({
      headers,
      data: responseArrayBuffer.slice(startOfData, startOfData + length),
      offset: start,
      length,
      fileSize: total,
    });

    offset = startOfData + length + 2;
  }

  return out;
}
