import type { ImageFileDirectory } from '../ifd/directory.js';
import type { TypedArray } from '../types.js';
import type BaseDecoder from './basedecoder.js';
import type { BaseDecoderParameters } from './basedecoder.js';

/** Constructor signature for a concrete {@link BaseDecoder} subclass. */
export type DecoderConstructor = new (parameters: BaseDecoderParameters) => BaseDecoder;

/** Async loader returning a {@link DecoderConstructor} (typically a dynamic `import()`). */
export type DecoderImportFn = () => Promise<DecoderConstructor>;

/** Function extracting {@link BaseDecoderParameters} from an {@link ImageFileDirectory}. */
export type DecoderParameterFn = (
  fileDirectory: ImageFileDirectory,
) => Promise<BaseDecoderParameters>;

/** Internal decoder registry record. */
export interface RegistryEntry {
  importFn: DecoderImportFn;
  decoderParameterFn: DecoderParameterFn;
  preferWorker: boolean;
  cachedConstructor?: DecoderConstructor;
  pendingImport?: Promise<DecoderConstructor>;
}

const registry = new Map<number | undefined, RegistryEntry>();

async function defaultDecoderParameterFn(
  fileDirectory: ImageFileDirectory,
): Promise<BaseDecoderParameters> {
  const isTiled = !fileDirectory.hasTag('StripOffsets');
  return {
    tileWidth: Number(
      isTiled
        ? await fileDirectory.loadValue('TileWidth')
        : await fileDirectory.loadValue('ImageWidth'),
    ),
    tileHeight: Number(
      isTiled
        ? await fileDirectory.loadValue('TileLength')
        : (await fileDirectory.loadValue('RowsPerStrip')) ||
            (await fileDirectory.loadValue('ImageLength')),
    ),
    planarConfiguration: Number(await fileDirectory.loadValue('PlanarConfiguration')) || 1,
    bitsPerSample: (await fileDirectory.loadValue('BitsPerSample')) as
      | number
      | number[]
      | TypedArray,
    predictor: Number(await fileDirectory.loadValue('Predictor')) || 1,
  };
}

function getRegistryEntry(compression: number | undefined): RegistryEntry {
  const entry = registry.get(compression);
  if (!entry) {
    throw new Error(`Unknown compression method identifier: ${compression}`);
  }
  return entry;
}

/**
 * Registers a custom or override compression decoder for one or more TIFF `Compression` tag values.
 *
 * @param cases - Single `Compression` tag code (or `undefined`) or array of codes.
 * @param importFn - Async function resolving to a {@link BaseDecoder} subclass constructor.
 * @param decoderParameterFn - Optional function extracting extra IFD tags for the decoder.
 * @param preferWorkerFlag - When `true`, {@link Pool} dispatches this codec to worker threads.
 */
export function addDecoder(
  cases: number | undefined | Array<number | undefined>,
  importFn: DecoderImportFn,
  decoderParameterFn: DecoderParameterFn = defaultDecoderParameterFn,
  preferWorkerFlag = true,
): void {
  const caseList = Array.isArray(cases) ? cases : [cases];
  for (const c of caseList) {
    registry.set(c, { importFn, decoderParameterFn, preferWorker: preferWorkerFlag });
  }
}

/**
 * Extracts the {@link BaseDecoderParameters} required by the registered decoder for `compression`.
 *
 * @param compression - TIFF `Compression` tag identifier.
 * @param fileDirectory - Image IFD to read metadata tags from.
 * @param littleEndian - Byte order of the parent TIFF file.
 */
export async function getDecoderParameters(
  compression: number | undefined,
  fileDirectory: ImageFileDirectory,
  littleEndian = true,
): Promise<BaseDecoderParameters> {
  const entry = getRegistryEntry(compression);
  return {
    littleEndian,
    ...(await entry.decoderParameterFn(fileDirectory)),
  };
}

