import { fieldTagTypes, geoKeys, tags } from '../globals.js';
import { normalizeAsciiValue } from './ifd-encoder.js';
import type { GeotiffWriterMetadata } from './writer.js';

/**
 * Resolves a TIFF tag name or GeoTIFF GeoKey name to its numeric identifier.
 */
export function resolveWriterTagCode(name: string): number {
  return tags[name] ?? geoKeys[name as keyof typeof geoKeys];
}

/**
 * Builds `GeoKeyDirectory` (and companion `GeoAsciiParams` / `GeoDoubleParams` tags)
 * from individual `*GeoKey` properties on `metadata`, then strips those shorthand properties.
 *
 * @param metadata - Mutable cloned metadata object being prepared for encoding.
 */
export function populateGeoKeyDirectory(metadata: GeotiffWriterMetadata): void {
  const geoKeyNames = Object.keys(metadata)
    .filter((key) => key.endsWith('GeoKey'))
    .sort((a, b) => resolveWriterTagCode(a) - resolveWriterTagCode(b));

  if (!metadata.GeoKeyDirectory) {
    let geoAsciiParams = '';
    if (metadata.GeoAsciiParams !== undefined) {
      if (typeof metadata.GeoAsciiParams !== 'string' && !Array.isArray(metadata.GeoAsciiParams)) {
        throw new Error('GeoAsciiParams must be a string or string[] if provided');
      }
      geoAsciiParams = Array.isArray(metadata.GeoAsciiParams)
        ? normalizeAsciiValue(metadata.GeoAsciiParams)
        : metadata.GeoAsciiParams;
    }

    if (metadata.GeoDoubleParams !== undefined && !Array.isArray(metadata.GeoDoubleParams)) {
      throw new Error('GeoDoubleParams must be an array if provided');
    }
    const geoDoubleParams = metadata.GeoDoubleParams ? [...metadata.GeoDoubleParams] : [];

    // GeoKeyDirectory header: [KeyDirectoryVersion=1, KeyRevision=1, MinorRevision=0, NumberOfKeys]
    const directory = [1, 1, 0, 0];
    let keyCount = 0;

    for (const geoKey of geoKeyNames) {
      const keyId = resolveWriterTagCode(geoKey);
      const tagType = fieldTagTypes[keyId];
      const val = metadata[geoKey];
      if (val === undefined) {
        continue;
      }

      if (tagType === 'SHORT') {
        if (typeof val !== 'number') {
          throw new Error(`GeoKey ${geoKey} with type SHORT must have a number value`);
        }
        directory.push(keyId, 0, 1, val);
        keyCount++;
      } else if (tagType === 'ASCII') {
        if (!metadata.GeoAsciiParams) {
          const valStr = `${String(val)}\u0000`;
          directory.push(keyId, tags.GeoAsciiParams, valStr.length, geoAsciiParams.length);
          geoAsciiParams += valStr;
          keyCount++;
        }
      } else if (tagType === 'DOUBLE') {
        if (!metadata.GeoDoubleParams) {
          const arr = Array.isArray(val) ? val : [val];
          directory.push(keyId, tags.GeoDoubleParams, arr.length, geoDoubleParams.length);
          for (const v of arr) {
            geoDoubleParams.push(Number(v));
          }
          keyCount++;
        }
      } else {
        console.warn(`[geotiffany] couldn't get TIFFTagLocation for ${geoKey}`);
      }
    }

    directory[3] = keyCount;
    metadata.GeoKeyDirectory = directory;
    if (!metadata.GeoAsciiParams && geoAsciiParams.length > 0) {
      metadata.GeoAsciiParams = geoAsciiParams;
    }
    if (!metadata.GeoDoubleParams && geoDoubleParams.length > 0) {
      metadata.GeoDoubleParams = geoDoubleParams;
    }
  }

  for (const geoKey of geoKeyNames) {
    if (Object.hasOwn(metadata, geoKey)) {
      delete metadata[geoKey];
    }
  }
}
