import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeCommandLaunch } from '../../packages/cli/src/command-launcher.js';

interface PreparedResult {
  readonly group: string;
  readonly script: string;
  readonly seconds: number;
  readonly exitCode: number;
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// Keep the local prepared command and the isolated CI jobs on one manifest.
// Order is significant within a group; the groups have separate checkouts.
export const preparedGroups = Object.freeze({
  contracts: [
    'test:tooling',
    'test:published-starter',
    'test:ttsx-assertions',
    'test:cli-output',
    'test:icons',
    'test:package-build',
    'test:target-artifacts',
    'smoke:target-config:dist',
    'smoke:game-services:dist',
    'smoke:tutorial:dist',
    'build:tutorial',
    'test:workspaces',
    'smoke:target-config',
    'smoke:target-config-extensions',
    'smoke:effective-config',
    'smoke:game-config',
    'smoke:phaser-assets-archive-decode',
    'smoke:release-manifest-merge',
    'smoke:adapter-effective-config',
    'smoke:platform-capability-conformance',
    'smoke:storage-adapter-conformance',
  ],
  cli: [
    'smoke:platform-version-allocation',
    'smoke:microsoft-store-pwa-release',
    'smoke:cli-hosted-pwa-deployment',
    'smoke:cli-kit-upgrade',
    'smoke:cli-legal-site',
    'smoke:cli-tooling-migration',
    'smoke:cli-asset-pack-build',
    'smoke:cli-asset-pack-verify',
    'smoke:cli-asset-pack-target',
    'smoke:cli-asset-pack-publish',
    'smoke:cli-configured-web-targets',
    'smoke:cli-game-release-inputs',
    'smoke:cli-game-acceptance',
    'test:template-tools',
    'test:devvit-sdk',
    'smoke:cli-gameplay-e2e',
    'smoke:cli-browser-gameplay-e2e',
    'smoke:cli-offline-playtest',
    'smoke:cli-microsoft-store-pwa-e2e',
    'smoke:cli-microsoft-store-submission',
    'smoke:cli-microsoft-store-package-generation',
    'smoke:cli-microsoft-store-package-acceptance',
    'smoke:cli-microsoft-store-starter-onboarding',
    'smoke:cli-capacitor-shell-starter',
    'smoke:cli-crash-reporting-starter',
    'smoke:cli-analytics-starter',
    'smoke:cli-play-integrity-starter',
    'smoke:cli-haptics-starter',
    'smoke:cli-notifications-starter',
    'smoke:cli-notifications-game',
    'smoke:cli-deploy-planning',
    'smoke:cli-native-deploy-workflow',
    'smoke:cli-deploy-process',
    'smoke:cli-release-workspace',
    'smoke:cli-release-state',
    'smoke:cli-native-deploy',
    'smoke:cli-play-internal-submission',
    'smoke:cli-store-products',
    'smoke:cli-testflight-submission',
    // The real CLI tarball + registry install + cap add smoke remains a local
    // release acceptance command; it deliberately does not run on every PR.
  ],
  services: [
    'smoke:production-target-readiness',
    'smoke:native-release-identity',
    'smoke:verse8-agent8-acceptance',
    'smoke:admob-ssv-conformance',
    'smoke:google-play-purchase',
    'smoke:app-store-purchase',
    'smoke:game-services:prepared',
    'smoke:game-services:worker:prepared',
    'smoke:game-identity:worker:prepared',
  ],
});

export function resolvePreparedScript(script: string, checked: boolean): string {
  if (script === 'test:workspaces') {
    // The worker gets its own build/test below, not a second workspace test.
    return 'test:workspaces:prepared';
  }
  if (checked && /^smoke:[a-z0-9-]+:worker:prepared$/u.test(script)) {
    // CI's prepare job already ran each worker's check through pnpm check.
    return script.replace(/:prepared$/u, ':checked');
  }
  return script;
}

// These scripts validate ttsx itself or dynamically import authored .ts
// configs with extensionless imports that Node's compiled runner cannot load.
const scriptsRequiringTtsx = new Set(['test:ttsx-assertions', 'smoke:game-config']);

export function requiresTtsx(script: string): boolean {
  return scriptsRequiringTtsx.has(script);
}

function run(): void {
  const requestedGroup = process.argv[2] ?? 'all';
  const checked = process.argv.slice(3).includes('--checked');
  if (requestedGroup === '--list') {
    process.stdout.write(`${JSON.stringify(preparedGroups, null, 2)}\n`);
    return;
  }
  const groups = Object.entries(preparedGroups).filter(
    ([group]) => requestedGroup === 'all' || group === requestedGroup,
  );
  if (groups.length === 0) {
    throw new Error(`Unknown prepared test group: ${requestedGroup}`);
  }

  const results: PreparedResult[] = [];
  for (const [group, scripts] of groups) {
    for (const script of scripts) {
      const invokedScript = resolvePreparedScript(script, checked);
      const start = process.hrtime.bigint();
      process.stdout.write(
        `\n${process.env.GITHUB_ACTIONS ? '::group::' : ''}${group}: ${invokedScript}\n`,
      );
      const launch = resolveNativeCommandLaunch({
        command: 'pnpm',
        args: ['run', invokedScript],
        environment: process.env,
      });
      const child = spawnSync(launch.command, [...launch.args], {
        cwd: repoRoot,
        // Preserve ttsx semantics where a smoke needs its runtime hooks.
        env: requiresTtsx(script)
          ? { ...process.env, MPGD_FORCE_TTSX: '1' }
          : process.env,
        stdio: 'inherit',
      });
      if (process.env.GITHUB_ACTIONS) {
        process.stdout.write('::endgroup::\n');
      }
      const seconds = Number(process.hrtime.bigint() - start) / 1e9;
      const exitCode = child.status ?? 1;
      results.push({ group, script: invokedScript, seconds, exitCode });
      process.stdout.write(
        `Prepared test ${invokedScript}: ${seconds.toFixed(1)}s, exit ${exitCode}\n`,
      );
      if (child.error) {
        process.stderr.write(`${child.error.message}\n`);
      }
      if (exitCode !== 0) {
        writeSummary(results);
        process.exitCode = exitCode;
        return;
      }
    }
  }
  writeSummary(results);
}

function writeSummary(results: readonly PreparedResult[]): void {
  if (!process.env.GITHUB_STEP_SUMMARY) {
    return;
  }
  const rows = results.map(({ group, script, seconds, exitCode }) =>
    `| ${group} | \`${script}\` | ${seconds.toFixed(1)} | ${exitCode} |`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
    '### Prepared test timings',
    '',
    '| Group | Command | Seconds | Exit |',
    '| --- | --- | ---: | ---: |',
    ...rows,
    '',
  ].join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run();
}
