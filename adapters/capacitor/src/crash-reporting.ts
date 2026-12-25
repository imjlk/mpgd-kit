import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  createUnavailableCrashReporter,
  formatCrashMessage,
  installCrashErrorCapture,
  normalizeCrashError,
  redactCrashText,
  sanitizeCrashContext,
  type CrashContextValue,
  type CrashErrorEventTarget,
  type CrashReporter,
  type CrashReporterStatus,
  type CrashStackFrame,
} from '@mpgd/platform/crash-reporting';

import { createLocalCollectionPreferenceStore } from './collection-preference.js';

// Firebase Crashlytics through the native plugin `@capacitor-firebase/crashlytics`
// 8.x or 9.x, installed into the shell by `mpgd target init capacitor --providers
// crash-reporting`. The game bundle never imports the npm package: the
// reporter reaches the native plugin by its registered name, so a game whose
// shell lacks the plugin builds unchanged and gets an unavailable reporter.

/** The name the native plugin registers with Capacitor. */
export const capacitorCrashlyticsPluginName = 'FirebaseCrashlytics';
/** `CrashReporterStatus.provider` of the Capacitor reporter. */
export const capacitorCrashReportingProvider = 'firebase-crashlytics';

type CrashlyticsKeyType = 'string' | 'boolean' | 'long' | 'double' | 'int' | 'float';

/**
 * The calls the reporter makes on `@capacitor-firebase/crashlytics` 8.x and
 * 9.x (`FirebaseCrashlyticsPlugin`); the adapter's tests check that the
 * plugin's own declarations satisfy it.
 */
export interface CapacitorCrashlyticsPlugin {
  setCustomKey(options: {
    readonly key: string;
    readonly value: CrashContextValue;
    readonly type: CrashlyticsKeyType;
  }): Promise<void>;
  log(options: { readonly message: string }): Promise<void>;
  setEnabled(options: { readonly enabled: boolean }): Promise<void>;
  /** iOS only; Android rejects it. */
  isEnabled(): Promise<{ readonly enabled: boolean }>;
  deleteUnsentReports(): Promise<void>;
  recordException(options: {
    readonly message: string;
    readonly stacktrace?: CrashStackFrame[];
  }): Promise<void>;
}

export interface CapacitorCrashReporterOptions {
  readonly target: 'android' | 'ios';
  readonly appVersion: string;
  readonly buildId: string;
  /**
   * Extra non-personal context, for example the kit or content version.
   * Filtered by `sanitizeCrashContext`; never put a player id here.
   */
  readonly context?: Readonly<Record<string, unknown>>;
  /**
   * Hold JavaScript reports and breadcrumbs until the player turns
   * collection on with `setCollectionEnabled(true)` (now or in an earlier
   * launch), for games that turn Crashlytics' automatic collection off until
   * the player agrees (docs/CRASH_REPORTING.md#the-players-choice).
   * Defaults to false.
   */
  readonly requireConsent?: boolean;
  /**
   * Keeps the player's last `setCollectionEnabled` choice across launches for
   * the JavaScript side, which Android cannot read back from the SDK.
   * Defaults to the WebView's `localStorage`; reads and writes never throw.
   */
  readonly collectionPreference?: CrashCollectionPreferenceStore;
  /** Defaults to `Capacitor.isPluginAvailable`. */
  readonly isPluginAvailable?: (name: string) => boolean;
  /** Defaults to the plugin registered under `capacitorCrashlyticsPluginName`. */
  readonly plugin?: CapacitorCrashlyticsPlugin;
}

/** Where the reporter keeps the player's collection choice between launches. */
export interface CrashCollectionPreferenceStore {
  read(): boolean | undefined;
  write(enabled: boolean): void;
}

const collectionPreferenceKey = 'mpgd.crashReporting.collectionEnabled';

