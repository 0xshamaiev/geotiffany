export interface XmlTag {
  outer: string;
  inner: string;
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

export function findTagsByName(xml: string, tagName: string): XmlTag[] {
  const results: XmlTag[] = [];
  const pattern = new RegExp(`<${tagName}(\\s[^>]*)?(?:\\/>|>([\\s\\S]*?)<\\/${tagName}>)`, 'g');
  let match = pattern.exec(xml);
  while (match !== null) {
    const [outer, rawAttrs = '', inner = ''] = match;
    results.push({
      outer,
      inner,
      attributes: parseAttributes(rawAttrs),
    });
    match = pattern.exec(xml);
  }
  return results;
}

export function getAttribute(tag: XmlTag, attributeName: string): string | undefined {
  return tag.attributes[attributeName];
}
