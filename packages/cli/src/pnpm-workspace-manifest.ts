/**
 * A structural reader for `pnpm-workspace.yaml`.
 *
 * The CLI reads a few settings from the workspace file that installs a game
 * (the release-age exclusions and the catalogs its Capacitor shell's own
 * install needs) and must read them as pnpm does, or not at all. It has no
 * YAML library, so this reads the forms those settings are written in: a
 * block mapping at the top; block and flow mappings and sequences inside it;
 * plain, single-quoted and double-quoted scalars on one line; comments and
 * blank lines anywhere. pnpm 11 reads the file with js-yaml and edits it with
 * the `yaml` package; both read this subset the same way.
 *
 * A form outside it is reported as `unknown`, never read approximately: an
 * anchor, an alias, a tag, a block scalar, a scalar over several lines, an
 * escape sequence, a merge or complex key, a key that appears twice, a nested
 * collection inside a flow collection, a tab in indentation, or a second
 * document. A plain scalar keeps the text it is written as, and says whether
 * a YAML reader takes it as a string at all (`7` is a number and `true` a
 * boolean, while `7.0.2` and `^7.0.2` are strings).
 */

export type WorkspaceYamlNode =
  /** An empty value is a plain empty scalar: YAML's null. */
  | { readonly kind: 'scalar'; readonly value: string; readonly string: boolean }
  | { readonly kind: 'sequence'; readonly items: readonly WorkspaceYamlNode[] }
  | { readonly kind: 'mapping'; readonly entries: ReadonlyMap<string, WorkspaceYamlNode> }
  /** A value written in a form this reader does not follow, and which one. */
  | { readonly kind: 'unknown'; readonly reason: string };

export interface WorkspaceYamlDocument {
  /** The top-level keys this reader could read, each with its value. */
  readonly entries: ReadonlyMap<string, WorkspaceYamlNode>;
  /**
   * Why some top-level content could not be read, when it could not: a key
   * this reader did not find may then still be in the file.
   */
  readonly unreadable?: string;
}

interface Line {
  /** Offset of the line's first character in the text. */
  readonly start: number;
  /** Leading spaces. */
  readonly indent: number;
  /** The line after its indentation, without the line break. */
  readonly content: string;
  /** Blank, or a comment and nothing else. */
  readonly blank: boolean;
}

interface Parsed {
  readonly node: WorkspaceYamlNode;
  /** Index of the first line after the value. */
  readonly next: number;
}

const unknown = (reason: string): WorkspaceYamlNode => ({ kind: 'unknown', reason });
const nullScalar: WorkspaceYamlNode = { kind: 'scalar', value: '', string: false };

/** Plain scalars YAML reads as null, a boolean, a number or a date rather than as a string. */
const nonStringPlain = [
  /^(?:~|null|Null|NULL)?$/u,
  /^(?:true|True|TRUE|false|False|FALSE)$/u,
  /^[-+]?(?:0b[01_]+|0o?[0-7_]+|0x[0-9a-fA-F_]+|[0-9][0-9_]*)$/u,
  /^[-+]?(?=\.?[0-9])[0-9_]*(?:\.[0-9_]*)?(?:[eE][-+]?[0-9]+)?$/u,
  /^[-+]?\.(?:inf|Inf|INF)$|^\.(?:nan|NaN|NAN)$/u,
  /^\d{4}-\d\d?-\d\d?(?:(?:[Tt]|[ \t]+)\d\d?:\d\d:\d\d(?:\.\d*)?(?:[ \t]*(?:Z|[-+]\d\d?(?::\d\d)?))?)?$/u,
];

function plainScalar(value: string): WorkspaceYamlNode {
  return { kind: 'scalar', value, string: !nonStringPlain.some((pattern) => pattern.test(value)) };
}

/** Whether `#` at `index` starts a comment: at the start of a line or after white space. */
function startsComment(text: string, index: number): boolean {
  return text[index] === '#' && (index === 0 || /\s/u.test(text[index - 1] ?? ''));
}

function lineEnd(text: string, index: number): number {
  const end = text.indexOf('\n', index);
  return end === -1 ? text.length : end;
}