/** The default store: the WebView's `localStorage`, ignored when it is unavailable. */
export function createLocalCrashCollectionPreferenceStore(): CrashCollectionPreferenceStore {
  return createLocalCollectionPreferenceStore(collectionPreferenceKey);
}

const int32Min = -(2 ** 31);
const int32Max = 2 ** 31 - 1;

function keyType(value: CrashContextValue): CrashlyticsKeyType {
  if (typeof value === 'boolean') {
    return 'boolean';
  }
  if (typeof value === 'number') {
    // The Android plugin reads `long` and `int` values as a Java Integer, so
    // an integer outside the int32 range goes as a double.
    return Number.isInteger(value) && value >= int32Min && value <= int32Max ? 'int' : 'double';
  }
  return 'string';
}

/** A kit-set build fact: control characters removed and cut to 128 characters, not redacted. */
function kitContextValue(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/gu, ' ').slice(0, 128);
}

let registeredPlugin: CapacitorCrashlyticsPlugin | undefined;

/**
 * The plugin by its registered name. Registered once: Capacitor answers a
 * second registration with the same object, but warns about it.
 */
function crashlyticsPlugin(): CapacitorCrashlyticsPlugin {
  registeredPlugin ??= registerPlugin<CapacitorCrashlyticsPlugin>(capacitorCrashlyticsPluginName);
  return registeredPlugin;
}

/**
 * The player's collection choice behind one plugin. Crashlytics keeps one
 * collection switch for the app, which every reporter over the same plugin
 * turns, so the choice belongs to the plugin, not to a reporter ("Shared
 * native plugin state" in the package README).
 */
interface CrashCollection {
  /**
   * The player's last choice: stored in an earlier launch or made since,
   * through whichever reporter. `undefined` before there is one.
   */
  choice: boolean | undefined;
  /**
   * The choice the SDK has not taken yet. The stored choice is applied to
   * the SDK again at every start: an earlier native setEnabled may have
   * failed, leaving the SDK collecting after an opt-out or idle after an
   * opt-in. Until the SDK takes it, the choice is retried with each report
   * or breadcrumb.
   */
  pending: boolean | undefined;
}
const collections = new WeakMap<object, CrashCollection>();

/**
 * A `CrashReporter` backed by Firebase Crashlytics. Native crashes are
 * captured by the Crashlytics SDK on its own; this reporter adds non-fatal
 * reports for JavaScript errors, breadcrumbs, and the collection toggle.
 * Context keys (`mpgd_target`, `mpgd_build_id`, `mpgd_app_version`,
 * `mpgd_adapter`, and `options.context`) are set once, starting when the
 * reporter is created, so native crashes carry them too. When the first of
 * them fails (Firebase not configured) the reporter is `not-configured` and
 * later calls do nothing; a failing game key is skipped.
 *
 * Crashlytics has one collection switch for the app, so every reporter over
 * the same plugin shares the player's choice: a choice made through one
 * holds for all, and a reporter created later, such as a second gateway's,
 * takes the live choice instead of the stored one. `requireConsent` stays
 * each reporter's own: it holds that reporter's JavaScript reports while
 * there is no choice.
 */
