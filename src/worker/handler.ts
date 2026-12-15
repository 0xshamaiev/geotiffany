import type { BaseDecoderParameters } from '../compression/basedecoder.js';
import { getDecoder } from '../compression/index.js';

export interface DecodeRequestMessage {
  jobId?: number;
  compression: number | undefined;
  decoderParameters: BaseDecoderParameters;
  buffer: ArrayBuffer;
  [key: string]: unknown;
}

export async function handleMessage(
  message: DecodeRequestMessage,
  respond: (payload: unknown, transfer?: ArrayBuffer[]) => void,
): Promise<void> {
  const { compression, decoderParameters, buffer, ...extra } = message;
  try {
    const decoder = await getDecoder(compression, decoderParameters);
    const decoded = await decoder.decode(buffer);
    respond({ decoded, ...extra }, [decoded]);
  } catch (error) {
    const messageText = error instanceof Error ? error.message : String(error);
    respond({ error: messageText, ...extra });
  }
}
