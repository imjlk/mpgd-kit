import assert from 'node:assert/strict';

import {
  readWorkspaceYaml,
  workspaceSetting,
  type WorkspaceYamlNode,
} from '../src/pnpm-workspace-manifest.js';

// The structural reader for pnpm-workspace.yaml: the forms it follows are read
// as YAML reads them, and any other form is unknown, never a partial reading.

/** A node as plain data: scalars as strings (`null:` / `number:` for non-strings), unknowns as `?`. */
function plain(node: WorkspaceYamlNode | undefined): unknown {
  if (node === undefined) {
    return undefined;
  }
  switch (node.kind) {
    case 'scalar':
      return node.string ? node.value : `non-string:${node.value}`;
    case 'sequence':
      return node.items.map(plain);
    case 'mapping':
      return Object.fromEntries([...node.entries].map(([key, value]) => [key, plain(value)]));
    case 'unknown':
      return '?';
  }
}

const read = (content: string): Record<string, unknown> =>
  Object.fromEntries(
    [...readWorkspaceYaml(content).entries].map(([key, value]) => [key, plain(value)]),
  );
const setting = (content: string, key: string): unknown => plain(
  workspaceSetting(readWorkspaceYaml(content), key),
);

// The block forms pnpm writes, with quoted keys, comments and blank lines.
{
  assert.deepEqual(
    read([
      '# The game workspace',
      'packages:',
      "  - 'apps/*'",
      '  - games/* # every game',
      '',
      'catalog:',
      "  '@ttsc/lint': 0.40.1",
      '  typescript: "7.0.2"   # pinned',
      '  ttsc: ^0.40.1',
      'catalogs:',
      '  # named catalogs',
      '  legacy:',
      "    is-odd: '^3.0.1'",
      '',
      '  tools: { vite: 8.4.4, "vitest": ^5.1.2 }',
      'minimumReleaseAgeExclude:',
      "- '@mpgd/platform'",
      '- left-pad',
      'allowBuilds:',
      '  esbuild: true',
      '',
    ].join('\n')),
    {
      packages: ['apps/*', 'games/*'],
      catalog: { '@ttsc/lint': '0.40.1', typescript: '7.0.2', ttsc: '^0.40.1' },
      catalogs: {
        legacy: { 'is-odd': '^3.0.1' },
        tools: { vite: '8.4.4', vitest: '^5.1.2' },
      },
      minimumReleaseAgeExclude: ['@mpgd/platform', 'left-pad'],
      allowBuilds: { esbuild: 'non-string:true' },
    },
  );
  // CRLF line endings, a BOM, a document start marker, and four-space indentation.
  assert.deepEqual(
    read("\uFEFF---\r\ncatalog:\r\n    typescript: 7.0.2\r\n    vite: '8.4.4'\r\nother: x\r\n"),
    { catalog: { typescript: '7.0.2', vite: '8.4.4' }, other: 'x' },
  );
  // A flow mapping over several lines, with comments and a trailing comma.
  assert.deepEqual(
    read(
      'catalog: {\n  typescript: 7.0.2, # the compiler\n  # whole-line comment\n  "@ttsc/lint": \'0.40.1\',\n}\nnext: 1\n',
    ),
    { catalog: { typescript: '7.0.2', '@ttsc/lint': '0.40.1' }, next: 'non-string:1' },
  );
  // An empty value, null and an empty collection.
  assert.deepEqual(read('catalog:\ncatalogs: ~\npackages: []\nempty: {}\n'), {
    catalog: 'non-string:',
    catalogs: 'non-string:~',
    packages: [],
    empty: {},
  });
  // Which plain scalars YAML reads as something other than a string.
  assert.deepEqual(
    read([
      'a: 7', 'b: 7.0', 'c: 7.0.2', 'd: ^7.0.2', 'e: 1e3', 'f: 0x1F', 'g: .inf', 'h: false',
      'i: null', 'j: 2026-12-20', 'k: latest', 'l: 1.x', 'm: npm:other@^1', "n: it's",
    ].join('\n')),
    {
      a: 'non-string:7',
      b: 'non-string:7.0',
      c: '7.0.2',
      d: '^7.0.2',
      e: 'non-string:1e3',
      f: 'non-string:0x1F',
      g: 'non-string:.inf',
      h: 'non-string:false',
      i: 'non-string:null',
      j: 'non-string:2026-12-20',
      k: 'latest',
      l: '1.x',
      m: 'npm:other@^1',
      n: "it's",
    },
  );
}