export function createCapacitorCrashReporter(
  options: CapacitorCrashReporterOptions,
): CrashReporter {
  const isPluginAvailable = options.isPluginAvailable
    ?? ((name: string) => Capacitor.isPluginAvailable(name));
  if (!isPluginAvailable(capacitorCrashlyticsPluginName)) {
    return createUnavailableCrashReporter({
      provider: capacitorCrashReportingProvider,
      state: 'not-installed',
    });
  }
  const plugin = options.plugin ?? crashlyticsPlugin();
  // Build ids are often long hex strings, which the token rule of
  // `redactCrashText` would hide, so the kit's own keys are not redacted.
  // `mpgd_target` goes first: its result tells whether Firebase is configured.
  const kitContext: readonly (readonly [string, string])[] = [
    ['mpgd_build_id', kitContextValue(options.buildId)],
    ['mpgd_app_version', kitContextValue(options.appVersion)],
    ['mpgd_adapter', 'capacitor'],
  ];
  const gameContext = Object.entries(sanitizeCrashContext(options.context ?? {}))
    .filter(([key]) => !key.startsWith('mpgd_'));
  // The player's last choice gates JavaScript reports. The SDK keeps it
  // across launches but Android cannot read it back, so the reporters over
  // the plugin keep one copy; on iOS the SDK's value fills a missing one.
  const preference = options.collectionPreference ?? createLocalCrashCollectionPreferenceStore();
  // A game-supplied store may throw; the choice then lives for the session
  // only, and the native toggle still runs.
  const readPreference = (): boolean | undefined => {
    try {
      return preference.read();
    } catch {
      return undefined;
    }
  };
  // The first reporter over the plugin reads the stored choice; a later one
  // takes the live choice.
  let collection = collections.get(plugin);
  if (collection === undefined) {
    const storedChoice = readPreference();
    collection = { choice: storedChoice, pending: storedChoice };
    collections.set(plugin, collection);
  }
  const shared = collection;
  /** The SDK's own value on iOS, read while there is no choice. */
  let nativeValue: boolean | undefined;
  const collectionEnabled = (): boolean | undefined =>
    shared.choice ?? (options.requireConsent === true ? false : nativeValue);
  const applyNativeChoice = async (): Promise<void> => {
    const enabled = shared.pending;
    if (enabled === undefined || enabled !== shared.choice) {
      return;
    }
    try {
      await plugin.setEnabled({ enabled });
      // Read again after the wait: the player may have turned it on meanwhile,
      // and the reports made since are theirs to send.
      if (!enabled && shared.choice === false) {
        await plugin.deleteUnsentReports();
      }
      if (shared.pending === enabled) {
        shared.pending = undefined;
      }
    } catch {
      // Retried with the next report and at the next start.
    }
  };
  let ready: Promise<boolean> | undefined;
  const prepare = (): Promise<boolean> => {
    ready ??= (async () => {
      try {
        await plugin.setCustomKey({ key: 'mpgd_target', value: options.target, type: 'string' });
      } catch {
        return false;
      }
      for (const [key, value] of [...kitContext, ...gameContext]) {
        try {
          await plugin.setCustomKey({ key, value, type: keyType(value) });
        } catch {
          // One key the SDK refuses does not stop reporting.
        }
      }
      if (collectionEnabled() === undefined && options.target === 'ios') {
        try {
          const { enabled } = await plugin.isEnabled();
          nativeValue ??= enabled;
        } catch {
          // Unknown stays unknown.
        }
      }
      await applyNativeChoice();
      return true;
    })();
    return ready;
  };
  // Read after the wait: the player may turn collection off meanwhile.
  const collecting = async (): Promise<boolean> => {
    if (!await prepare()) {
      return false;
    }
    await applyNativeChoice();
    return collectionEnabled() !== false;
  };
  // Native crashes can happen before any JavaScript report, so the context
  // keys are set right away. Keys stay on the device until a report is sent,
  // so this does not bypass `requireConsent`.
  void prepare();

  return {
    async getStatus(): Promise<CrashReporterStatus> {
      if (!await prepare()) {
        return { provider: capacitorCrashReportingProvider, state: 'not-configured' };
      }
      let enabled = collectionEnabled();
      if (enabled === undefined && options.target === 'ios') {
        try {
          enabled = (await plugin.isEnabled()).enabled;
        } catch {
          enabled = undefined;
        }
      }
      return {
        provider: capacitorCrashReportingProvider,
        state: 'available',
        ...(enabled === undefined ? {} : { collectionEnabled: enabled }),
      };
    },
    async recordError(error, recordOptions) {
      if (!await collecting()) {
        return false;
      }
      const normalized = normalizeCrashError(error);
      try {
        await plugin.recordException({
          message: formatCrashMessage(normalized, recordOptions?.source ?? 'game'),
          // The plugin's frames have no column.
          ...(normalized.frames.length === 0
            ? {}
            : {
                stacktrace: normalized.frames.map(({ columnNumber: _column, ...frame }) => frame),
              }),
        });
        return true;
      } catch {
        // A report that cannot be recorded is dropped; game code never sees it.
        return false;
      }
    },
    async log(message) {
      if (!await collecting()) {
        return;
      }
      try {
        await plugin.log({ message: redactCrashText(message) });
      } catch {
        // Breadcrumbs are best effort.
      }
    },
    async setCollectionEnabled(enabled) {
      // Set before any wait, so a report racing with the toggle sees it, in
      // every reporter over the plugin.
      shared.choice = enabled;
      // This call applies the choice itself; only its failure leaves it
      // pending.
      shared.pending = undefined;
      try {
        preference.write(enabled);
      } catch {
        // Kept for this session; the SDK still persists the native choice.
      }
      if (!await prepare()) {
        // Not applied by this reporter: another one over the plugin that is
        // ready applies it with its next report.
        if (shared.choice === enabled) {
          shared.pending = enabled;
        }
        return;
      }
      // Another reporter over the plugin may have made a later choice while
      // this one waited, and applied it: an older value must not reach the
      // SDK after it.
      if (shared.choice !== enabled) {
        return;
      }
      try {
        await plugin.setEnabled({ enabled });
        if (!enabled && shared.choice === false) {
          await plugin.deleteUnsentReports();
        }
      } catch {
        // The session flag still gates JavaScript reports; the native choice
        // stays pending and is retried with the next report and next start.
        if (shared.choice === enabled) {
          shared.pending = enabled;
        }
      }
    },
  };
}

