import type { BaseDecoderParameters } from '../compression/basedecoder.js';
import { getDecoder } from '../compression/index.js';

interface DecodeRequestMessage {
  jobId?: number;
  compression: number | undefined;
  decoderParameters: BaseDecoderParameters;
  buffer: ArrayBuffer;
  [key: string]: unknown;
}

async function handleMessage(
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

if (
  typeof globalThis.addEventListener === 'function' &&
  typeof globalThis.postMessage === 'function'
) {
  const workerScope = globalThis as unknown as {
    addEventListener(
      type: 'message',
      listener: (e: MessageEvent<DecodeRequestMessage>) => void,
    ): void;
    postMessage(message: unknown, transfer?: Transferable[]): void;
  };
  workerScope.addEventListener('message', (e) => {
    void handleMessage(e.data, (payload, transfer) => {
      if (transfer) {
        workerScope.postMessage(payload, transfer);
      } else {
        workerScope.postMessage(payload);
      }
    });
  });
} else {
  const { parentPort } = await import('node:worker_threads');
  if (parentPort) {
    parentPort.on('message', (data: DecodeRequestMessage) => {
      void handleMessage(data, (payload, transfer) => {
        if (transfer) {
          parentPort.postMessage(payload, transfer);
        } else {
          parentPort.postMessage(payload);
        }
      });
    });
  }
}
