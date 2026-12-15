// Plain Node observes repair without requiring the compiler under repair.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';

import {
  calcGlobalVirtualStorePathWithSubdeps,
  iterateHashedGraphNodes,
  iteratePkgMeta,
  lockfileToDepGraph,
} from '@pnpm/deps.graph-hasher';
import { convertToLockfileObject } from '@pnpm/lockfile.fs';
import { parse } from 'yaml';

import {
  describeForeignKitDependencyLinks,
  findForeignKitDependencyLinks,
  findKitBuildInstallRoot,
  findKitDependencyLinks,
  isKitDependencyLinkOwnedBy,
} from './kit-dependency-links.mjs';

await test('only the exact install owner suppresses the warning', () => {
  const installRoot = join(tmpdir(), 'game');
  assert.equal(isKitDependencyLinkOwnedBy({ installRoot }, installRoot), true);
  assert.equal(isKitDependencyLinkOwnedBy({ installRoot }, join(installRoot, 'nested-game')), false);
  assert.equal(isKitDependencyLinkOwnedBy({ installRoot, broken: true }, installRoot), false);
  if (process.platform === 'win32') {
    assert.equal(isKitDependencyLinkOwnedBy({ installRoot: 'D:\\game' }, 'C:\\kit'), false);
  }
});

function fixture() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mpgd-kit-links-')));
  const kit = join(root, 'mpgd-kit');
  const game = join(root, 'game');
  const kitStore = join(kit, 'node_modules/.pnpm/dep@1/node_modules/dep');
  const gameStore = join(game, 'node_modules/.pnpm/@scope+dep@1/node_modules/@scope/dep');
  mkdirSync(kitStore, { recursive: true });
  mkdirSync(gameStore, { recursive: true });
  const nodeModules = join(kit, 'adapters/devvit/node_modules');
  mkdirSync(join(nodeModules, '@scope'), { recursive: true });
  symlinkSync(kitStore, join(nodeModules, 'dep'), 'junction');
  return { root, kit, game, gameStore, nodeModules };
}

