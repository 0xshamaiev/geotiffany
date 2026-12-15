import { parentPort } from 'node:worker_threads';
import { type DecodeRequestMessage, handleMessage } from './handler.js';

const port = parentPort;
if (port) {
  port.on('message', (data: DecodeRequestMessage) => {
    void handleMessage(data, (payload, transfer) => {
      if (transfer) {
        port.postMessage(payload, transfer);
      } else {
        port.postMessage(payload);
      }
    });
  });
}
