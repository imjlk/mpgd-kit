// The text units under test and how the design reaches each one.

import type { TextUnit } from './verdict.js';

const codexReason =
  'Claude Code does not load .codex/agents; a Claude subject can only read them as files. A Codex runner is needed for a verdict.';
const templateReason =
  'Shipped generated-game text; both tasks run in the kit repository, where no session loads it.';

/** Units over the base tree's file list (repository-relative paths). */
export function defineUnits(files: readonly string[]): TextUnit[] {
  const units: TextUnit[] = [
    {
      id: 'root:general',
      paths: ['AGENTS.md'],
      group: 'G1',
      reach: ['rewarded-ad', 'analytics-http-sink'],
      alwaysLoaded: true,
    },
    {
      id: 'root:rules',
      paths: ['AGENTS.md'],
      group: 'G2',
      reach: ['rewarded-ad', 'analytics-http-sink'],
      alwaysLoaded: true,
    },
  ];
  for (const path of files.filter((file) => /^\.codex\/agents\/[^/]+\.toml$/.test(file)).sort()) {
    units.push({
      id: `codex:${path.slice('.codex/agents/'.length, -'.toml'.length)}`,
      paths: [path],
      group: 'G2',
      reach: [],
      untestedReason: codexReason,
    });
  }
  const skillReach: Record<string, TextUnit['reach']> = {
    'evolve-phaser-starter': ['rewarded-ad'],
  };
  const skills = new Set(
    files
      .filter((file) => file.startsWith('.agents/skills/'))
      .map((file) => file.split('/')[2] ?? '')
      .filter((name) => name !== ''),
  );
  for (const name of [...skills].sort()) {
    const reach = skillReach[name] ?? [];
    units.push({
      id: `skill:${name}`,
      paths: [`.agents/skills/${name}/`],
      group: 'G2',
      reach,
      ...(reach.length === 0 ? { untestedReason: "Neither task is in this skill's domain." } : {}),
    });
  }
  const examples = new Set(
    files
      .filter((file) => /^examples\/[^/]+\/(?:AGENTS\.md|\.agents\/)/.test(file))
      .map((file) => file.split('/')[1] ?? ''),
  );
  for (const name of [...examples].sort()) {
    const reach: TextUnit['reach'] = name === 'phaser-starter' ? ['rewarded-ad'] : [];
    units.push({
      id: `example:${name}`,
      paths: [`examples/${name}/AGENTS.md`, `examples/${name}/.agents/`],
      group: 'G2',
      reach,
      ...(reach.length === 0 ? { untestedReason: 'Neither task works in this example.' } : {}),
    });
  }
  for (const template of ['phaser-game', 'lite-overlay']) {
    const root = `packages/cli/templates/${template}`;
    if (files.some(
      (file) => file.startsWith(`${root}/AGENTS.md`) || file.startsWith(`${root}/.agents/`),
    )) {
      units.push({
        id: `template:${template}`,
        paths: [`${root}/AGENTS.md`, `${root}/.agents/`],
        group: 'none',
        reach: [],
        untestedReason: templateReason,
      });
    }
  }
  return units;
}

/** Files that belong to a unit, for the size inventory. */
export function unitFiles(unit: TextUnit, files: readonly string[]): string[] {
  return files.filter((file) =>
    unit.paths.some((path) => (path.endsWith('/') ? file.startsWith(path) : file === path)),
  );
}
