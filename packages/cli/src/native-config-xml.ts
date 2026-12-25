// A reader for the XML files of a game-owned native project
// (`AndroidManifest.xml`, `Info.plist`, entitlements). The CLI answers
// questions such as "does `<application>` set this meta-data?" and edits the
// file in place, so it needs where an element sits in the document and the
// offsets of its tags in the source. A pattern over the whole text cannot say
// the first, and a DOM parser does not keep the second.
//
// The reader is deliberately small: elements, attributes and character data.
// Comments, processing instructions, a document type and CDATA are skipped or
// unwrapped. A document it cannot follow is reported as `undefined`, never
// guessed at, so a caller can answer "unknown" instead of a wrong yes or no.

/** One element, with the offsets of its tags in the source it was read from. */
export interface XmlElementNode {
  readonly name: string;
  /** Attribute values with the predefined and numeric entities decoded. */
  readonly attributes: ReadonlyMap<string, string>;
  /** Offset of the start tag's `<`. */
  readonly start: number;
  /** Offset after the start tag's `>`. */
  readonly contentStart: number;
  /** Offset of the end tag's `<`; `contentStart` for an empty-element tag. */
  readonly contentEnd: number;
  /** Offset after the element's last character. */
  readonly end: number;
  /** Whether the element is written as an empty-element tag (`<name/>`). */
  readonly selfClosing: boolean;
  readonly children: readonly XmlElementNode[];
  /** The element's own character data: comments left out, CDATA unwrapped, entities decoded. */
  readonly text: string;
}

interface OpenElement {
  readonly name: string;
  readonly attributes: Map<string, string>;
  readonly start: number;
  readonly contentStart: number;
  readonly children: XmlElementNode[];
  text: string;
}

const namePattern = /[^\s/>=<"'&]+/uy;
const whitespacePattern = /\s*/uy;
const predefinedEntities: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  quot: '"',
};

/** Decodes the five predefined entities and numeric references; any other reference stays as written. */
export function decodeXmlText(text: string): string {
  return text.replace(/&(#x[0-9A-Fa-f]+|#\d+|[A-Za-z]+);/gu, (reference, body: string) => {
    if (!body.startsWith('#')) {
      return predefinedEntities[body] ?? reference;
    }
    const code = body[1] === 'x'
      ? Number.parseInt(body.slice(2), 16)
      : Number.parseInt(body.slice(1), 10);
    return Number.isInteger(code) && code > 0 && code <= 0x10FFFF
      ? String.fromCodePoint(code)
      : reference;
  });
}

function matchAt(pattern: RegExp, source: string, index: number): string {
  pattern.lastIndex = index;
  return pattern.exec(source)?.[0] ?? '';
}

/** The offset after a `<!DOCTYPE …>`, whose internal subset may hold `>` and quoted text. */
function documentTypeEnd(source: string, start: number): number {
  let depth = 0;
  let quote: string | undefined;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index] ?? '';
    if (quote !== undefined) {
      quote = character === quote ? undefined : quote;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '[') {
      depth += 1;
    } else if (character === ']') {
      depth -= 1;
    } else if (character === '>' && depth <= 0) {
      return index + 1;
    }
  }
  return -1;
}

/**
 * The root element of an XML document, or `undefined` when the text is not
 * one this reader can follow: an unterminated comment, tag or attribute, a
 * repeated attribute, an end tag that does not close the open element, or no
 * root element at all. Text before the root and anything after its end tag
 * are not read, so a document cut out of a larger output still reads.
 */
