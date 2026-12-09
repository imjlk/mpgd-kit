import { randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import path from 'node:path';

/**
 * Passed to pnpm commands on a native shell or its stage. From Capacitor 9,
 * `cap sync` rewrites each plugin's Package.swift inside node_modules. A
 * global virtual store, or files hard-linked from pnpm's content store, would
 * carry that edit to every project on the machine; a reinstall pnpm runs
 * before the script must not bring either back.
 */
export const nativeShellLocalStoreFlags: readonly string[] = [
  '--config.enable-global-virtual-store=false',
  '--config.package-import-method=clone-or-copy',
];

/** The environment for those commands: pnpm 12 lets it override the flags. */
export function nativeShellLocalStoreEnvironment(
  environment: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return {
    ...environment,
    pnpm_config_enable_global_virtual_store: 'false',
    PNPM_CONFIG_ENABLE_GLOBAL_VIRTUAL_STORE: 'false',
    pnpm_config_package_import_method: 'clone-or-copy',
    PNPM_CONFIG_PACKAGE_IMPORT_METHOD: 'clone-or-copy',
  };
}

export interface NativeShellStage {
  readonly shellApp: string;
  readonly webDir: string;
  dispose(): void;
}

/**
 * Copies the native project to a same-depth sibling. pnpm's relative
 * node_modules links still resolve, while cap sync and native build output
 * cannot mutate the game-owned source shell or another target's stage.
 */
export function createNativeShellStage(input: {
  readonly shellApp: string;
  readonly webDir: string;
}): NativeShellStage {
  const sourceShell = realpathSync(input.shellApp);
  const declaredShell = path.resolve(input.shellApp);
  const declaredWeb = path.resolve(input.webDir);
  if (!lstatSync(sourceShell).isDirectory()) {
    throw new Error('Native shell must be a directory.');
  }
  const webRelative = path.relative(declaredShell, declaredWeb);
  if (webRelative === '' || webRelative.startsWith('..')
    || path.isAbsolute(webRelative)) {
    throw new Error('Native web directory must be inside its game-owned shell.');
  }
  const sourceWeb = path.join(sourceShell, webRelative);
  let checkedPath = sourceShell;
  for (const segment of webRelative.split(path.sep)) {
    checkedPath = path.join(checkedPath, segment);
    try {
      if (lstatSync(checkedPath).isSymbolicLink()) {
        throw new Error('Native web directory must not traverse a symbolic link.');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }
  if (existsSync(sourceWeb) && !lstatSync(sourceWeb).isDirectory()) {
    throw new Error('Native web directory must be a directory when it exists.');
  }
  const stage = path.join(path.dirname(sourceShell), `.mpgd-native-stage-${randomUUID()}`);
  if (existsSync(stage)) {
    throw new Error('Native staging path already exists.');
  }
  try {
    cpSync(sourceShell, stage, {
      recursive: true,
      dereference: false,
      filter(source) {
        const relative = path.relative(sourceShell, source);
        const segments = relative.split(path.sep);
        if (segments.some((segment) =>
          ['.gradle', 'DerivedData', 'Pods', 'build'].includes(segment))) {
          return false;
        }
        const isLink = relative !== '' && lstatSync(source).isSymbolicLink();
        // From Capacitor 9, `cap sync` links the app's own @capacitor/ios under
        // ios/App/CapApp-SPM/symlinks. The stage's own sync recreates the link.
        if (isLink && isInCapacitorSpmSymlinkDirectory(segments)) {
          return false;
        }
        if (isLink && segments[0] !== 'node_modules') {
          throw new Error(`Native shell symlink is unsupported in mutable project inputs: ${relative}.`);
        }
        return true;
      },
    });
    privatizeCapacitorPluginPackages(stage);
    return {
      shellApp: stage,
      webDir: path.join(stage, webRelative),
      dispose() {
        rmSync(stage, { recursive: true, force: true });
      },
    };
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
}

const capacitorSpmSymlinkDirectory = ['ios', 'App', 'CapApp-SPM', 'symlinks'];

function isInCapacitorSpmSymlinkDirectory(segments: readonly string[]): boolean {
  return segments.length === capacitorSpmSymlinkDirectory.length + 1
    && capacitorSpmSymlinkDirectory.every((segment, index) => segments[index] === segment);
}

/**
 * Replaces each linked Capacitor plugin with a copy of its files. From
 * Capacitor 9, `cap sync` points every plugin's Package.swift at the app's own
 * Capacitor source package. Through a link, the stage's sync would rewrite the
 * source shell's plugin, or one in a store other projects share, to a path
 * that is gone once the stage is disposed.
 */
function privatizeCapacitorPluginPackages(stage: string): void {
  const nodeModules = path.join(stage, 'node_modules');
  if (!existsSync(nodeModules)) {
    return;
  }
  if (lstatSync(nodeModules).isSymbolicLink()) {
    mirrorLinkedNodeModules(nodeModules);
  }
  const entries = readdirSync(nodeModules).flatMap((name) =>
    name.startsWith('@') && lstatSync(path.join(nodeModules, name)).isDirectory()
      ? readdirSync(path.join(nodeModules, name)).map((scoped) => path.join(name, scoped))
      : [name],
  );
  for (const entry of entries) {
    const link = path.join(nodeModules, entry);
    if (!lstatSync(link).isSymbolicLink()) {
      continue;
    }
    let target: string;
    try {
      target = realpathSync(link);
    } catch {
      continue;
    }
    if (!isCapacitorSwiftPlugin(target)) {
      continue;
    }
    rmSync(link);
    cpSync(target, link, {
      recursive: true,
      dereference: true,
      filter: (source) => !path.relative(target, source).split(path.sep).includes('node_modules'),
    });
  }
}

/**
 * A shell whose node_modules is itself a link would share it with the stage.
 * The stage gets a directory of links to the same entries instead, so that
 * replacing a plugin there leaves the shared directory alone.
 */
function mirrorLinkedNodeModules(nodeModules: string): void {
  const shared = realpathSync(nodeModules);
  rmSync(nodeModules);
  mkdirSync(nodeModules);
  for (const name of readdirSync(shared)) {
    const source = path.join(shared, name);
    if (name.startsWith('@') && lstatSync(source).isDirectory()) {
      mkdirSync(path.join(nodeModules, name));
      for (const scoped of readdirSync(source)) {
        symlinkSync(path.join(source, scoped), path.join(nodeModules, name, scoped));
      }
    } else {
      symlinkSync(source, path.join(nodeModules, name));
    }
  }
}

function isCapacitorSwiftPlugin(directory: string): boolean {
  if (!existsSync(path.join(directory, 'Package.swift'))) {
    return false;
  }
  try {
    const manifest: unknown = JSON.parse(
      readFileSync(path.join(directory, 'package.json'), 'utf8'),
    );
    return typeof manifest === 'object' && manifest !== null
      && typeof (manifest as { readonly capacitor?: unknown }).capacitor === 'object';
  } catch {
    return false;
  }
}