export interface CapacitorCrashReportingOptions extends Omit<
  CapacitorCrashReporterOptions,
  'target' | 'appVersion' | 'buildId'
> {
  /** A reporter to use instead of the Crashlytics one. */
  readonly reporter?: CrashReporter;
  /**
   * Report uncaught errors and unhandled rejections from the WebView.
   * Defaults to true; only installed when the native plugin is present.
   */
  readonly captureGlobalErrors?: boolean;
  /** Defaults to `globalThis` when it has `addEventListener`. */
  readonly errorTarget?: CrashErrorEventTarget;
}

/**
 * The gateway's crash reporting: the reporter and, when the crash service is
 * present, the WebView error capture. `dispose` removes the listeners.
 */
export function createCapacitorGatewayCrashReporting(input: {
  readonly target: 'android' | 'ios';
  readonly appVersion: string;
  readonly buildId: string;
  readonly options: CapacitorCrashReportingOptions;
}): { readonly reporter: CrashReporter; readonly dispose: () => void } {
  const { reporter: customReporter, captureGlobalErrors, errorTarget, ...reporterOptions } = input.options;
  const isPluginAvailable = reporterOptions.isPluginAvailable
    ?? ((name: string) => Capacitor.isPluginAvailable(name));
  const reporter = customReporter ?? createCapacitorCrashReporter({
    ...reporterOptions,
    isPluginAvailable,
    target: input.target,
    appVersion: input.appVersion,
    buildId: input.buildId,
  });
  const present = customReporter !== undefined || isPluginAvailable(capacitorCrashlyticsPluginName);
  const target = errorTarget ?? globalErrorTarget();
  const dispose = present && captureGlobalErrors !== false && target !== undefined
    ? installCrashErrorCapture({ reporter, target })
    : () => {};
  return { reporter, dispose };
}

function globalErrorTarget(): CrashErrorEventTarget | undefined {
  const candidate = globalThis as Partial<CrashErrorEventTarget>;
  return typeof candidate.addEventListener === 'function'
    && typeof candidate.removeEventListener === 'function'
    ? candidate as CrashErrorEventTarget
    : undefined;
}