/**
 * Lazily loads (if needed) and instantiates the registered {@link BaseDecoder} for `compression`.
 *
 * @param compression - TIFF `Compression` tag identifier.
 * @param decoderParameters - Parameters extracted by {@link getDecoderParameters}.
 */
export async function getDecoder(
  compression: number | undefined,
  decoderParameters: BaseDecoderParameters,
): Promise<BaseDecoder> {
  const entry = getRegistryEntry(compression);
  if (entry.cachedConstructor) {
    return new entry.cachedConstructor(decoderParameters);
  }
  entry.pendingImport ??= entry.importFn().then(
    (Decoder) => {
      entry.cachedConstructor = Decoder;
      return Decoder;
    },
    (err) => {
      entry.pendingImport = undefined;
      throw err;
    },
  );
  const Decoder = await entry.pendingImport;
  return new Decoder(decoderParameters);
}

/**
 * Returns whether the registered decoder for `compression` benefits from off-thread worker execution.
 *
 * @param compression - TIFF `Compression` tag identifier.
 */
export function preferWorker(compression: number | undefined): boolean {
  return getRegistryEntry(compression).preferWorker;
}

interface DefaultDecoderDefinition {
  cases: number | undefined | Array<number | undefined>;
  importFn: DecoderImportFn;
  decoderParameterFn?: DecoderParameterFn;
  preferWorker?: boolean;
}

const defaultDecoderDefinitions: DefaultDecoderDefinition[] = [
  // Uncompressed (1)
  {
    cases: [undefined, 1],
    importFn: () => import('./raw.js').then((m) => m.default),
    preferWorker: false,
  },
  // LZW (5)
  {
    cases: 5,
    importFn: () => import('./lzw.js').then((m) => m.default),
  },
  // Old-style JPEG (6)
  {
    cases: 6,
    importFn: () => {
      throw new Error('old style JPEG compression is not supported.');
    },
  },
  // Modern JPEG (7)
  {
    cases: 7,
    importFn: () => import('./jpeg.js').then((m) => m.default),
    decoderParameterFn: async (fileDirectory) => ({
      ...(await defaultDecoderParameterFn(fileDirectory)),
      JPEGTables: (await fileDirectory.loadValue('JPEGTables')) as Uint8Array | undefined,
    }),
  },
  // Deflate (8) / Adobe Deflate (32946)
  {
    cases: [8, 32946],
    importFn: () => import('./deflate.js').then((m) => m.default),
  },
  // PackBits (32773)
  {
    cases: 32773,
    importFn: () => import('./packbits.js').then((m) => m.default),
  },
  // LERC (34887)
  {
    cases: 34887,
    importFn: () =>
      import('./lerc.js').then(async (m) => {
        await m.zstd.init();
        return m.default;
      }),
    decoderParameterFn: async (fileDirectory) => ({
      ...(await defaultDecoderParameterFn(fileDirectory)),
      LercParameters: (await fileDirectory.loadValue('LercParameters')) as
        | ArrayLike<number>
        | undefined,
    }),
  },
  // Zstandard (50000)
  {
    cases: 50000,
    importFn: () =>
      import('./zstd.js').then(async (m) => {
        await m.zstd.init();
        return m.default;
      }),
  },
  // WebP / Browser WebImage (50001)
  {
    cases: 50001,
    importFn: () => import('./webimage.js').then((m) => m.default),
    decoderParameterFn: async (fileDirectory) => ({
      ...(await defaultDecoderParameterFn(fileDirectory)),
      samplesPerPixel: Number(await fileDirectory.loadValue('SamplesPerPixel')) || 4,
    }),
    preferWorker: false,
  },
];

for (const {
  cases,
  importFn,
  decoderParameterFn,
  preferWorker: preferWorkerFlag,
} of defaultDecoderDefinitions) {
  addDecoder(cases, importFn, decoderParameterFn, preferWorkerFlag);
}