await test('kit-owned links are not reported', () => {
  const { root, kit } = fixture();
  try {
    assert.deepEqual(findForeignKitDependencyLinks(kit), []);
    assert.equal(describeForeignKitDependencyLinks(kit), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('only accept a declared global store for projects in the selected pnpm installation', () => {
  const { root, kit, game, nodeModules } = fixture();
  try {
    const store = join(root, 'store', 'v11');
    const links = join(store, 'links');
    const modules = join(kit, 'node_modules');
    const storeTarget = (version: string, peer: string) =>
      join(
        links,
        calcGlobalVirtualStorePathWithSubdeps(
          `@scope/dep@${version}:sha512-dGVzdA==`,
          '@scope/dep',
          version,
          { peer: `peer@${peer}:sha512-cGVlcg==` },
        ),
        'node_modules/@scope/dep',
      );
    const global = storeTarget('1.2.3', '1.0.0');
    mkdirSync(global, { recursive: true });
    symlinkSync(global, join(nodeModules, '@scope/dep'), 'junction');
    const metadata = join(modules, '.modules.yaml');
    const state = join(modules, '.pnpm-workspace-state-v1.json');
    const project = join(kit, 'adapters/devvit');
    const settings = { enableGlobalVirtualStore: true };
    const projects = { [project]: { name: '@test/devvit' } };
    writeFileSync(
      metadata,
      JSON.stringify({ storeDir: store, virtualStoreDir: relative(modules, links) }),
    );
    assert.equal(findForeignKitDependencyLinks(kit).length, 1);
    writeFileSync(state, JSON.stringify({ settings, projects }));
    assert.equal(findForeignKitDependencyLinks(kit).length, 1, 'no installed graph');
    function installGraph(owner: string, peer: string) {
      const importer = relative(owner, project).replaceAll('\\', '/');
      const version = `1.2.3(peer@${peer})`;
      const lock = {
        lockfileVersion: '9.0',
        importers: { [importer]: { dependencies: { '@scope/dep': { specifier: '1.2.3', version } } } },
        packages: {
          '@scope/dep@1.2.3': { resolution: { integrity: 'sha512-dGVzdA==' } },
          [`peer@${peer}`]: { resolution: { integrity: 'sha512-cGVlcg==' } },
        },
        snapshots: {
          [`@scope/dep@${version}`]: { dependencies: { peer } },
          [`peer@${peer}`]: {},
        },
      };
      writeFileSync(join(owner, 'node_modules/.pnpm/lock.yaml'), JSON.stringify(lock));
    }
    installGraph(kit, '1.0.0');
    assert.deepEqual(findForeignKitDependencyLinks(kit), []);
    assert.equal(findForeignKitDependencyLinks(kit, game).length, 2);
    copyFileSync(state, join(game, 'node_modules/.pnpm-workspace-state-v1.json'));
    copyFileSync(metadata, join(game, 'node_modules/.modules.yaml'));
    installGraph(game, '1.0.0');
    assert.equal(findForeignKitDependencyLinks(kit, game).length, 1, 'identical graphs share a target');
    installGraph(game, '2.0.0');
    for (const version of ['1.2.4', '1.2.3']) {
      const foreign = storeTarget(version, '2.0.0');
      mkdirSync(foreign, { recursive: true });
      unlinkSync(join(nodeModules, '@scope/dep'));
      symlinkSync(foreign, join(nodeModules, '@scope/dep'), 'junction');
      assert.equal(findForeignKitDependencyLinks(kit).length, 1, 'wrong version or peer graph');
      assert.equal(findForeignKitDependencyLinks(kit, game).length, version === '1.2.3' ? 1 : 2);
    }
    unlinkSync(join(nodeModules, '@scope/dep'));
    symlinkSync(global, join(nodeModules, '@scope/dep'), 'junction');
    writeFileSync(state, JSON.stringify({ settings, projects: {} }));
    assert.equal(findForeignKitDependencyLinks(kit).length, 1);
    writeFileSync(
      state,
      JSON.stringify({ settings: { enableGlobalVirtualStore: false }, projects }),
    );
    assert.equal(findForeignKitDependencyLinks(kit).length, 1);
    writeFileSync(state, JSON.stringify({ settings, projects }));
    writeFileSync(metadata, JSON.stringify({ storeDir: game, virtualStoreDir: links }));
    assert.equal(findForeignKitDependencyLinks(kit).length, 1);
    writeFileSync(metadata, 'invalid metadata');
    assert.equal(findForeignKitDependencyLinks(kit).length, 1);
    writeFileSync(metadata, JSON.stringify({ storeDir: store, virtualStoreDir: links }));
    const other = join(store, 'links-backup', 'node_modules', 'other');
    mkdirSync(other, { recursive: true });
    symlinkSync(other, join(nodeModules, 'other'), 'junction');
    assert.equal(findForeignKitDependencyLinks(kit).length, 1);
    rmSync(global, { recursive: true, force: true });
    assert.equal(findForeignKitDependencyLinks(kit).length, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('buildable packages use the install owner’s Node pin across caller runtimes', () => {
  const { root, kit, nodeModules } = fixture();
  try {
    const storeDir = join(root, 'store');
    const modules = join(kit, 'node_modules');
    const source = JSON.stringify({
      lockfileVersion: '9.0',
      importers: {
        'adapters/devvit': { dependencies: { native: { specifier: '1.0.0', version: '1.0.0' } } },
      },
      packages: { 'native@1.0.0': { resolution: { integrity: 'sha512-dGVzdA==' } } },
      snapshots: { 'native@1.0.0': {} },
    });
    writeFileSync(join(modules, '.pnpm/lock.yaml'), source);
    writeFileSync(
      join(modules, '.modules.yaml'),
      JSON.stringify({
        storeDir,
        virtualStoreDir: join(storeDir, 'links'),
        allowBuilds: { native: true },
      }),
    );
    writeFileSync(
      join(modules, '.pnpm-workspace-state-v1.json'),
      JSON.stringify({
        settings: { enableGlobalVirtualStore: true },
        projects: { [join(kit, 'adapters/devvit')]: {} },
      }),
    );
    const lock = convertToLockfileObject(parse(source));
    const graph = lockfileToDepGraph(lock);
    const [built] = iterateHashedGraphNodes(graph, iteratePkgMeta(lock, graph), {
      nodeVersion: '22.5.0',
      allowBuild: () => true,
    });
    assert.ok(built);
    const target = join(storeDir, 'links', built.hash, 'node_modules/native');
    mkdirSync(target, { recursive: true });
    symlinkSync(target, join(nodeModules, 'native'), 'junction');
    writeFileSync(join(kit, '.mise.toml'), '[tools]\nnode = "22.5.0"\n');
    assert.deepEqual(findForeignKitDependencyLinks(kit), []);
    writeFileSync(join(kit, '.mise.toml'), '[tools]\nnode = "24.23.0"\n');
    assert.equal(findForeignKitDependencyLinks(kit).length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('standalone games do not claim ownership of healthy Kit links', () => {
  const { root, kit, game } = fixture();
  try {
    const scriptDir = join(kit, 'tools/workspace');
    mkdirSync(scriptDir, { recursive: true });
    for (const name of ['kit-dependency-links.mjs', 'relink-kit-workspace.mjs']) {
      copyFileSync(new URL(name, import.meta.url), join(scriptDir, name));
    }
    writeFileSync(join(game, 'package.json'), '{"name":"standalone-game"}');
    writeFileSync(join(game, 'pnpm-workspace.yaml'), 'packages: [apps/*]\n');
    const result = spawnSync(
      process.execPath,
      [join(scriptDir, 'relink-kit-workspace.mjs'), '--warn-unless-owner', game],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('links into a game install are reported with the fix command', () => {
  const { root, kit, game, gameStore, nodeModules } = fixture();
  try {
    symlinkSync(gameStore, join(nodeModules, '@scope/dep'), 'junction');
    const foreign = findForeignKitDependencyLinks(kit);
    assert.equal(foreign.length, 1);
    const first = foreign[0];
    assert.ok(first);
    assert.equal(first.link, join('adapters/devvit/node_modules/@scope/dep'));
    assert.equal(foreign[0]?.installRoot, realpathSync.native(game));
    const message = describeForeignKitDependencyLinks(kit, foreign);
    assert.ok(message);
    assert.match(message, /pnpm workspace:relink/u);
    assert.ok(message.includes(realpathSync.native(game)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('links into a game nested inside the kit are reported', () => {
  const { root, kit, nodeModules } = fixture();
  try {
    const nested = join(kit, 'examples/my-game');
    const store = join(nested, 'node_modules/.pnpm/x@1/node_modules/x');
    mkdirSync(store, { recursive: true });
    symlinkSync(store, join(nodeModules, 'x'), 'junction');
    const foreign = findForeignKitDependencyLinks(kit);
    assert.equal(foreign.length, 1);
    assert.equal(foreign[0]?.installRoot, realpathSync.native(nested));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('broken links are reported', () => {
  const { root, kit, game, gameStore, nodeModules } = fixture();
  try {
    symlinkSync(gameStore, join(nodeModules, '@scope/dep'), 'junction');
    rmSync(game, { recursive: true, force: true });
    const foreign = findForeignKitDependencyLinks(kit);
    assert.equal(foreign.length, 1);
    assert.equal(foreign[0]?.broken, true);
    assert.match(describeForeignKitDependencyLinks(kit, foreign) ?? '', /workspace:relink/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('relink preserves independent apps and examples installs', () => {
  const { root, kit, nodeModules } = fixture();
  try {
    const scriptDir = join(kit, 'tools/workspace');
    mkdirSync(scriptDir, { recursive: true });
    for (const name of ['kit-dependency-links.mjs', 'relink-kit-workspace.mjs']) {
      copyFileSync(new URL(name, import.meta.url), join(scriptDir, name));
    }
    const markers = ['apps/independent', 'examples/independent'].map((game) => {
      const directory = join(kit, game, 'node_modules/local-data');
      mkdirSync(directory, { recursive: true });
      const marker = join(directory, 'keep.txt');
      writeFileSync(marker, 'independent install');
      return marker;
    });
    const bin = join(root, 'bin');
    mkdirSync(bin);
    const pnpm = join(bin, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm');
    writeFileSync(
      pnpm,
      process.platform === 'win32' ? '@echo off\r\nexit /b 1\r\n' : '#!/bin/sh\nexit 1\n',
    );
    chmodSync(pnpm, 0o755);
    const environment = { ...process.env };
    const pathKey = Object.keys(environment).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
    environment[pathKey] = bin;
    environment.NPM_CONFIG_WORKSPACE_DIR = process.cwd();
    environment.npm_config_workspace_dir = process.cwd();
    const runRelink = () =>
      spawnSync(process.execPath, [join(scriptDir, 'relink-kit-workspace.mjs')], {
        env: environment,
        encoding: 'utf8',
      });
    const failed = runRelink();
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /no dependency link folders were removed/u);
    assert.equal(existsSync(join(nodeModules, 'dep')), true);
    writeFileSync(
      pnpm,
      process.platform === 'win32' ? '@echo off\r\nexit /b 0\r\n' : '#!/bin/sh\nexit 0\n',
    );
    const result = runRelink();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(nodeModules), false);
    for (const marker of markers) {
      assert.equal(readFileSync(marker, 'utf8'), 'independent install');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('nested games use the nearest workspace install owner', () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mpgd-workspace-owner-')));
  try {
    const game = join(root, 'games/puzzle-one');
    mkdirSync(game, { recursive: true });
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - games/*\n');
    writeFileSync(join(game, 'package.json'), '{"name":"puzzle-one"}');
    const entry = { installRoot: realpathSync.native(root) };
    assert.equal(isKitDependencyLinkOwnedBy(entry, findKitBuildInstallRoot(game)), true);
    writeFileSync(join(game, 'pnpm-workspace.yaml'), 'packages: []\n');
    assert.equal(findKitBuildInstallRoot(game), realpathSync.native(game));
    assert.equal(isKitDependencyLinkOwnedBy(entry, findKitBuildInstallRoot(game)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('owner relink rebuilds shared links from the game workspace and preserves unrelated packages', () => {
  const { root, kit, game, gameStore, nodeModules } = fixture();
  try {
    const scriptDir = join(kit, 'tools/workspace');
    mkdirSync(scriptDir, { recursive: true });
    for (const name of ['kit-dependency-links.mjs', 'relink-kit-workspace.mjs']) {
      copyFileSync(new URL(name, import.meta.url), join(scriptDir, name));
    }
    const nested = join(game, 'games/puzzle');
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(game, 'pnpm-workspace.yaml'), 'packages: [games/*, ../mpgd-kit/adapters/*]\n');
    const unrelated = join(kit, 'packages/unlisted/node_modules/keep');
    mkdirSync(unrelated, { recursive: true });
    const bin = join(root, 'bin');
    mkdirSync(bin);
    const stub = join(bin, 'pnpm-stub.cjs');
    writeFileSync(stub, `
      const fs = require('node:fs');
      const assert = require('node:assert/strict');
      assert.equal(fs.realpathSync.native(process.cwd()), ${JSON.stringify(realpathSync.native(game))});
      assert.equal(process.env.NPM_CONFIG_WORKSPACE_DIR, undefined);
      assert.equal(process.env.npm_config_workspace_dir, undefined);
      if (process.argv[2] === 'list') {
        console.log(JSON.stringify([{ path: ${JSON.stringify(join(kit, 'adapters/devvit'))} }]));
      } else if (!process.argv.includes('--ignore-scripts')) {
        assert.equal(fs.existsSync(${JSON.stringify(nodeModules)}), false);
        fs.mkdirSync(${JSON.stringify(nodeModules)}, { recursive: true });
        fs.symlinkSync(${JSON.stringify(gameStore)}, ${JSON.stringify(join(nodeModules, 'dep'))}, 'junction');
      }
    `);
    const pnpm = join(bin, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm');
    writeFileSync(pnpm, process.platform === 'win32'
      ? `@echo off\r\n"${process.execPath}" "${stub}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${stub}" "$@"\n`);
    chmodSync(pnpm, 0o755);
    const environment = { ...process.env };
    const pathKey = Object.keys(environment).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
    environment[pathKey] = bin;
    environment.NPM_CONFIG_WORKSPACE_DIR = process.cwd();
    environment.npm_config_workspace_dir = process.cwd();
    const result = spawnSync(process.execPath, [join(scriptDir, 'relink-kit-workspace.mjs'), '--owner', nested], {
      env: environment, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(unrelated), true);
    assert.equal(realpathSync.native(join(nodeModules, 'dep')), realpathSync.native(gameStore));
    assert.ok(findKitDependencyLinks(kit).every((entry) => isKitDependencyLinkOwnedBy(entry, realpathSync.native(game))));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('selected workspace warnings include Kit stores but not shared source links', () => {
  const { root, kit, game, nodeModules } = fixture();
  try {
    const scriptDir = join(kit, 'tools/workspace');
    mkdirSync(scriptDir, { recursive: true });
    for (const name of ['kit-dependency-links.mjs', 'relink-kit-workspace.mjs']) {
      copyFileSync(new URL(name, import.meta.url), join(scriptDir, name));
    }
    const nested = join(game, 'games/puzzle-one');
    mkdirSync(nested, { recursive: true });
    writeFileSync(
      join(game, 'pnpm-workspace.yaml'),
      'packages: [games/*, ../mpgd-kit/adapters/*]\n',
    );
    writeFileSync(
      join(kit, 'adapters/devvit/package.json'),
      '{"name":"test-kit-adapter","version":"1.0.0"}',
    );
    writeFileSync(join(nested, 'package.json'), '{"name":"puzzle-one"}');
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [join(scriptDir, 'relink-kit-workspace.mjs'), ...args], {
        encoding: 'utf8',
        env: { ...process.env, NPM_CONFIG_WORKSPACE_DIR: process.cwd() },
      });
    assert.equal(findKitDependencyLinks(kit).length, 1);
    const mismatched = run('--warn-unless-owner', nested);
    assert.equal(mismatched.status, 0, mismatched.stderr);
    if (!/not owned by the selected build install/.test(mismatched.stderr)) {
      const environment = Object.fromEntries(
        Object.entries(process.env).filter(
          ([key]) => key.toLowerCase() !== 'npm_config_workspace_dir',
        ),
      );
      const listing = spawnSync('pnpm', ['list', '--recursive', '--depth', '-1', '--json'], {
        cwd: game,
        env: environment,
        encoding: 'utf8',
        shell: process.platform === 'win32',
      });
      assert.fail(JSON.stringify({ kit, game, listing: listing.stdout, error: listing.stderr }));
    }
    assert.ok(mismatched.stderr.includes(realpathSync.native(game)));
    assert.match(mismatched.stderr, /workspace:relink --owner/);
    const kitCheck = run('--check');
    assert.equal(kitCheck.status, 0, kitCheck.stderr);
    assert.equal(kitCheck.stderr, '');

    const shared = join(kit, 'packages/shared');
    mkdirSync(shared, { recursive: true });
    symlinkSync(shared, join(nodeModules, '@scope/shared'), 'junction');
    assert.equal(findKitDependencyLinks(kit).length, 1, 'shared source is not a dependency install');
    const owned = join(game, 'node_modules/.pnpm/dep@1/node_modules/dep');
    mkdirSync(owned, { recursive: true });
    unlinkSync(join(nodeModules, 'dep'));
    symlinkSync(owned, join(nodeModules, 'dep'), 'junction');
    const ownedCheck = run('--check', '--owner', nested);
    assert.equal(ownedCheck.status, 0, ownedCheck.stderr);
    const matched = run('--warn-unless-owner', nested);
    assert.equal(matched.status, 0, matched.stderr);
    assert.equal(matched.stderr, '', 'the enclosing workspace owns this game install');
    writeFileSync(join(nested, 'pnpm-workspace.yaml'), 'packages: []\n');
    assert.match(run('--warn-unless-owner', nested).stderr, /not owned by the kit install/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
