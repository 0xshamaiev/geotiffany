import type { TypedArray } from './types.js';

/**
 * TIFF and BigTIFF field type numeric identifiers.
 */
export const fieldTypes = {
  BYTE: 0x0001,
  ASCII: 0x0002,
  SHORT: 0x0003,
  LONG: 0x0004,
  RATIONAL: 0x0005,
  SBYTE: 0x0006,
  UNDEFINED: 0x0007,
  SSHORT: 0x0008,
  SLONG: 0x0009,
  SRATIONAL: 0x000a,
  FLOAT: 0x000b,
  DOUBLE: 0x000c,
  /** Sub-IFD offset type (TIFF PageMaker Technical Note 1). */
  IFD: 0x000d,
  /** Unsigned 64-bit integer introduced by BigTIFF. */
  LONG8: 0x0010,
  /** Signed 64-bit integer introduced by BigTIFF. */
  SLONG8: 0x0011,
  /** 64-bit Sub-IFD offset introduced by BigTIFF. */
  IFD8: 0x0012,
} as const;

/** Symbolic name of a TIFF field type. */
export type FieldTypeName = keyof typeof fieldTypes;

/** Numeric code of a TIFF field type. */
export type FieldType = (typeof fieldTypes)[FieldTypeName];

/**
 * Byte size of a single element for each TIFF field type.
 */
export const fieldTypeSizes = {
  [fieldTypes.BYTE]: 1,
  [fieldTypes.ASCII]: 1,
  [fieldTypes.SBYTE]: 1,
  [fieldTypes.UNDEFINED]: 1,
  [fieldTypes.SHORT]: 2,
  [fieldTypes.SSHORT]: 2,
  [fieldTypes.LONG]: 4,
  [fieldTypes.SLONG]: 4,
  [fieldTypes.FLOAT]: 4,
  [fieldTypes.IFD]: 4,
  [fieldTypes.RATIONAL]: 8,
  [fieldTypes.SRATIONAL]: 8,
  [fieldTypes.DOUBLE]: 8,
  [fieldTypes.LONG8]: 8,
  [fieldTypes.SLONG8]: 8,
  [fieldTypes.IFD8]: 8,
} as const satisfies Record<FieldType, number>;

/** Valid element byte widths in TIFF IFD fields. */
export type FieldTypeSize = (typeof fieldTypeSizes)[FieldType];

/**
 * Returns the byte size of one value for the given TIFF field type.
 *
 * @param fieldType - Numeric TIFF field type code.
 * @returns Element size in bytes.
 * @throws {@link RangeError} If `fieldType` is not a recognized TIFF field type.
 */
export function getFieldTypeSize(fieldType: FieldType | number): number {
  const size = fieldTypeSizes[fieldType as FieldType];
  if (size === undefined) {
    throw new RangeError(`Invalid field type: ${fieldType}`);
  }
  return size;
}

/**
 * Raw descriptor entry inside {@link tagDictionary}.
 */
export interface TagDictionaryEntry {
  readonly tag: number;
  readonly name?: string;
  readonly type?: FieldType;
  readonly isArray?: boolean;
  readonly eager?: boolean;
}

/**
 * Normalized runtime tag definition stored in {@link tagDefinitions}.
 */
export interface TagDefinition {
  /** Numeric TIFF tag identifier. */
  tag: number;
  /** Human-readable tag name. */
  name: string;
  /** Expected TIFF field type code, if fixed. */
  type: FieldType | number | undefined;
  /** Whether single-element values should still be returned as arrays. */
  isArray: boolean;
  /** Whether the IFD parser should eagerly fetch out-of-line tag values. */
  eager: boolean;
}

/**
 * Built-in TIFF, EXIF, GDAL, and GeoTIFF tag dictionary.
 */
