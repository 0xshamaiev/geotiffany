import { fileURLToPath } from 'node:url';
import { Rolldown } from 'tsdown';
import { describe, expect, it } from 'vitest';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

async function bundleBrowserEntry(virtualEntryCode: string) {
  const virtualId = '\0virtual-browser-entry.js';
  const build = await Rolldown.rolldown({
    cwd: rootDir,
    input: virtualId,
    platform: 'browser',
    resolve: {
      conditionNames: ['browser', 'import', 'module', 'default'],
    },
    plugins: [
      {
        name: 'virtual-browser-entry',
        resolveId(id) {
          if (id === virtualId) {
            return virtualId;
          }
          if (id.startsWith('node:')) {
            throw new Error(`Unexpected Node.js built-in import in browser bundle: ${id}`);
          }
          return null;
        },
        load(id) {
          if (id === virtualId) {
            return virtualEntryCode;
          }
          return null;
        },
      },
    ],
  });
  try {
    const { output } = await build.generate({ format: 'esm' });
    return output.filter((item) => item.type === 'chunk');
  } finally {
    await build.close();
  }
}

describe('Browser bundler compatibility (dist/)', () => {
  it('bundles main entry in strict browser mode with zero node:* imports and no external worker URL', async () => {
    const chunks = await bundleBrowserEntry(
      `import { fromUrl, fromArrayBuffer, Pool, setWorkerFactory } from 'geotiffany';
       console.log(fromUrl, fromArrayBuffer, Pool, setWorkerFactory);`,
    );

    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk.imports.filter((imp) => imp.startsWith('node:'))).toEqual([]);
      expect(chunk.code).not.toMatch(/new\s+Worker\(\s*new\s+URL\(/);
    }

    // Inline worker source should be code-split into a lazy chunk rather than the entry chunk
    const entryChunk = chunks.find((c) => c.isEntry);
    expect(entryChunk).toBeDefined();
    expect(entryChunk?.code).toContain('URL.createObjectURL');
    expect(chunks.some((c) => !c.isEntry && c.code.includes('lerc'))).toBe(true);
  });

  it('bundles geotiffany/worker in strict browser mode without node:worker_threads and preserves side effects', async () => {
    const chunks = await bundleBrowserEntry(`import 'geotiffany/worker';`);

    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk.imports.filter((imp) => imp.startsWith('node:'))).toEqual([]);
    }
    const allCode = chunks.map((c) => c.code).join('\n');
    expect(allCode).toContain('addEventListener');
    expect(allCode).toContain('postMessage');
  });
});
