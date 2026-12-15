import { type DecodeRequestMessage, handleMessage } from './handler.js';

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