export const tagDictionary = {
  // Baseline & extension TIFF tags
  NewSubfileType: { tag: 254, type: fieldTypes.LONG, eager: true },
  SubfileType: { tag: 255, type: fieldTypes.SHORT, eager: true },
  ImageWidth: { tag: 256, type: fieldTypes.SHORT, eager: true },
  ImageLength: { tag: 257, type: fieldTypes.SHORT, eager: true },
  BitsPerSample: { tag: 258, type: fieldTypes.SHORT, isArray: true, eager: true },
  Compression: { tag: 259, type: fieldTypes.SHORT, eager: true },
  PhotometricInterpretation: { tag: 262, type: fieldTypes.SHORT, eager: true },
  Threshholding: { tag: 263, type: fieldTypes.SHORT },
  CellWidth: { tag: 264, type: fieldTypes.SHORT },
  CellLength: { tag: 265, type: fieldTypes.SHORT },
  FillOrder: { tag: 266, type: fieldTypes.SHORT },
  DocumentName: { tag: 269, type: fieldTypes.ASCII },
  ImageDescription: { tag: 270, type: fieldTypes.ASCII },
  Make: { tag: 271, type: fieldTypes.ASCII },
  Model: { tag: 272, type: fieldTypes.ASCII },
  StripOffsets: { tag: 273, type: fieldTypes.SHORT, isArray: true },
  Orientation: { tag: 274, type: fieldTypes.SHORT },
  SamplesPerPixel: { tag: 277, type: fieldTypes.SHORT, eager: true },
  RowsPerStrip: { tag: 278, type: fieldTypes.SHORT, eager: true },
  StripByteCounts: { tag: 279, type: fieldTypes.LONG, isArray: true },
  MinSampleValue: { tag: 280, type: fieldTypes.SHORT, isArray: true },
  MaxSampleValue: { tag: 281, type: fieldTypes.SHORT, isArray: true },
  XResolution: { tag: 282, type: fieldTypes.RATIONAL },
  YResolution: { tag: 283, type: fieldTypes.RATIONAL },
  PlanarConfiguration: { tag: 284, type: fieldTypes.SHORT, eager: true },
  PageName: { tag: 285, type: fieldTypes.ASCII },
  XPosition: { tag: 286, type: fieldTypes.RATIONAL },
  YPosition: { tag: 287, type: fieldTypes.RATIONAL },
  FreeOffsets: { tag: 288, type: fieldTypes.LONG },
  FreeByteCounts: { tag: 289, type: fieldTypes.LONG },
  GrayResponseUnit: { tag: 290, type: fieldTypes.SHORT },
  GrayResponseCurve: { tag: 291, type: fieldTypes.SHORT, isArray: true },
  T4Options: { tag: 292, type: fieldTypes.LONG },
  T6Options: { tag: 293, type: fieldTypes.LONG },
  ResolutionUnit: { tag: 296, type: fieldTypes.SHORT },
  PageNumber: { tag: 297, type: fieldTypes.SHORT, isArray: true },
  TransferFunction: { tag: 301, type: fieldTypes.SHORT, isArray: true },
  Software: { tag: 305, type: fieldTypes.ASCII },
  DateTime: { tag: 306, type: fieldTypes.ASCII },
  Artist: { tag: 315, type: fieldTypes.ASCII },
  HostComputer: { tag: 316, type: fieldTypes.ASCII },
  Predictor: { tag: 317, type: fieldTypes.SHORT },
  WhitePoint: { tag: 318, type: fieldTypes.RATIONAL, isArray: true },
  PrimaryChromaticities: { tag: 319, type: fieldTypes.RATIONAL, isArray: true },
  ColorMap: { tag: 320, type: fieldTypes.SHORT, isArray: true },
  HalftoneHints: { tag: 321, type: fieldTypes.SHORT, isArray: true },
  TileWidth: { tag: 322, type: fieldTypes.SHORT, eager: true },
  TileLength: { tag: 323, type: fieldTypes.SHORT, eager: true },
  TileOffsets: { tag: 324, type: fieldTypes.LONG, isArray: true },
  TileByteCounts: { tag: 325, type: fieldTypes.SHORT, isArray: true },
  InkSet: { tag: 332, type: fieldTypes.SHORT },
  InkNames: { tag: 333, type: fieldTypes.ASCII },
  NumberOfInks: { tag: 334, type: fieldTypes.SHORT },
  DotRange: { tag: 336, type: fieldTypes.BYTE, isArray: true },
  TargetPrinter: { tag: 337, type: fieldTypes.ASCII },
  ExtraSamples: { tag: 338, type: fieldTypes.BYTE, isArray: true, eager: true },
  SampleFormat: { tag: 339, type: fieldTypes.SHORT, isArray: true, eager: true },
  SMinSampleValue: { tag: 340, isArray: true },
  SMaxSampleValue: { tag: 341, isArray: true },
  TransferRange: { tag: 342, type: fieldTypes.SHORT, isArray: true },
  JPEGProc: { tag: 512, type: fieldTypes.SHORT },
  JPEGInterchangeFormat: { tag: 513, type: fieldTypes.LONG },
  JPEGInterchangeFormatLngth: { tag: 514, type: fieldTypes.LONG },
  JPEGRestartInterval: { tag: 515, type: fieldTypes.SHORT },
  JPEGLosslessPredictors: { tag: 517, type: fieldTypes.SHORT, isArray: true },
  JPEGPointTransforms: { tag: 518, type: fieldTypes.SHORT, isArray: true },
  JPEGQTables: { tag: 519, type: fieldTypes.LONG, isArray: true },
  JPEGDCTables: { tag: 520, type: fieldTypes.LONG, isArray: true },
  JPEGACTables: { tag: 521, type: fieldTypes.LONG, isArray: true },
  YCbCrCoefficients: { tag: 529, type: fieldTypes.RATIONAL, isArray: true },
  YCbCrSubSampling: { tag: 530, type: fieldTypes.SHORT, isArray: true },
  YCbCrPositioning: { tag: 531, type: fieldTypes.SHORT },
  ReferenceBlackWhite: { tag: 532, type: fieldTypes.LONG, isArray: true },
  Copyright: { tag: 33432, type: fieldTypes.ASCII },
  BadFaxLines: { tag: 326 },
  CleanFaxData: { tag: 327 },
  ClipPath: { tag: 343 },
  ConsecutiveBadFaxLines: { tag: 328 },
  Decode: { tag: 433 },
  DefaultImageColor: { tag: 434 },
  Indexed: { tag: 346 },
  JPEGTables: { tag: 347, isArray: true, eager: true },
  StripRowCounts: { tag: 559, isArray: true },
  SubIFDs: { tag: 330, isArray: true },
  XClipPathUnits: { tag: 344 },
  YClipPathUnits: { tag: 345 },

  // EXIF & private metadata tags
  ApertureValue: { tag: 37378 },
  ColorSpace: { tag: 40961 },
  DateTimeDigitized: { tag: 36868 },
  DateTimeOriginal: { tag: 36867 },
  ExifIFD: { tag: 34665, name: 'Exif IFD', type: fieldTypes.LONG },
  ExifVersion: { tag: 36864 },
  ExposureTime: { tag: 33434 },
  FileSource: { tag: 41728 },
  Flash: { tag: 37385 },
  FlashpixVersion: { tag: 40960 },
  FNumber: { tag: 33437 },
  ImageUniqueID: { tag: 42016 },
  LightSource: { tag: 37384 },
  MakerNote: { tag: 37500 },
  ShutterSpeedValue: { tag: 37377 },
  UserComment: { tag: 37510 },
  IPTC: { tag: 33723 },
  CZ_LSMINFO: { tag: 34412 },
  ICCProfile: { tag: 34675, name: 'ICC Profile' },
  XMP: { tag: 700 },
  Photoshop: { tag: 34377 },

  // GDAL, GeoTIFF, LERC & RPC tags
  GDAL_METADATA: { tag: 42112 },
  GDAL_NODATA: { tag: 42113, type: fieldTypes.ASCII, eager: true },
  ModelPixelScale: { tag: 33550, type: fieldTypes.DOUBLE, isArray: true, eager: true },
  ModelTiepoint: { tag: 33922, type: fieldTypes.DOUBLE, isArray: true, eager: true },
  ModelTransformation: { tag: 34264, type: fieldTypes.DOUBLE, isArray: true, eager: true },
  GeoKeyDirectory: { tag: 34735, type: fieldTypes.SHORT, isArray: true, eager: true },
  GeoDoubleParams: { tag: 34736, type: fieldTypes.DOUBLE, isArray: true, eager: true },
  GeoAsciiParams: { tag: 34737, type: fieldTypes.ASCII, eager: true },
  LercParameters: { tag: 50674, eager: true },
  RPCCoefficientTag: { tag: 50844, type: fieldTypes.DOUBLE, isArray: true },
} as const;

