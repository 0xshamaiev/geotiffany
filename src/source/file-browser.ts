import type { BaseSource } from './basesource.js';

/**
 * Browser stub for `makeFileSource` (local filesystem access is only available in Node.js).
 *
 * @throws {@link Error} Always throws in browser environments.
 */
export function makeFileSource(_path: string): BaseSource {
  throw new Error('makeFileSource / fromFile is only supported in Node.js environments.');
}