/** Whether the rest of a line, from `index`, is blank or a comment. */
function restIsBlank(text: string, index: number): boolean {
  return /^[ \t\r]*(?:#.*)?$/u.test(text.slice(index, lineEnd(text, index)));
}

const isDashItem = (content: string): boolean => /^-(?:[ \t]|$)/u.test(content);

/**
 * A scalar inside a flow collection, from `index`: quoted, or plain up to a
 * comma, the collection's end, a comment or the line's end. A mapping key
 * also ends at its `:`.
 */
function readFlowScalar(
  text: string,
  index: number,
  key: boolean,
): { readonly node: WorkspaceYamlNode; readonly end: number; readonly quoted: boolean } | undefined {
  const character = text[index];
  if (character === "'") {
    const quoted = /'((?:[^'\n]|'')*)'/uy;
    quoted.lastIndex = index;
    const match = quoted.exec(text);
    return match === null
      ? undefined
      : {
          node: { kind: 'scalar', value: (match[1] ?? '').replaceAll("''", "'"), string: true },
          end: index + match[0].length,
          quoted: true,
        };
  }
  if (character === '"') {
    // An escape sequence is not decoded; no setting the CLI reads needs one.
    const quoted = /"([^"\\\n]*)"/uy;
    quoted.lastIndex = index;
    const match = quoted.exec(text);
    return match === null
      ? undefined
      : {
          node: { kind: 'scalar', value: match[1] ?? '', string: true },
          end: index + match[0].length,
          quoted: true,
        };
  }
  let end = index;
  while (end < text.length && !',]}\n'.includes(text[end] ?? '') && !startsComment(text, end)
    && !(key && text[end] === ':' && /^(?:[\s,}]|$)/u.test(text[end + 1] ?? ''))) {
    end += 1;
  }
  const value = text.slice(index, end).trim();
  if (value === '' || /[[\]{}"']|^[&*!|>%@`]|^[-?:](?:\s|$)|:(?:\s|$)/u.test(value)) {
    return undefined;
  }
  return { node: plainScalar(value), end, quoted: false };
}

/**
 * The flow sequence or mapping whose bracket is at `open`, which may run over
 * several lines, and the offset after its closing bracket. A comma or a
 * bracket inside a quoted scalar belongs to it, and a comment ends at its
 * line. `undefined` for anything else: a nested collection, an escape
 * sequence, two items without a comma, a key twice, no closing bracket, or
 * text after it on its line.
 */
function readFlow(
  text: string,
  open: number,
): { readonly node: WorkspaceYamlNode; readonly end: number } | undefined {
  const mapping = text[open] === '{';
  const close = mapping ? '}' : ']';
  const items: WorkspaceYamlNode[] = [];
  const entries = new Map<string, WorkspaceYamlNode>();
  let itemAllowed = true;
  let index = open + 1;
  const skipSpace = (): void => {
    while (index < text.length && (/\s/u.test(text[index] ?? '') || startsComment(text, index))) {
      index = startsComment(text, index) ? lineEnd(text, index) : index + 1;
    }
  };
  for (;;) {
    skipSpace();
    const character = text[index];
    if (character === undefined) {
      return undefined;
    }
    if (character === close) {
      return restIsBlank(text, index + 1)
        ? {
            node: mapping ? { kind: 'mapping', entries } : { kind: 'sequence', items },
            end: index + 1,
          }
        : undefined;
    }
    if (character === ',') {
      if (itemAllowed) {
        return undefined;
      }
      itemAllowed = true;
      index += 1;
      continue;
    }
    if (!itemAllowed || character === '[' || character === '{') {
      return undefined;
    }
    if (!mapping) {
      const item = readFlowScalar(text, index, false);
      if (item === undefined) {
        return undefined;
      }
      items.push(item.node);
      index = item.end;
      itemAllowed = false;
      continue;
    }
    const key = readFlowScalar(text, index, true);
    if (key === undefined || key.node.kind !== 'scalar' || entries.has(key.node.value)) {
      return undefined;
    }
    index = key.end;
    while (text[index] === ' ' || text[index] === '\t') {
      index += 1;
    }
    if (text[index] !== ':' || (!key.quoted && !/^(?:[\s,}]|$)/u.test(text[index + 1] ?? ''))) {
      return undefined;
    }
    index += 1;
    skipSpace();
    let value: WorkspaceYamlNode = nullScalar;
    if (text[index] !== ',' && text[index] !== '}') {
      if (text[index] === '[' || text[index] === '{') {
        return undefined;
      }
      const read = readFlowScalar(text, index, false);
      if (read === undefined) {
        return undefined;
      }
      value = read.node;
      index = read.end;
    }
    entries.set(key.node.value, value);
    itemAllowed = false;
  }
}