/** Known TIFF tag name from {@link tagDictionary}. */
export type TagName = keyof typeof tagDictionary;

/** Numeric code of any tag in {@link tagDictionary}. */
export type Tag = (typeof tagDictionary)[TagName]['tag'];

/** Subset of {@link TagName} entries eagerly loaded during IFD parsing. */
export type EagerTagName = {
  [K in TagName]: (typeof tagDictionary)[K] extends { eager: true } ? K : never;
}[TagName];

/** Subset of {@link Tag} codes eagerly loaded during IFD parsing. */
export type EagerTag = {
  [K in TagName]: (typeof tagDictionary)[K] extends { eager: true }
    ? (typeof tagDictionary)[K]['tag']
    : never;
}[TagName];

/** Union of declared {@link FieldType} codes in {@link tagDictionary}. */
export type TagType = Extract<(typeof tagDictionary)[TagName], { type: FieldType }>['type'];

/** Primitive TypeScript type for a TIFF field code (`ASCII` maps to `string`, others to `number`). */
export type GeoTiffPrimitive<T extends number> = T extends 2 ? string : number;

/** Entry type for a specific tag name in {@link tagDictionary}. */
export type TagDef<T extends TagName> = (typeof tagDictionary)[T];

/** Mapping from numeric TIFF field type code to its decoded scalar TypeScript value. */
export interface FieldTypeMap {
  1: number;
  2: string;
  3: number;
  4: number;
  5: number;
  6: number;
  7: ArrayBuffer;
  8: number;
  9: number;
  10: number;
  11: number;
  12: number;
  13: number;
  16: bigint;
  17: bigint;
  18: bigint;
}

