# geotiffany

The modern, ES2025-native successor to [geotiff.js](https://github.com/geotiffjs/geotiff.js): 84% smaller worker bundles (17 KB gzip), 3x-7x faster Deflate/LERC/raster decoding, and native `BigInt` BigTIFF + `Float16Array`, with only 3 runtime dependencies.

## Highlights

- **ESM-only** (`"type": "module"`, no CommonJS shims or legacy bundles).
- **Full BigTIFF via `BigInt`**:
  - Native `DataView.prototype.getBigUint64` / `getBigInt64` binary decoding.
  - `bigint` file offsets across `Source`, `BlockedSource`, `DataSlice`, and IFD parsing.
  - Exact 64-bit `LONG8` / `SLONG8` / `IFD8` tags returned as `bigint`, `BigUint64Array`, or `BigInt64Array`.
  - Native `BigUint64Array` / `BigInt64Array` raster pixels for 64-bit integer TIFFs.
- **Native ES2025 & Web Standards**:
  - Native `Float16Array` and `DataView.prototype.getFloat16` for 16-bit floating-point rasters.
  - Native `DecompressionStream('deflate')` (no `pako`).
  - Native `fetch` + `AbortSignal` + `Blob.prototype.arrayBuffer` (no `xhr`, `http`, `parse-headers`, or `node-abort-controller`).
  - Lazy self-contained ESM Blob Web Workers in browsers (zero-config across Angular, Vite, Webpack, esbuild, and OpenLayers), optional `setWorkerFactory` + `geotiffany/worker` for strict-CSP or bundler-managed workers, and a thin `node:worker_threads` adapter in Node `>= 24`.
  - Supports `await using` (`Symbol.asyncDispose`) on `GeoTIFF` and `BaseSource`.
- **Compatible v3 Core API**: `fromUrl`, `fromUrls`, `fromArrayBuffer`, `fromBlob`, `fromFile`, `fromCustomClient`, `GeoTIFF`, `MultiGeoTIFF`, `GeoTIFFImage`, `Pool`, `setWorkerFactory`, `writeArrayBuffer`, `addDecoder`, `getDecoder`.

## Requirements

- **Node.js** `>= 24` or **evergreen browsers** with ES2025 support (`Float16Array`, `BigInt`, `DecompressionStream`, ESM Web Workers).

## Quick Start

```ts
import { fromUrl, fromFile, Pool } from 'geotiffany';

const tiff = await fromUrl('https://example.com/elevation.tif');
const image = await tiff.getImage();
const rasters = await image.readRasters({ pool: new Pool() });

// In Node >= 24 (automatic file descriptor cleanup via Symbol.asyncDispose)
await using localTiff = await fromFile('./sample.tif');
const localImage = await localTiff.getImage();
const pixels = await localImage.readRasters();
```

### Custom / Bundler-Managed Workers (Strict CSP, Angular, Custom Decoders)

By default, `new Pool()` works with zero bundler configuration by lazily importing an inline Blob URL worker on first use. If your app disallows `blob:` workers via CSP, wants bundler-split worker chunks, or registers custom decoders via `addDecoder`, define a worker file and register it once via `setWorkerFactory` (which also applies to libraries like OpenLayers that call `new Pool()` internally):

```ts
// geotiff.worker.ts
import 'geotiffany/worker';
```

```ts
// app bootstrap
import { setWorkerFactory } from 'geotiffany';

setWorkerFactory(
  () => new Worker(new URL('./geotiff.worker', import.meta.url), { type: 'module' }),
);
```

## Development

```bash
pnpm install
pnpm exec playwright install chromium webkit
pnpm run check             # Biome lint/format + TypeScript 7 typecheck + tsdown build + Node tests
pnpm run test:watch        # Watch mode in Vitest (Node)
pnpm run test:browser      # Browser Mode suite on src/ (Chromium + WebKit via Playwright)
pnpm run test:browser:dist # Browser Mode suite on built dist/ bundle (Chromium + WebKit)
pnpm run test:all          # Build + Node + Browser (src & dist) suites
```

## License

MIT — Copyright (c) 2026 Danylo Shamaiev. Based on `geotiff.js` (Copyright (c) 2015 EOX IT Services GmbH) and parts of `UTIF.js`.