/** A block-mapping key at the start of `content`, and the column after its `:`. */
function readKey(
  content: string,
): { readonly key: string; readonly after: number } | { readonly error: string } {
  let key: string;
  let end: number;
  const first = content[0] ?? '';
  if (first === "'" || first === '"') {
    const match = first === "'"
      ? /^'((?:[^']|'')*)'/u.exec(content)
      : /^"([^"\\]*)"/u.exec(content);
    if (match === null) {
      return { error: 'a quoted key with an escape sequence, or over several lines' };
    }
    key = first === "'" ? (match[1] ?? '').replaceAll("''", "'") : (match[1] ?? '');
    end = match[0].length;
    while (content[end] === ' ' || content[end] === '\t') {
      end += 1;
    }
    if (content[end] !== ':') {
      return { error: 'a quoted scalar where a key was expected' };
    }
  } else {
    if (/^[[\]{},#&*!|>%@`]|^[-?:](?:[ \t]|$)/u.test(content)) {
      return {
        error: 'a complex key, an anchor, an alias, a tag or a collection where a key was expected',
      };
    }
    const colon = /:(?=[ \t]|$)/u.exec(content);
    if (colon === null) {
      return { error: 'a line that is not a key and its value' };
    }
    end = colon.index;
    key = content.slice(0, end).trimEnd();
    if (key === '<<' || /[ \t]#/u.test(key)) {
      return { error: key === '<<' ? 'a merge key' : 'a comment inside a key' };
    }
  }
  if (!/^(?:[ \t]|$)/u.test(content.slice(end + 1))) {
    return { error: 'a key whose : is not followed by a space' };
  }
  return { key, after: end + 1 };
}

class Reader {
  readonly #text: string;
  readonly #lines: readonly Line[];

  constructor(text: string, lines: readonly Line[]) {
    this.#text = text;
    this.#lines = lines;
  }