/** Resolved JavaScript value type returned when reading tag `T`. */
export type TagValue<T extends TagName> =
  TagDef<T> extends { isArray: true }
    ? TagDef<T> extends { type: typeof fieldTypes.DOUBLE }
      ? Float64Array | number[]
      : TagDef<T> extends { type: typeof fieldTypes.ASCII }
        ? string[]
        : TagDef<T> extends {
              type: typeof fieldTypes.BYTE | typeof fieldTypes.SBYTE | typeof fieldTypes.UNDEFINED;
            }
          ? Uint8Array | Int8Array
          : number[] | bigint[] | TypedArray
    : TagDef<T> extends { type: keyof FieldTypeMap }
      ? FieldTypeMap[TagDef<T>['type']]
      : unknown;

/**
 * Mutable registry mapping tag names to their numeric tag codes.
 */
export const tags: Record<string, number> = {};

/**
 * Mutable registry mapping numeric tag codes to their {@link TagDefinition}.
 */
export const tagDefinitions: Record<number, TagDefinition> = {};

/**
 * Registers a custom or override TIFF tag definition in the global tag registry.
 *
 * @param tag - Numeric TIFF tag code.
 * @param name - Human-readable tag name.
 * @param type - Optional TIFF field type name or numeric code.
 * @param isArray - When `true`, single-element tags are still returned as array values.
 * @param eager - When `true`, out-of-line values are fetched immediately during IFD parsing.
 */
