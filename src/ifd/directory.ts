import {
  type EagerTag,
  type EagerTagName,
  type GeoKeyName,
  geoKeyNames,
  resolveTag,
  type TagName,
  type TagValue,
  tagDefinitions,
} from '../globals.js';
import type { DeferredArray } from './deferred-array.js';

/**
 * Parsed TIFF Image File Directory (IFD) holding eagerly decoded tags alongside
 * lazy loaders for large out-of-line fields and offset/byte-count arrays.
 */
export class ImageFileDirectory {
  /** Tag values already loaded into memory, keyed by numeric tag code. */
  readonly actualizedFields: Map<number, unknown>;
  /** Async loader functions for deferred non-array tags, keyed by numeric tag code. */
  readonly deferredFields: Map<number, (signal?: AbortSignal) => Promise<unknown>>;
  /** Lazy indexed array loaders for large array tags (e.g. `TileOffsets`), keyed by tag code. */
  readonly deferredArrays: Map<number, DeferredArray>;
  /** Absolute file offset of the next IFD in the chain, or `0n` if this is the last IFD. */
  readonly nextIFDByteOffset: bigint;

  private readonly deferredFieldsBeingResolved = new Map<number, Promise<unknown>>();

  constructor(
    actualizedFields: Map<number, unknown>,
    deferredFields: Map<number, (signal?: AbortSignal) => Promise<unknown>>,
    deferredArrays: Map<number, DeferredArray>,
    nextIFDByteOffset: bigint,
  ) {
    this.actualizedFields = actualizedFields;
    this.deferredFields = deferredFields;
    this.deferredArrays = deferredArrays;
    this.nextIFDByteOffset = nextIFDByteOffset;
  }

  /**
   * Returns `true` if this IFD contains the given tag (whether eager or deferred).
   *
   * @param tagIdentifier - Registered tag name or numeric tag code.
   */
  hasTag(tagIdentifier: TagName | number | string): boolean {
    const tag = resolveTag(tagIdentifier);
    return (
      this.actualizedFields.has(tag) || this.deferredFields.has(tag) || this.deferredArrays.has(tag)
    );
  }

  /**
   * Synchronously retrieves an already-loaded (eager) tag value.
   *
   * @param tagIdentifier - Registered tag name or numeric tag code.
   * @returns The tag value, or `undefined` if the tag is absent.
   * @throws {@link Error} If the tag exists in this IFD but is deferred; use {@link loadValue}.
   */
  // biome-ignore lint/suspicious/noExplicitAny: dynamic TIFF tag value dispatch
  getValue<T extends EagerTagName | EagerTag = any>(
    tagIdentifier: T,
  ): T extends TagName ? TagValue<T> | undefined : unknown;
  // biome-ignore lint/suspicious/noExplicitAny: dynamic TIFF tag value dispatch
  getValue(tagIdentifier: number | string): any;
  getValue(tagIdentifier: number | string): unknown {
    const tag = resolveTag(tagIdentifier);

    if (this.deferredFields.has(tag) || this.deferredArrays.has(tag)) {
      const tagName = tagDefinitions[tag]?.name ?? `Tag${tag}`;
      throw new Error(
        `Field '${tagName}' (${tag}) is deferred. Use loadValue() to load it asynchronously.`,
      );
    }

    return this.actualizedFields.get(tag);
  }

  /**
   * Asynchronously retrieves a tag value, fetching out-of-line data if needed.
   *
   * @param tagIdentifier - Registered tag name or numeric tag code.
   * @param signal - Optional abort signal.
   * @returns The decoded tag value, or `undefined` if the tag is absent.
   */
  // biome-ignore lint/suspicious/noExplicitAny: dynamic TIFF tag value dispatch
  async loadValue<T extends TagName = any>(
    tagIdentifier: T,
    signal?: AbortSignal,
  ): Promise<TagValue<T> | undefined>;
  // biome-ignore lint/suspicious/noExplicitAny: dynamic TIFF tag value dispatch
  async loadValue(tagIdentifier: number | string, signal?: AbortSignal): Promise<any>;
  async loadValue(tagIdentifier: number | string, signal?: AbortSignal): Promise<unknown> {
    const tag = resolveTag(tagIdentifier);
    if (this.actualizedFields.has(tag)) {
      return this.actualizedFields.get(tag);
    }

    const resolving = this.deferredFieldsBeingResolved.get(tag);
    if (resolving) {
      return resolving;
    }

    const loaderFn = this.deferredFields.get(tag);
    if (loaderFn) {
      this.deferredFields.delete(tag);
      const valuePromise = (async () => {
        try {
          const value = await loaderFn(signal);
          this.actualizedFields.set(tag, value);
          return value;
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') {
            this.deferredFields.set(tag, loaderFn);
          }
          throw error;
        } finally {
          this.deferredFieldsBeingResolved.delete(tag);
        }
      })();

      this.deferredFieldsBeingResolved.set(tag, valuePromise);
      return valuePromise;
    }