// A top-level key that is not there is undefined; one the reader may have
// missed is unknown.
{
  assert.equal(setting('packages: []\n', 'catalog'), undefined);
  assert.equal(setting('', 'catalog'), undefined);
  assert.equal(setting('# only a comment\n', 'catalog'), undefined);
  assert.equal(setting('? [complex, key]\n: value\npackages: []\n', 'catalog'), '?');
  assert.deepEqual(setting('? [complex, key]\n: value\npackages: []\n', 'packages'), []);
  assert.equal(setting('  indented: 1\n', 'indented'), '?');
  assert.equal(setting('- item\n', 'item'), '?');
  // A second document, a document end or a directive leaves the rest unread.
  assert.equal(setting('packages: []\n---\ncatalog:\n  a: 1.0.0\n', 'catalog'), '?');
  assert.equal(setting('%YAML 1.2\n---\ncatalog: {}\n', 'catalog'), '?');
  // A tab in indentation is no YAML at all.
  assert.equal(setting('catalog:\n\ttypescript: 7.0.2\n', 'catalog'), '?');
}

// Forms the reader does not follow are unknown where they stand, and the
// keys around them are still read.
{
  const unknownValues = [
    'catalog: &shared\n  typescript: 7.0.2',
    'catalog: *shared',
    'catalog: !!map {}',
    'catalog: |\n  typescript: 7.0.2',
    'catalog: >-\n  text',
    'catalog: typescript: 7.0.2',
    'catalog: "a\\u0062"',
    "catalog: 'over\n  two lines'",
    'catalog: plain\n  continued',
    'catalog: @mpgd/platform',
    'catalog: `cmd`',
    'catalog: [a, [b]]',
    'catalog: [a, {b: c}]',
    'catalog: { a: [b] }',
    'catalog: { a: 1.0.0, a: 2.0.0 }',
    'catalog: [a b c',
    'catalog: [a] trailing',
    "catalog: 'a' trailing",
    'catalog:\n  typescript: 7.0.2\n  typescript: 7.0.3',
    'catalog:\n  <<: *base\n  typescript: 7.0.2',
    'catalog:\n  ? complex\n  : value',
    'catalog:\n    typescript: 7.0.2\n  vite: 8.4.4',
    'catalog:\n  typescript: 7.0.2\n  - item',
    'catalog:\n  - a\n  b: 1',
    'catalog:\n  "esc\\"aped": 1.0.0',
  ];
  for (const value of unknownValues) {
    assert.deepEqual(
      read(`before: 1.0.0\n${value}\nafter: 2.0.0\n`),
      {
        before: '1.0.0',
        catalog: '?',
        after: '2.0.0',
      },
      value,
    );
  }
  // A deeper line after an entry continues that entry's value, which is unknown; the rest is read.
  assert.deepEqual(read('catalog:\n  typescript: 7.0.2\n   vite: 8.4.4\n  ttsc: 0.40.1\n'), {
    catalog: { typescript: '?', ttsc: '0.40.1' },
  });
  // A key twice at the top is unknown, not its first or last value.
  assert.deepEqual(read('catalog:\n  a: 1.0.0\ncatalog:\n  a: 2.0.0\n'), { catalog: '?' });
  // Items of a block sequence are read one by one: an item the reader does
  // not follow is unknown and the others stay.
  assert.deepEqual(
    read([
      'list:',
      "  - '@mpgd/platform'",
      '  - "@mpgd\\/bridge"',
      '  - key: value',
      '  - - nested',
      '  -',
      '    - deeper',
      '  - [flow, item]',
      '  - plain # comment',
      '  -',
      'next: 1.0.0',
    ].join('\n')),
    {
      list: ['@mpgd/platform', '?', '?', '?', '?', ['flow', 'item'], 'plain', 'non-string:'],
      next: '1.0.0',
    },
  );
  // A sequence item out of line with the others makes the list unknown.
  assert.deepEqual(read('list:\n   - a\n  - b\nnext: 1.0.0\n'), { list: '?', next: '1.0.0' });
  assert.deepEqual(read('list:\n  - a\n - b\nnext: 1.0.0\n'), { list: '?', next: '1.0.0' });
  // A deeper line continues the item as a multi-line scalar (YAML reads "a - b"): that item is unknown.
  assert.deepEqual(read('list:\n  - a\n   - b\nnext: 1.0.0\n'), { list: ['?'], next: '1.0.0' });
  // A nested mapping inside a mapping is read; a value that runs on to a deeper line is not.
  assert.deepEqual(
    read(
      'catalogs:\n  legacy:\n    is-odd: ^3.0.1\n  broken:\n    is-even: 1.0.0\n     deeper: 2\n',
    ),
    { catalogs: { legacy: { 'is-odd': '^3.0.1' }, broken: { 'is-even': '?' } } },
  );
}

console.info('pnpm-workspace.yaml structural reader passed.');
