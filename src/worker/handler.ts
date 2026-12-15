import type { BaseDecoderParameters } from '../compression/basedecoder.js';
import { getDecoder } from '../compression/index.js';

/**
 * Payload sent from {@link Pool} to a decoder worker thread.
 */
export interface DecodeRequestMessage {
  jobId?: number;
  compression: number | undefined;
  decoderParameters: BaseDecoderParameters;
  buffer: ArrayBuffer;
  [key: string]: unknown;
}

/**
 * Shared worker message handler used by both browser Web Workers and Node.js `worker_threads`.
 *
 * @param message - Incoming decode job payload.
 * @param respond - Callback posting the decoded result (or error) back to the main thread.
 */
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
    respond({ error: error instanceof Error ? error.message : String(error), ...extra });
  }
}