    const deferredArray = this.deferredArrays.get(tag);
    return deferredArray ? deferredArray.loadAll(signal) : undefined;
  }

  /**
   * Loads a single indexed element of an array tag without fetching the entire array
   * when backed by a {@link DeferredArray}.
   *
   * @param tagIdentifier - Registered tag name or numeric tag code.
   * @param index - Zero-based element index.
   * @param signal - Optional abort signal.
   * @returns The element value, or `undefined` if the tag is absent.
   */
  async loadValueIndexed(
    tagIdentifier: number | string,
    index: number,
    signal?: AbortSignal,
  ): Promise<number | string | bigint | undefined> {
    const tag = resolveTag(tagIdentifier);
    if (this.actualizedFields.has(tag)) {
      return (this.actualizedFields.get(tag) as ArrayLike<number | string | bigint>)[index];
    }

    const deferredArray = this.deferredArrays.get(tag);
    if (deferredArray) {
      return deferredArray.get(index, signal);
    }

    if (this.hasTag(tag)) {
      const value = await this.loadValue(tag, signal);
      if (value && typeof value !== 'number' && typeof value !== 'bigint') {
        return (value as ArrayLike<number | string | bigint>)[index];
      }
    }
    return undefined;
  }

  /**
   * Decodes the GeoTIFF `GeoKeyDirectory` tag (Tag 34735) together with
   * `GeoDoubleParams` and `GeoAsciiParams` into a plain key-value map.
   *
   * @returns Map of GeoKey names to their resolved values, or `null` if no `GeoKeyDirectory` exists.
   * @throws {@link Error} If a referenced GeoKey parameter tag is missing.
   */
  parseGeoKeyDirectory(): Partial<Record<GeoKeyName, unknown>> | null {
    const rawGeoKeyDirectory = this.getValue('GeoKeyDirectory') as Uint16Array | undefined;
    if (!rawGeoKeyDirectory) {
      return null;
    }

    const geoKeyDirectory: Partial<Record<GeoKeyName, unknown>> = {};
    const geoKeyLookup = geoKeyNames as Record<number, GeoKeyName>;

    for (let i = 4; i <= rawGeoKeyDirectory[3] * 4; i += 4) {
      const key = geoKeyLookup[rawGeoKeyDirectory[i]];
      const location = (rawGeoKeyDirectory[i + 1] as EagerTag) || null;
      const count = rawGeoKeyDirectory[i + 2];
      const offset = rawGeoKeyDirectory[i + 3];

      let value: unknown;
      if (!location) {
        value = offset;
      } else {
        value = this.getValue(location);
        if (value === undefined || value === null) {
          throw new Error(`Could not get value of geoKey '${key}'.`);
        }
        if (typeof value === 'string') {
          value = value.substring(offset, offset + count - 1);
        } else if (ArrayBuffer.isView(value) && 'subarray' in value) {
          const sub = (value as Uint8Array).subarray(offset, offset + count);
          value = count === 1 ? sub[0] : sub;
        }
      }
      geoKeyDirectory[key] = value;
    }
    return geoKeyDirectory;
  }

  /**
   * Returns a plain object snapshot of all currently loaded (actualized) tag values,
   * keyed by tag name (or `Tag<id>` for unregistered tags).
   */
  toObject(): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    for (const [tag, value] of this.actualizedFields.entries()) {
      obj[tagDefinitions[tag]?.name ?? `Tag${tag}`] = value;
    }
    return obj;
  }
}
