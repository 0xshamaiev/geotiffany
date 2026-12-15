/**
 * Parsed XML element extracted from a `GDAL_METADATA` XML document.
 */
export interface XmlTag {
  /** Complete matched element markup. */
  outer: string;
  /** Inner text content between the opening and closing tags (empty for self-closing tags). */
  inner: string;
  /** Parsed key-value map of XML attributes on the opening tag. */
  attributes: Record<string, string>;
}

const ATTR_PATTERN = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function parseAttributes(openTagBody: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  ATTR_PATTERN.lastIndex = 0;
  let match = ATTR_PATTERN.exec(openTagBody);
  while (match !== null) {
    const [, name, doubleQuoted, singleQuoted] = match;
    if (name !== undefined) {
      attributes[name] = doubleQuoted ?? singleQuoted ?? '';
    }
    match = ATTR_PATTERN.exec(openTagBody);
  }
  return attributes;
}

/**
 * Finds all non-nested XML elements matching `tagName` in `xml`.
 *
 * @param xml - Raw XML string (for example from the `GDAL_METADATA` tag).
 * @param tagName - Element tag name to match.
 * @returns List of matched {@link XmlTag} objects.
 */
export function findTagsByName(xml: string, tagName: string): XmlTag[] {
  const results: XmlTag[] = [];
  const pattern = new RegExp(`<${tagName}(\\s[^>]*)?(?:\\/>|>([\\s\\S]*?)<\\/${tagName}>)`, 'g');
  let match = pattern.exec(xml);
  while (match !== null) {
    const [outer, rawAttrs = '', inner = ''] = match;
    results.push({ outer, inner, attributes: parseAttributes(rawAttrs) });
    match = pattern.exec(xml);
  }
  return results;
}

/**
 * Returns the value of `attributeName` on an {@link XmlTag}, or `undefined` if absent.
 */
export function getAttribute(tag: XmlTag, attributeName: string): string | undefined {
  return tag.attributes[attributeName];
}
