import assert from 'node:assert/strict';
import test from 'node:test';

import {
  evaluateChangesetPolicy,
  findChangesetWaiver,
  isReleaseManifestEdit,
  isReleaseRelevant,
  parseChangesetPackages,
  type ChangesetPolicyInput,
} from './changeset-policy.js';

const publishablePackages = [
  { name: '@mpgd/cli', directory: 'packages/cli' },
  { name: '@mpgd/platform', directory: 'packages/platform' },
  { name: '@mpgd/adapter-ait', directory: 'adapters/ait' },
];

const input = (overrides: Partial<ChangesetPolicyInput>): ChangesetPolicyInput => ({
  changedFiles: [],
  publishablePackages,
  addedChangesets: [],
  releaseManifests: [],
  statements: [],
  ...overrides,
});

const modified = (...paths: string[]) => paths.map((path) => ({ status: 'M', path }));

await test('changes outside publishable packages need no changeset', () => {
  const result = evaluateChangesetPolicy(
    input({
      changedFiles: modified(
        'tools/policy/manifest-policy.ts',
        'lint.source.config.ts',
        'apps/target-devvit/src/server/index.ts',
        'docs/GAME_DEVELOPMENT.md',
        '.github/workflows/ci.yml',
      ),
    }),
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.affectedPackages, []);
});

await test('tests, changelogs and package docs do not count as a release change', () => {
  const result = evaluateChangesetPolicy(
    input({
      changedFiles: modified(
        'packages/platform/src/routes.test.ts',
        'packages/platform/test/routes-dist-import.mjs',
        'packages/platform/README.md',
        'packages/cli/CHANGELOG.md',
      ),
    }),
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.affectedPackages, []);
  assert.equal(isReleaseRelevant('src/index.ts'), true);
  assert.equal(isReleaseRelevant('package.json'), true);
  assert.equal(isReleaseRelevant('android/build.gradle'), true);
  assert.equal(isReleaseRelevant('templates/phaser-game/AGENTS.md'), true);
  assert.equal(isReleaseRelevant('docs/phaser.md'), false);
});

await test('a publishable change without a changeset or a stated reason fails', () => {
  const result = evaluateChangesetPolicy(
    input({
      changedFiles: modified('packages/platform/src/routes.ts', 'adapters/ait/package.json'),
      statements: ['Tidies the routes helper.', 'Changeset: none'],
    }),
  );
  assert.equal(result.ok, false);
  assert.deepEqual(result.affectedPackages, ['@mpgd/adapter-ait', '@mpgd/platform']);
  assert.match(result.summary, /without a changeset: @mpgd\/adapter-ait, @mpgd\/platform/);
  assert.match(result.summary, /pnpm sampo:add/);
  assert.match(result.summary, /Changeset: none — <reason>/);
});

await test('a changeset that names a changed package passes; one for another does not', () => {
  const changedFiles = [
    ...modified('packages/platform/src/routes.ts'),
    { status: 'A', path: '.sampo/changesets/routes.md' },
  ];
  assert.equal(
    evaluateChangesetPolicy(
      input({
        changedFiles,
        addedChangesets: [{ path: '.sampo/changesets/routes.md', packages: ['@mpgd/platform'] }],
      }),
    ).ok,
    true,
  );
  const wrong = evaluateChangesetPolicy(
    input({
      changedFiles,
      addedChangesets: [{ path: '.sampo/changesets/routes.md', packages: ['@mpgd/cli'] }],
    }),
  );
  assert.equal(wrong.ok, false);
  assert.match(wrong.summary, /names @mpgd\/cli, none of which changed/);
});

await test('every changed package needs a changeset entry or the stated reason', () => {
  const partial = input({
    changedFiles: [
      ...modified('packages/platform/src/routes.ts', 'adapters/ait/src/index.ts'),
      { status: 'A', path: '.sampo/changesets/routes.md' },
    ],
    addedChangesets: [{ path: '.sampo/changesets/routes.md', packages: ['@mpgd/platform'] }],
  });
  const missing = evaluateChangesetPolicy(partial);
  assert.equal(missing.ok, false);
  assert.match(missing.summary, /without a changeset: @mpgd\/adapter-ait\. Add one/);
  assert.doesNotMatch(missing.summary, /none of which changed/);

  const waived = evaluateChangesetPolicy({
    ...partial,
    statements: ['Changeset: none — the adapter change renames a private helper.'],
  });
  assert.equal(waived.ok, true);
  assert.match(waived.summary, /covers @mpgd\/platform; none for @mpgd\/adapter-ait, as stated/);

  const complete = evaluateChangesetPolicy({
    ...partial,
    addedChangesets: [
      { path: '.sampo/changesets/routes.md', packages: ['@mpgd/platform', '@mpgd/adapter-ait'] },
    ],
  });
  assert.equal(complete.ok, true);
  assert.match(complete.summary, /covers @mpgd\/adapter-ait, @mpgd\/platform\./);
});

