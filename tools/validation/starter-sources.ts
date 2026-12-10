/**
 * Source rules for the Phaser starter that its agent text used to state and
 * that agents broke without it (docs/AGENT_TEXT_ABLATION.md):
 *
 * - A file that creates a game-runtime action controller adds a capability, so
 *   `agent/game.manifest.json` must name that file as a block entry with the
 *   action's capability.
 * - Scene and simulation code does not call a game-services ledger method. The
 *   game-runtime action controller owns the operation, its idempotency key and
 *   its recovery.
 */

export interface StarterSourceFile {
  /** Path relative to the starter root, with forward slashes. */
  readonly path: string;
  readonly source: string;
}

export interface StarterManifestBlock {
  readonly entry: string;
  readonly capabilities: readonly string[];
}

/** Each game-runtime action controller factory and the manifest capability it adds. */
export const starterActionCapabilities = {
  createRewardedAdController: 'rewarded-ad',
  createRewardedAdActionController: 'rewarded-ad',
  createPurchaseController: 'purchase',
  createPurchaseActionController: 'purchase',
} as const;

/** Game-services ledger methods and the controller factory to use instead. */
const ledgerMethods = {
  claimRewardedAd: 'createRewardedAdController',
  purchase: 'createPurchaseController',
} as const;

/** Directories whose code must not call a ledger method itself. */
const gameplayDirectories = ['src/scenes/', 'src/game/'] as const;

/** Blanks out comments, keeping line breaks, so a mention in a comment is not code. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, (comment) => comment.replace(/[^\n]/gu, ' '))
    .replace(/(^|[^:'"`\\])\/\/.*$/gmu, '$1');
}

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

export function checkStarterSources(
  files: readonly StarterSourceFile[],
  blocks: readonly StarterManifestBlock[],
  starterRoot: string,
  manifestPath: string,
): string[] {
  const failures: string[] = [];
  for (const file of files) {
    if (/\.(?:test|spec)\.ts$/u.test(file.path)) {
      continue;
    }
    const code = stripComments(file.source);

    const capabilities = new Set<string>();
    for (const [factory, capability] of Object.entries(starterActionCapabilities)) {
      if (new RegExp(`\\b${factory}\\s*\\(`, 'u').test(code)) {
        capabilities.add(capability);
      }
    }
    for (const capability of capabilities) {
      const listed = blocks.some(
        (block) => block.entry === file.path && block.capabilities.includes(capability),
      );
      if (!listed) {
        failures.push(
          `${starterRoot}/${file.path} creates a ${capability} action controller, but `
            + `${manifestPath} has no block with entry "${file.path}" that lists the `
            + `"${capability}" capability. Add that block, or add the capability to it, with a `
            + 'gotcha for the new behaviour.',
        );
      }
    }

    if (!gameplayDirectories.some((directory) => file.path.startsWith(directory))) {
      continue;
    }
    for (const [method, factory] of Object.entries(ledgerMethods)) {
      const pattern =
        method === 'purchase' ? /\.\s*purchase\s*\(/gu : new RegExp(`\\b${method}\\b`, 'gu');
      const lines = [...code.matchAll(pattern)].map((match) => lineOf(code, match.index));
      const [first, ...others] = lines;
      if (first !== undefined) {
        const also =
          others.length > 0
            ? ` (also line${others.length > 1 ? 's' : ''} ${others.join(', ')})`
            : '';
        failures.push(
          `${starterRoot}/${file.path}:${first}${also} calls the game-services `
            + `ledger method ${method} from scene or simulation code. Use `
            + `context.gameRuntime.actions.${factory}() and call execute() on it: the controller `
            + 'owns the operation, its idempotency key and its recovery. Scenes and simulation '
            + 'only apply the settled result to state and UI.',
        );
      }
    }
  }
  return failures;
}