export function readXmlDocument(source: string): XmlElementNode | undefined {
  const open: OpenElement[] = [];
  let index = 0;
  while (index < source.length) {
    const tag = source.indexOf('<', index);
    const parent = open.at(-1);
    if (tag === -1) {
      return undefined;
    }
    if (parent !== undefined) {
      parent.text += decodeXmlText(source.slice(index, tag));
    }
    if (source.startsWith('<!--', tag)) {
      const end = source.indexOf('-->', tag + 4);
      if (end === -1) {
        return undefined;
      }
      index = end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', tag)) {
      const end = source.indexOf(']]>', tag + 9);
      if (end === -1 || parent === undefined) {
        return undefined;
      }
      parent.text += source.slice(tag + 9, end);
      index = end + 3;
      continue;
    }
    if (source.startsWith('<?', tag)) {
      const end = source.indexOf('?>', tag + 2);
      if (end === -1) {
        return undefined;
      }
      index = end + 2;
      continue;
    }
    if (source.startsWith('<!', tag)) {
      const end = parent === undefined ? documentTypeEnd(source, tag + 2) : -1;
      if (end === -1) {
        return undefined;
      }
      index = end;
      continue;
    }
    if (source[tag + 1] === '/') {
      const name = matchAt(namePattern, source, tag + 2);
      const close = tag +
        2 +
        name.length +
        matchAt(whitespacePattern, source, tag + 2 + name.length).length;
      if (parent === undefined || name !== parent.name || source[close] !== '>') {
        return undefined;
      }
      open.pop();
      const element: XmlElementNode = {
        name: parent.name,
        attributes: parent.attributes,
        start: parent.start,
        contentStart: parent.contentStart,
        contentEnd: tag,
        end: close + 1,
        selfClosing: false,
        children: parent.children,
        text: parent.text,
      };
      const outer = open.at(-1);
      if (outer === undefined) {
        return element;
      }
      outer.children.push(element);
      index = close + 1;
      continue;
    }
    const name = matchAt(namePattern, source, tag + 1);
    if (name === '') {
      return undefined;
    }
    const attributes = new Map<string, string>();
    let cursor = tag + 1 + name.length;
    let selfClosing = false;
    for (;;) {
      const gap = matchAt(whitespacePattern, source, cursor).length;
      cursor += gap;
      if (source[cursor] === '>') {
        cursor += 1;
        break;
      }
      if (source[cursor] === '/' && source[cursor + 1] === '>') {
        selfClosing = true;
        cursor += 2;
        break;
      }
      const attribute = matchAt(namePattern, source, cursor);
      // XML wants white space before each attribute.
      if (attribute === '' || gap === 0 || attributes.has(attribute)) {
        return undefined;
      }
      cursor += attribute.length;
      cursor += matchAt(whitespacePattern, source, cursor).length;
      if (source[cursor] !== '=') {
        return undefined;
      }
      cursor += 1;
      cursor += matchAt(whitespacePattern, source, cursor).length;
      const quote = source[cursor];
      const end = quote === '"' || quote === "'" ? source.indexOf(quote, cursor + 1) : -1;
      if (end === -1) {
        return undefined;
      }
      attributes.set(attribute, decodeXmlText(source.slice(cursor + 1, end)));
      cursor = end + 1;
    }
    if (!selfClosing) {
      open.push({ name, attributes, start: tag, contentStart: cursor, children: [], text: '' });
      index = cursor;
      continue;
    }
    const element: XmlElementNode = {
      name,
      attributes,
      start: tag,
      contentStart: cursor,
      contentEnd: cursor,
      end: cursor,
      selfClosing: true,
      children: [],
      text: '',
    };
    if (parent === undefined) {
      return element;
    }
    parent.children.push(element);
    index = cursor;
  }
  return undefined;
}

/**
 * What a native project file says about one setting. `unknown` is a file the
 * reader could not follow: the caller reports that instead of treating it as
 * a yes or a no.
 */
export type NativeConfigReading<Value> =
  | { readonly state: 'set'; readonly value: Value }
  | { readonly state: 'unset' }
  | { readonly state: 'unknown' };

/** The `<application>` element of an Android manifest; `undefined` without one, `'unknown'` when unreadable. */
export function readAndroidManifestApplication(
  manifest: string,
): XmlElementNode | 'unknown' | undefined {
  const root = readXmlDocument(manifest);
  if (root === undefined || root.name !== 'manifest') {
    return 'unknown';
  }
  const applications = root.children.filter((child) => child.name === 'application');
  // A manifest has one application element; with two the merged result is not this reader's to guess.
  return applications.length > 1 ? 'unknown' : applications[0];
}

/**
 * The `android:value` of the `<meta-data>` that `<application>` itself holds
 * under `name`. An entry of an activity, a service or any other component
 * with the same name is that component's, not the application's, and does not
 * count. An entry without a value reads as an empty string.
 */
export function readAndroidApplicationMetaData(
  manifest: string,
  name: string,
): NativeConfigReading<string> {
  const application = readAndroidManifestApplication(manifest);
  if (application === 'unknown') {
    return { state: 'unknown' };
  }
  const entry = application?.children.find((child) =>
    child.name === 'meta-data' && child.attributes.get('android:name') === name);
  return entry === undefined
    ? { state: 'unset' }
    : { state: 'set', value: entry.attributes.get('android:value') ?? '' };
}

/** The root dictionary of a property list (`<plist><dict>`, or a bare `<dict>`), when it is one. */
export function readPlistRootDictionary(plist: string): XmlElementNode | undefined {
  const root = readXmlDocument(plist);
  if (root?.name === 'dict') {
    return root;
  }
  const value = root?.name === 'plist' && root.children.length === 1 ? root.children[0] : undefined;
  return value?.name === 'dict' ? value : undefined;
}

/**
 * The value element stored under `key` in the root dictionary of a property
 * list. A key of the same name inside a nested dictionary or array belongs to
 * that value and does not count. `unknown` when the document is not a
 * dictionary of key and value pairs.
 */
export function readPlistRootEntry(
  plist: string,
  key: string,
): NativeConfigReading<XmlElementNode> {
  const dictionary = readPlistRootDictionary(plist);
  if (dictionary === undefined || dictionary.children.length % 2 !== 0) {
    return { state: 'unknown' };
  }
  let found: XmlElementNode | undefined;
  for (let index = 0; index < dictionary.children.length; index += 2) {
    const name = dictionary.children[index];
    const value = dictionary.children[index + 1];
    if (name?.name !== 'key' || value === undefined || value.name === 'key') {
      return { state: 'unknown' };
    }
    if (found === undefined && name.text.trim() === key) {
      found = value;
    }
  }
  return found === undefined ? { state: 'unset' } : { state: 'set', value: found };
}