await test('a stated reason in the description or a commit message waives the changeset', () => {
  const changedFiles = modified('packages/cli/src/index.ts');
  for (const statement of [
    'Summary\n\nChangeset: none — comment-only change in the CLI entry.\n',
    '- Changeset: not needed (renames a private helper)',
    'refactor(cli): rename helper\n\nchangeset: none, internal rename only',
  ]) {
    const result = evaluateChangesetPolicy(input({ changedFiles, statements: [statement] }));
    assert.equal(result.ok, true, statement);
    assert.match(result.summary, /as stated/);
  }
  assert.equal(findChangesetWaiver(['Changeset: none', 'changeset: none —  ']), undefined);
  assert.equal(
    findChangesetWaiver(['Changeset: none\n\nChangeset: none — internal helper rename\n']),
    'internal helper rename',
  );
  assert.equal(findChangesetWaiver(['This adds a changeset: none of the old ones apply']), undefined);
});

await test('a release pull request consumes changesets and adds none', () => {
  const changedFiles = [
    ...modified('packages/cli/package.json', 'packages/cli/CHANGELOG.md'),
    { status: 'D', path: '.sampo/changesets/routes.md' },
  ];
  const result = evaluateChangesetPolicy(
    input({ changedFiles, releaseManifests: ['packages/cli/package.json'] }),
  );
  assert.equal(result.ok, true);
  assert.match(result.summary, /Release pull request/);

  // The same paths with a manifest edit a release does not make.
  const edited = evaluateChangesetPolicy(input({ changedFiles }));
  assert.equal(edited.ok, false);
  assert.match(edited.summary, /without a changeset: @mpgd\/cli/);
});

await test('deleting a changeset next to a source change is not a release', () => {
  const result = evaluateChangesetPolicy(
    input({
      changedFiles: [
        ...modified('packages/platform/src/routes.ts', 'packages/platform/package.json'),
        { status: 'D', path: '.sampo/changesets/stale.md' },
      ],
      releaseManifests: ['packages/platform/package.json'],
    }),
  );
  assert.equal(result.ok, false);
  assert.match(result.summary, /without a changeset: @mpgd\/platform/);
});

await test('a release edits only versions in a package manifest', () => {
  const workspace = new Set(['@mpgd/platform', '@mpgd/bridge']);
  const before = {
    name: '@mpgd/capacitor-storekit',
    version: '0.7.7',
    scripts: { build: 'ttsc' },
    dependencies: { '@capacitor/core': '^8.5.1', '@mpgd/platform': '^0.37.0' },
    peerDependencies: { '@mpgd/bridge': '^0.20.0' },
  };
  const released = {
    ...before,
    version: '0.7.8',
    dependencies: { '@mpgd/platform': '^0.38.0', '@capacitor/core': '^8.5.1' },
    peerDependencies: { '@mpgd/bridge': '^0.21.0' },
  };
  assert.equal(isReleaseManifestEdit(before, released, workspace), true);
  assert.equal(isReleaseManifestEdit(before, { ...before, version: '0.7.8' }, workspace), true);
  // A workspace range moved while the package kept its version: not a release.
  assert.equal(isReleaseManifestEdit(before, { ...released, version: '0.7.7' }, workspace), false);
  assert.equal(isReleaseManifestEdit(before, before, workspace), false);
  for (const edited of [
    { ...released, dependencies: { ...released.dependencies, '@capacitor/core': '^9.0.0' } },
    { ...released, dependencies: { ...released.dependencies, '@mpgd/analytics': '^1.0.0' } },
    { ...released, dependencies: { '@capacitor/core': '^8.5.1' } },
    { ...released, scripts: { build: 'ttsc --emit' } },
    { ...released, private: true },
  ]) {
    assert.equal(isReleaseManifestEdit(before, edited, workspace), false, JSON.stringify(edited));
  }
  assert.equal(isReleaseManifestEdit(null, released, workspace), false);
});

await test('changeset frontmatter yields its package names', () => {
  assert.deepEqual(
    parseChangesetPackages(
      '---\nnpm/@mpgd/game-services: minor (Added)\n"npm/@mpgd/cli": patch (Fixed)\n---\n\nText.\n',
    ),
    ['@mpgd/game-services', '@mpgd/cli'],
  );
  assert.deepEqual(parseChangesetPackages('No frontmatter.\n'), []);
});
