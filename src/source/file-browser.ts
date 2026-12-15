import type { BaseSource } from './basesource.js';

export function makeFileSource(_path: string): BaseSource {
  throw new Error('makeFileSource / fromFile is only supported in Node.js environments.');
}