export function registerTag(
  tag: number,
  name: string,
  type?: FieldTypeName | number,
  isArray = false,
  eager = false,
): void {
  tags[name] = tag;
  tagDefinitions[tag] = {
    tag,
    name,
    type: typeof type === 'string' ? fieldTypes[type] : type,
    isArray,
    eager,
  };
}

for (const [key, value] of Object.entries(tagDictionary)) {
  const entry: TagDictionaryEntry = value;
  registerTag(entry.tag, entry.name ?? key, entry.type, entry.isArray, entry.eager);
}

/**
 * Resolves either a numeric tag code or a registered tag name to its numeric tag code.
 *
 * @param tagIdentifier - Tag code or registered tag name.
 * @returns Numeric TIFF tag identifier (or `undefined` if an unknown string name was given).
 */
export function resolveTag(tagIdentifier: number | string): number {
  return typeof tagIdentifier === 'number' ? tagIdentifier : tags[tagIdentifier];
}

/**
 * Looks up a registered {@link TagDefinition} by numeric code or name.
 *
 * @param tagIdentifier - Tag code or registered tag name.
 * @returns The matching {@link TagDefinition}, or `undefined` if unregistered.
 */
export function getTag(tagIdentifier: number | string): TagDefinition | undefined {
  return tagDefinitions[resolveTag(tagIdentifier)];
}

/**
 * Default TIFF field types used by the writer when encoding tags and GeoKeys.
 */
export const fieldTagTypes: Record<number, FieldTypeName> = {
  256: 'SHORT',
  257: 'SHORT',
  258: 'SHORT',
  259: 'SHORT',
  262: 'SHORT',
  270: 'ASCII',
  271: 'ASCII',
  272: 'ASCII',
  273: 'LONG',
  274: 'SHORT',
  277: 'SHORT',
  278: 'LONG',
  279: 'LONG',
  282: 'RATIONAL',
  283: 'RATIONAL',
  284: 'SHORT',
  286: 'SHORT',
  287: 'RATIONAL',
  296: 'SHORT',
  297: 'SHORT',
  305: 'ASCII',
  306: 'ASCII',
  315: 'ASCII',
  320: 'SHORT',
  322: 'SHORT',
  323: 'SHORT',
  324: 'LONG',
  325: 'LONG',
  338: 'SHORT',
  339: 'SHORT',
  513: 'LONG',
  514: 'LONG',
  1024: 'SHORT',
  1025: 'SHORT',
  1026: 'ASCII',
  2048: 'SHORT',
  2049: 'ASCII',
  2052: 'SHORT',
  2054: 'SHORT',
  2057: 'DOUBLE',
  2059: 'DOUBLE',
  2060: 'SHORT',
  3072: 'SHORT',
  3073: 'ASCII',
  3076: 'SHORT',
  4096: 'SHORT',
  4097: 'ASCII',
  4099: 'SHORT',
  33432: 'ASCII',
  33550: 'DOUBLE',
  33922: 'DOUBLE',
  34264: 'DOUBLE',
  34665: 'LONG',
  34735: 'SHORT',
  34736: 'DOUBLE',
  34737: 'ASCII',
  42112: 'ASCII',
  42113: 'ASCII',
  50844: 'DOUBLE',
};

/**
 * Standard TIFF `PhotometricInterpretation` tag values (Tag 262).
 */
export const photometricInterpretations = {
  WhiteIsZero: 0,
  BlackIsZero: 1,
  RGB: 2,
  Palette: 3,
  TransparencyMask: 4,
  CMYK: 5,
  YCbCr: 6,
  CIELab: 8,
  ICCLab: 9,
} as const;

