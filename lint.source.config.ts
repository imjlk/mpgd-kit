import type {
  ITtscLintBoundariesDependenciesRuleOptions,
  ITtscLintBoundariesElement,
  ITtscLintConfig,
} from '@ttsc/lint';

// Architecture boundaries, enforced by `boundaries/dependencies`.
//
// Element patterns match any path suffix and have no brace expansion, so each
// directory is its own entry. The element with the longest literal prefix wins:
// `packages/game-core/**` beats `packages/**`, and `apps/target-*/**` beats both
// `apps/**` and, for a target wrapper inside a shipped template, `packages/**`.

/** Packages that stay independent of Phaser, DOM, network calls and platform SDKs. */
export const purePackages = [
  'game-core',
  'game-economy',
  'game-save',
  'game-anti-cheat',
  'catalog',
  'analytics',
] as const;

/** The only places that may import a platform SDK. */
export const platformSdkHosts = [
  'adapters/**',
  'native-plugins/**',
  'apps/target-*/**',
  'apps/mobile-capacitor/**',
] as const;

/** Platform and ad SDK specifiers; a scope pattern covers every package in it. */
export const platformSdks = [
  '@capacitor/*',
  '@capacitor-community/*',
  '@capacitor-firebase/*',
  '@capawesome/*',
  '@apps-in-toss/*',
  '@ait-kit/sdk',
  '@devvit/*',
  'devvit',
  '@verse8/*',
] as const;

const boundaryElements: ITtscLintBoundariesElement[] = [
  ...purePackages.map((name) => ({ type: 'pure', pattern: `packages/${name}/**` })),
  { type: 'platform', pattern: 'packages/platform/**' },
  ...platformSdkHosts.map((pattern) => ({ type: 'platform-sdk-host', pattern })),
  ...['packages/**', 'examples/**', 'tools/**', 'apps/**', 'docs/**'].map((pattern) => ({
    type: 'workspace',
    pattern,
  })),
];

const pureMessage =
  'Pure package import of "{{dependency.source}}": packages/{'
  + purePackages.join(',')
  + '} may import only each other, @mpgd/platform, typia and vitest. '
  + 'Keep Phaser, DOM, network and platform SDK code in a runtime package or an adapter.';

export const boundaryDependencies = {
  default: 'allow',
  checkAllOrigins: true,
  elements: boundaryElements,
  policies: [
    {
      from: { type: 'pure' },
      disallow: { to: { origin: ['external', 'core'] } },
      message: pureMessage,
    },
    {
      // A workspace package resolves to its source (local) or, when linked
      // through node_modules, to its package name (external); allow both.
      from: { type: 'pure' },
      allow: {
        to: {
          origin: 'external',
          source: [
            'typia',
            'vitest',
            '@mpgd/platform',
            ...purePackages.map((name) => `@mpgd/${name}`),
          ],
        },
      },
    },
    {
      from: { type: 'pure' },
      disallow: { to: { origin: 'local', type: ['workspace', 'platform-sdk-host'] } },
      message: pureMessage,
    },
    {
      from: { type: ['pure', 'platform', 'workspace'] },
      disallow: { to: { origin: 'external', source: [...platformSdks] } },
      message:
        'Platform SDK import of "{{dependency.source}}" outside adapters/*, native-plugins/*, '
        + 'apps/target-* and apps/mobile-capacitor. Game and scene code reaches a platform '
        + 'through PlatformGateway from @mpgd/platform; put the SDK call in an adapter.',
    },
  ],
} satisfies ITtscLintBoundariesDependenciesRuleOptions;

/** Calls `@ttsc/strip` removes from emitted code; strip.config.js lists the same ones. */
export const strippedCalls = ['console.log', 'console.debug', 'console.trace'] as const;

// A stripped call disappears with its arguments, so an effect inside one runs in
// development and not in production. A plain nested call is not reported: the
// selector cannot tell `String(count)` from a call that changes state.
const strippedCallSideEffects = strippedCalls.map((call) => {
  const [object, method] = call.split('.');
  return {
    selector:
      `CallExpression[callee.object.name='${object}'][callee.property.name='${method}'] `
      + ':matches(AwaitExpression, AssignmentExpression, UpdateExpression, YieldExpression, '
      + "UnaryExpression[operator='delete'])",
    message:
      `Side effect inside ${call}(): @ttsc/strip removes this call and its arguments from `
      + 'emitted code, so the effect would not run in production. Move it out of the call.',
  };
});

// A pure package that cannot name a host global (tsconfig.pure-packages.json
// declares none of them) can still reach one through `globalThis`, typed with
// a cast, and the compiler accepts it. Tests are not shipped and may stub
// globals, so they are left out.
export const purePackageSourceFiles = purePackages.map((name) => `**/packages/${name}/src/**`);
export const purePackageTestFiles = ['**/*.test.ts', '**/*.spec.ts'];

const pureGlobalAccess = {
  selector: "Identifier[name='globalThis']",
  message:
    'globalThis in a pure package: packages/{'
    + purePackages.join(',')
    + '} must not reach fetch, timers or other host APIs, not even through a cast. '
    + 'Take the capability as an injected parameter or option, with no global fallback, '
    + 'and let a runtime package or an adapter pass the host implementation in.',
};

/**
 * The pure-package entry, loaded through lint.pure-packages.config.ts after the
 * entry below. Its `no-restricted-syntax` options replace the inherited ones for
 * the files it selects, so it repeats the stripped-call selectors.
 */
export const purePackageLint = {
  extends: './lint.source.config.ts',
  files: purePackageSourceFiles,
  ignores: purePackageTestFiles,
  rules: {
    'no-restricted-syntax': ['error', ...strippedCallSideEffects, pureGlobalAccess],
  },
} satisfies ITtscLintConfig;

// Per-file lint and format settings for kit sources.
//
// `files` scopes this entry to files under the kit checkout. ttsc compares a
// file's real path against the config directory before matching `files` or
// `ignores`, and a file outside it never matches either list. A plain
// `ignores: ['**/node_modules/**']` therefore cannot exclude a dependency that
// resolves outside the kit, which happens in `--workspace` games: pnpm links
// kit packages' dependencies from `../<game>/node_modules`, and packages that
// ship raw `.ts` sources (for example @webview-bridge/types) were linted and
// failed `build:devvit` / `build:ait`. With `files` set, such files are out of
// scope, so neither rules nor formatting apply to them.
export const lintedSourceFiles = ['**/*'];
export const ignoredSourceFiles = ['**/node_modules/**', 'packages/i18n/src/paraglide/**'];

export default {
  files: lintedSourceFiles,
  ignores: ignoredSourceFiles,
  format: {
    severity: 'error',
    printWidth: 100,
    singleQuote: true,
    trailingComma: 'all',
    semi: true,
    sortImports: {
      order: ['<BUILTIN_MODULES>', '', '<THIRD_PARTY_MODULES>', '', '^@mpgd/', '', '^[./]'],
    },
    jsDoc: false,
  },
  rules: {
    'no-var': 'error',
    'prefer-const': 'error',
    eqeqeq: 'error',
    curly: 'error',
    'no-debugger': 'error',
    'no-duplicate-imports': 'error',
    'typescript/no-explicit-any': 'warning',
    'typescript/no-floating-promises': 'error',
    'typescript/no-non-null-assertion': 'warning',
    'boundaries/dependencies': ['error', boundaryDependencies],
    'no-restricted-syntax': ['error', ...strippedCallSideEffects],
  },
} satisfies ITtscLintConfig;
