import assert from 'node:assert/strict';
import test from 'node:test';

import {
  evaluateChangesetPolicy,
  findChangesetWaiver,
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
  assert.equal(findChangesetWaiver(['This adds a changeset: none of the old ones apply']), undefined);
});

await test('a release pull request consumes changesets and adds none', () => {
  const result = evaluateChangesetPolicy(
    input({
      changedFiles: [
        ...modified('packages/cli/package.json', 'packages/cli/CHANGELOG.md'),
        { status: 'D', path: '.sampo/changesets/routes.md' },
      ],
    }),
  );
  assert.equal(result.ok, true);
  assert.match(result.summary, /Release pull request/);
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