  /** The index of the first line from `index` that is not blank, or past the end. */
  #content(index: number): number {
    let current = index;
    while (current < this.#lines.length && this.#lines[current]?.blank === true) {
      current += 1;
    }
    return current;
  }

  /** The index after the lines from `index` that are blank or indented deeper than `indent`. */
  #skipDeeper(index: number, indent: number): number {
    let current = index;
    for (;;) {
      const line = this.#lines[current];
      if (line === undefined || (!line.blank && line.indent <= indent)) {
        return current;
      }
      current += 1;
    }
  }

  /** The index of the line that holds `offset`. */
  #lineAt(offset: number): number {
    let low = 0;
    let high = this.#lines.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((this.#lines[middle]?.start ?? 0) <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return low;
  }

  /**
   * The value that starts at column `column` of line `index`, owned by a key
   * or a sequence item at indentation `owner`. A key's value may be a block
   * collection on the following lines, and a sequence there may sit at the
   * key's own indentation.
   */
  value(index: number, column: number, owner: number, ownedBy: 'key' | 'item'): Parsed {
    const line = this.#lines[index];
    if (line === undefined) {
      return { node: nullScalar, next: index };
    }
    const rest = line.content.slice(column);
    const offset = line.start + line.indent + column + (rest.length - rest.trimStart().length);
    const text = rest.trim();
    const after = index + 1;
    // Content on the following lines deeper than the owner continues an
    // inline value, which YAML reads as a scalar over several lines or not at all.
    const inline = (node: WorkspaceYamlNode, next: number): Parsed => {
      const continued = this.#content(next);
      const following = this.#lines[continued];
      return following !== undefined && following.indent > owner
        ? {
            node: unknown('a value that continues on the next line'),
            next: this.#skipDeeper(next, owner),
          }
        : { node, next };
    };
    if (text === '' || text.startsWith('#')) {
      return ownedBy === 'key' ? this.#block(after, owner) : this.#itemBlock(after, owner);
    }
    const first = text[0] ?? '';
    if ('&*!'.includes(first)) {
      return {
        node: unknown('an anchor, an alias or a tag'),
        next: this.#skipDeeper(after, owner),
      };
    }
    if (first === '|' || first === '>') {
      return { node: unknown('a block scalar'), next: this.#skipDeeper(after, owner) };
    }
    if (first === '[' || first === '{') {
      const flow = readFlow(this.#text, offset);
      if (flow === undefined) {
        return {
          node: unknown('a flow collection with a nested collection, an escape sequence or no end'),
          next: this.#skipDeeper(after, owner),
        };
      }
      return inline(flow.node, this.#lineAt(flow.end - 1) + 1);
    }
    if (ownedBy === 'item' && isDashItem(text)) {
      return {
        node: unknown('a sequence inside a sequence'),
        next: this.#skipDeeper(after, owner),
      };
    }
    if (first === "'" || first === '"') {
      const scalar = readFlowScalar(text, 0, false);
      if (scalar === undefined || !restIsBlank(text, scalar.end)) {
        return {
          node: unknown(ownedBy === 'item' && scalar !== undefined
            ? 'a mapping inside a sequence'
            : 'a quoted scalar with an escape sequence, over several lines, or with text after it'),
          next: this.#skipDeeper(after, owner),
        };
      }
      return inline(scalar.node, after);
    }
    const plain = text.replace(/[ \t]+#.*$/u, '');
    if (/:(?:[ \t]|$)/u.test(plain)) {
      return {
        node: unknown(ownedBy === 'item' ? 'a mapping inside a sequence' : 'a mapping on one line'),
        next: this.#skipDeeper(after, owner),
      };
    }
    if (/^[,%@`]|^[-?](?:[ \t]|$)/u.test(plain)) {
      return {
        node: unknown('a plain scalar that starts with a reserved character'),
        next: this.#skipDeeper(after, owner),
      };
    }
    return inline(plainScalar(plain), after);
  }

  /** A key's block value from line `index`: a mapping or a sequence, or nothing (null). */
  #block(index: number, owner: number): Parsed {
    const first = this.#content(index);
    const line = this.#lines[first];
    if (line === undefined) {
      return { node: nullScalar, next: first };
    }
    if (line.indent > owner) {
      return isDashItem(line.content)
        ? this.#sequence(first, line.indent, owner)
        : this.#mapping(first, line.indent, owner);
    }
    if (line.indent === owner && isDashItem(line.content)) {
      return this.#sequence(first, owner, owner);
    }
    return { node: nullScalar, next: first };
  }

  /** What follows an empty sequence item: nothing (null), or a nested collection this reader does not read. */
  #itemBlock(index: number, owner: number): Parsed {
    const first = this.#content(index);
    const line = this.#lines[first];
    return line !== undefined && line.indent > owner
      ? { node: unknown('a collection inside a sequence'), next: this.#skipDeeper(first, owner) }
      : { node: nullScalar, next: first };
  }

  /** A block sequence whose items sit at `indent`, under a key at `owner`. */
  #sequence(index: number, indent: number, owner: number): Parsed {
    const items: WorkspaceYamlNode[] = [];
    let current = index;
    for (;;) {
      current = this.#content(current);
      const line = this.#lines[current];
      // The sequence ends at a line no deeper than its key, unless that line
      // is one of its items, which may sit at the key's own indentation.
      if (line === undefined
        || (line.indent <= owner && (line.indent < indent || !isDashItem(line.content)))) {
        return { node: { kind: 'sequence', items }, next: current };
      }
      if (line.indent !== indent || !isDashItem(line.content)) {
        return {
          node: unknown('a sequence item out of line with the others'),
          next: this.#skipDeeper(current, owner),
        };
      }
      const item = this.value(current, 1, indent, 'item');
      items.push(item.node);
      current = item.next;
    }
  }

  /** A block mapping whose keys sit at `indent`, under an owner at `owner`. */
  #mapping(index: number, indent: number, owner: number): Parsed {
    const entries = new Map<string, WorkspaceYamlNode>();
    let current = index;
    for (;;) {
      current = this.#content(current);
      const line = this.#lines[current];
      if (line === undefined || line.indent <= owner) {
        return { node: { kind: 'mapping', entries }, next: current };
      }
      if (line.indent !== indent || isDashItem(line.content)) {
        return {
          node: unknown('a mapping entry out of line with the others'),
          next: this.#skipDeeper(current, owner),
        };
      }
      const key = readKey(line.content);
      if ('error' in key) {
        return { node: unknown(key.error), next: this.#skipDeeper(current, owner) };
      }
      if (entries.has(key.key)) {
        return {
          node: unknown(`the key ${JSON.stringify(key.key)} appears twice`),
          next: this.#skipDeeper(current, owner),
        };
      }
      const value = this.value(current, key.after, indent, 'key');
      entries.set(key.key, value.node);
      current = value.next;
    }
  }

  /** The top-level block mapping. */
  document(): WorkspaceYamlDocument {
    const entries = new Map<string, WorkspaceYamlNode>();
    let unreadable: string | undefined;
    let current = this.#content(0);
    // A document start marker on the first line opens the one document.
    if (/^---(?:[ \t]+#.*)?[ \t]*$/u.test(this.#lines[current]?.content ?? '')
      && this.#lines[current]?.indent === 0) {
      current = this.#content(current + 1);
    }
    for (;;) {
      const line = this.#lines[current];
      if (line === undefined) {
        return { entries, ...(unreadable === undefined ? {} : { unreadable }) };
      }
      if (line.indent === 0 && /^(?:---|\.\.\.)(?:[ \t]|$)|^%/u.test(line.content)) {
        return { entries, unreadable: 'a second document, a document end or a directive' };
      }
      if (line.indent > 0 || isDashItem(line.content)) {
        unreadable ??= 'a line indented under no key, or a sequence at the top';
        current = this.#content(this.#skipDeeper(current + 1, 0));
        continue;
      }
      const key = readKey(line.content);
      if ('error' in key) {
        unreadable ??= key.error;
        current = this.#content(this.#skipDeeper(current + 1, 0));
        continue;
      }
      const value = this.value(current, key.after, 0, 'key');
      entries.set(
        key.key,
        entries.has(key.key)
          ? unknown(`the key ${JSON.stringify(key.key)} appears twice`)
          : value.node,
      );
      current = this.#content(value.next);
    }
  }
}

/** Reads `pnpm-workspace.yaml` content; see the module comment for what it follows. */
export function readWorkspaceYaml(content: string): WorkspaceYamlDocument {
  const text = content.replace(/^\uFEFF/u, '');
  const lines: Line[] = [];
  for (let start = 0; start <= text.length;) {
    const end = lineEnd(text, start);
    const raw = text.slice(start, end).replace(/\r$/u, '');
    const indentation = /^[ \t]*/u.exec(raw)?.[0] ?? '';
    const blank = /^[ \t]*(?:#.*)?$/u.test(raw);
    if (!blank && indentation.includes('\t')) {
      return { entries: new Map(), unreadable: 'a tab in indentation' };
    }
    lines.push({
      start,
      indent: indentation.length,
      content: raw.slice(indentation.length),
      blank,
    });
    if (end === text.length) {
      break;
    }
    start = end + 1;
  }
  return new Reader(text, lines).document();
}

/**
 * A top-level setting of a read document: its value; `undefined` when the
 * file has no such key; `unknown` when the file may hold it in a form this
 * reader does not follow.
 */
export function workspaceSetting(
  document: WorkspaceYamlDocument,
  key: string,
): WorkspaceYamlNode | undefined {
  const value = document.entries.get(key);
  if (value !== undefined) {
    return value;
  }
  return document.unreadable === undefined ? undefined : unknown(document.unreadable);
}