/**
 * Standard TIFF `ExtraSamples` tag values (Tag 338).
 */
export const ExtraSamplesValues = {
  Unspecified: 0,
  Assocalpha: 1,
  Unassalpha: 2,
} as const;

/**
 * Indices into the `LercParameters` tag (Tag 50674).
 */
export const LercParameters = {
  Version: 0,
  AddCompression: 1,
} as const;

/**
 * Outer compression codes stored in `LercParameters[LercParameters.AddCompression]`.
 */
export const LercAddCompression = {
  None: 0,
  Deflate: 1,
  Zstandard: 2,
} as const;

/**
 * Mapping from numeric GeoTIFF GeoKey identifiers to their specification names.
 */
export const geoKeyNames = {
  1024: 'GTModelTypeGeoKey',
  1025: 'GTRasterTypeGeoKey',
  1026: 'GTCitationGeoKey',
  2048: 'GeographicTypeGeoKey',
  2049: 'GeogCitationGeoKey',
  2050: 'GeogGeodeticDatumGeoKey',
  2051: 'GeogPrimeMeridianGeoKey',
  2052: 'GeogLinearUnitsGeoKey',
  2053: 'GeogLinearUnitSizeGeoKey',
  2054: 'GeogAngularUnitsGeoKey',
  2055: 'GeogAngularUnitSizeGeoKey',
  2056: 'GeogEllipsoidGeoKey',
  2057: 'GeogSemiMajorAxisGeoKey',
  2058: 'GeogSemiMinorAxisGeoKey',
  2059: 'GeogInvFlatteningGeoKey',
  2060: 'GeogAzimuthUnitsGeoKey',
  2061: 'GeogPrimeMeridianLongGeoKey',
  2062: 'GeogTOWGS84GeoKey',
  3072: 'ProjectedCSTypeGeoKey',
  3073: 'PCSCitationGeoKey',
  3074: 'ProjectionGeoKey',
  3075: 'ProjCoordTransGeoKey',
  3076: 'ProjLinearUnitsGeoKey',
  3077: 'ProjLinearUnitSizeGeoKey',
  3078: 'ProjStdParallel1GeoKey',
  3079: 'ProjStdParallel2GeoKey',
  3080: 'ProjNatOriginLongGeoKey',
  3081: 'ProjNatOriginLatGeoKey',
  3082: 'ProjFalseEastingGeoKey',
  3083: 'ProjFalseNorthingGeoKey',
  3084: 'ProjFalseOriginLongGeoKey',
  3085: 'ProjFalseOriginLatGeoKey',
  3086: 'ProjFalseOriginEastingGeoKey',
  3087: 'ProjFalseOriginNorthingGeoKey',
  3088: 'ProjCenterLongGeoKey',
  3089: 'ProjCenterLatGeoKey',
  3090: 'ProjCenterEastingGeoKey',
  3091: 'ProjCenterNorthingGeoKey',
  3092: 'ProjScaleAtNatOriginGeoKey',
  3093: 'ProjScaleAtCenterGeoKey',
  3094: 'ProjAzimuthAngleGeoKey',
  3095: 'ProjStraightVertPoleLongGeoKey',
  3096: 'ProjRectifiedGridAngleGeoKey',
  4096: 'VerticalCSTypeGeoKey',
  4097: 'VerticalCitationGeoKey',
  4098: 'VerticalDatumGeoKey',
  4099: 'VerticalUnitsGeoKey',
} as const;

/** Known GeoTIFF GeoKey name. */
export type GeoKeyName = (typeof geoKeyNames)[keyof typeof geoKeyNames];

/**
 * Reverse lookup mapping GeoKey names to their numeric identifiers.
 */
export const geoKeys = {} as Record<GeoKeyName, number>;
for (const [key, name] of Object.entries(geoKeyNames)) {
  geoKeys[name as GeoKeyName] = Number.parseInt(key, 10);
}
