import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  createUnsupportedPlatformAnalyticsSink,
  platformAnalyticsLogTypes,
  readPlatformAnalyticsLog,
  type PlatformAnalyticsSink,
} from '@mpgd/platform/analytics';

import {
  createLocalCollectionPreferenceStore,
  type CollectionPreferenceStore,
} from './collection-preference.js';

// Google Analytics for Firebase through the native plugin
// `@capacitor-firebase/analytics` 8.x or 9.x, installed into the shell by
// `mpgd target init capacitor --providers analytics`. The game bundle never
// imports the npm package: the sink reaches the native plugin by its
// registered name, so a game whose shell lacks the plugin builds unchanged and
// gets an unsupported sink.

/** The name the native plugin registers with Capacitor. */
export const capacitorFirebaseAnalyticsPluginName = 'FirebaseAnalytics';
/** `PlatformAnalyticsStatus.provider` of the Capacitor sink. */
export const capacitorAnalyticsProvider = 'firebase-analytics';

/** What Firebase takes as an event parameter from this sink. */
export type CapacitorFirebaseAnalyticsParams = Readonly<Record<string, string | number>>;

export interface CapacitorFirebaseAnalyticsEvent {
  readonly name: string;
  readonly params: CapacitorFirebaseAnalyticsParams;
}

/**
 * The calls the sink makes on `@capacitor-firebase/analytics`
 * (`FirebaseAnalyticsPlugin`); the adapter's tests check that the plugin's own
 * declarations satisfy it. `setConsent` is left out: its options differ
 * between 8.x and 9.x.
 */
export interface CapacitorFirebaseAnalyticsPlugin {
  logEvent(options: CapacitorFirebaseAnalyticsEvent): Promise<void>;
  setEnabled(options: { readonly enabled: boolean }): Promise<void>;
  /** Deletes the analytics data on the device and resets the app instance id. */
  resetAnalyticsData(): Promise<void>;
}

/** Where the sink keeps the game's collection choice between launches. */
export type AnalyticsCollectionPreferenceStore = CollectionPreferenceStore;

const collectionPreferenceKey = 'mpgd.analytics.collectionEnabled';

/** The default store: the WebView's `localStorage`, ignored when it is unavailable. */
export function createLocalAnalyticsCollectionPreferenceStore(): AnalyticsCollectionPreferenceStore {
  return createLocalCollectionPreferenceStore(collectionPreferenceKey);
}

export interface CapacitorAnalyticsOptions {
  /** A sink to use instead of the Firebase one. */
  readonly sink?: PlatformAnalyticsSink;
  /**
   * Keeps the last `setCollectionEnabled` choice across launches for the
   * JavaScript side, which cannot read it back from the SDK. Defaults to the
   * WebView's `localStorage`; reads and writes never throw.
   */
  readonly collectionPreference?: AnalyticsCollectionPreferenceStore;
  /** Defaults to `Capacitor.isPluginAvailable`. */
  readonly isPluginAvailable?: (name: string) => boolean;
  /** Defaults to the plugin registered under `capacitorFirebaseAnalyticsPluginName`. */
  readonly plugin?: CapacitorFirebaseAnalyticsPlugin;
}

let registeredPlugin: CapacitorFirebaseAnalyticsPlugin | undefined;

/**
 * The plugin by its registered name. Registered once: Capacitor answers a
 * second registration with the same object, but warns about it.
 */
function firebaseAnalyticsPlugin(): CapacitorFirebaseAnalyticsPlugin {
  registeredPlugin ??= registerPlugin<CapacitorFirebaseAnalyticsPlugin>(
    capacitorFirebaseAnalyticsPluginName,
  );
  return registeredPlugin;
}

/**
 * The collection choice behind one plugin. Firebase keeps one collection
 * switch for the app, which every sink over the same plugin turns, so the
 * choice and the native calls that apply it belong to the plugin, not to a
 * sink ("Shared native plugin state" in the package README).
 */
interface AnalyticsCollection {
  /** The game's choice, by whichever sink made it last. */
  enabled: boolean;
  /**
   * The choice the SDK has not confirmed yet. It starts as the stored one:
   * an earlier native call may have failed, and a shell may leave Firebase's
   * own default on.
   */
  pending: boolean | undefined;
  /** One native call at a time, so a retry never repeats a call still on its way. */
  applying: Promise<void>;
}
const collections = new WeakMap<object, AnalyticsCollection>();

/** Firebase cuts off at 40 characters; a longer name is refused, not shortened. */
const firebaseNameMaxLength = 40;
/** Firebase reserves these prefixes for its own event and parameter names. */
const firebaseReservedPrefixes: readonly string[] = ['firebase_', 'google_', 'ga_'];
/** The parameters a `screen` log fills in itself. */
const screenParamKeys: readonly string[] = ['screen_name', 'screen_class'];

function isFirebaseReserved(name: string): boolean {
  return firebaseReservedPrefixes.some((prefix) => name.startsWith(prefix));
}

/**
 * The Firebase event of a platform log, or `undefined` when the log is invalid
 * (`readPlatformAnalyticsLog`) or Firebase would not take it as it is:
 *
 * - `screen` becomes `screen_view` with `screen_name` set to the log name. A
 *   `screen_name` or `screen_class` parameter of the game is refused.
 * - `event`, `click`, and `impression` keep the log name as the event name,
 *   which must then be at most 40 characters. `click` and `impression` add
 *   `log_type`.
 * - An event or parameter name starting with `firebase_`, `google_`, or `ga_`
 *   is refused.
 *
 * Booleans go as `'true'` and `'false'`: Firebase reports text and numbers.
 * Firebase also reserves some whole event names, such as `first_open` and
 * `session_start`, and drops them itself; prefix log names with the game.
 */
export function toFirebaseAnalyticsEvent(
  value: unknown,
): CapacitorFirebaseAnalyticsEvent | undefined {
  const log = readPlatformAnalyticsLog(value);
  if (log === undefined) {
    return undefined;
  }
  const screen = log.logType === 'screen';
  if (!screen && (log.logName.length > firebaseNameMaxLength || isFirebaseReserved(log.logName))) {
    return undefined;
  }
  const params: Record<string, string | number> = {};
  for (const [key, item] of Object.entries(log.params)) {
    if (isFirebaseReserved(key) || (screen && screenParamKeys.includes(key))) {
      return undefined;
    }
    params[key] = typeof item === 'boolean' ? String(item) : item;
  }
  if (screen) {
    params.screen_name = log.logName;
  } else if (log.logType !== 'event') {
    params.log_type = log.logType;
  }
  return { name: screen ? 'screen_view' : log.logName, params };
}

/**
 * A `PlatformAnalyticsSink` backed by Google Analytics for Firebase, or the
 * unsupported sink when the shell has no `@capacitor-firebase/analytics`.
 *
 * Collection is off until the game calls `setCollectionEnabled(true)`, now or
 * in an earlier launch. The sink applies that to the SDK at every start: with
 * no choice or a refusal it turns Firebase's collection off and deletes its
 * data on the device, so what Firebase collects on its own (first open,
 * sessions, screens) waits for the game too. A shell that must collect nothing
 * before this code runs also turns collection off in its manifest
 * (docs/PLATFORM_ANALYTICS.md#android-and-ios).
 *
 * When the SDK does not take a choice (Firebase not configured, a bridge
 * failure), the choice is tried again with each log and at the next start, and
 * logs are dropped meanwhile. The status says so: `collectionEnabled` is the
 * game's choice, and `collectionConfirmed` is whether the SDK has taken it.
 *
 * Firebase has one collection switch for the app, so every sink over the same
 * plugin shares one choice: a choice made through one holds for all, and a
 * sink created later, such as a second gateway's, takes the live choice
 * instead of the stored one.
 */
export function createCapacitorAnalyticsSink(
  options: CapacitorAnalyticsOptions = {},
): PlatformAnalyticsSink {
  if (options.sink !== undefined) {
    return options.sink;
  }
  const isPluginAvailable = options.isPluginAvailable
    ?? ((name: string) => Capacitor.isPluginAvailable(name));
  if (!isPluginAvailable(capacitorFirebaseAnalyticsPluginName)) {
    return createUnsupportedPlatformAnalyticsSink();
  }
  const plugin = options.plugin ?? firebaseAnalyticsPlugin();
  const preference = options.collectionPreference ??
    createLocalAnalyticsCollectionPreferenceStore();
  // A game-supplied store may throw; the choice then lives for the session
  // only, and the SDK still keeps the native one.
  const storedChoice = (): boolean | undefined => {
    try {
      return preference.read();
    } catch {
      return undefined;
    }
  };
  // The first sink over the plugin reads the stored choice and applies it to
  // the SDK; a later one, such as another gateway's, takes the live choice.
  const known = collections.get(plugin);
  const collection: AnalyticsCollection = known ?? {
    enabled: storedChoice() === true,
    pending: undefined,
    applying: Promise.resolve(),
  };
  const applyNativeChoice = (): Promise<void> => {
    collection.applying = collection.applying.then(async () => {
      const enabled = collection.pending;
      if (enabled === undefined || enabled !== collection.enabled) {
        return;
      }
      try {
        await plugin.setEnabled({ enabled });
        // Read again after the wait: the game may have turned it on meanwhile.
        if (!enabled && !collection.enabled) {
          await plugin.resetAnalyticsData();
        }
        if (collection.pending === enabled) {
          collection.pending = undefined;
        }
      } catch {
        // Retried with the next log and at the next start.
      }
    });
    return collection.applying;
  };
  if (known === undefined) {
    collection.pending = collection.enabled;
    collections.set(plugin, collection);
    void applyNativeChoice();
  }

  return {
    async getStatus() {
      return {
        provider: capacitorAnalyticsProvider,
        state: 'available',
        logTypes: platformAnalyticsLogTypes,
        collectionEnabled: collection.enabled,
        // Not waited for: a status never hangs on the native call. Until the
        // SDK answered, or after it refused, the choice is only the game's.
        collectionConfirmed: collection.pending === undefined,
      };
    },
    async log(entry) {
      const event = toFirebaseAnalyticsEvent(entry);
      if (event === undefined) {
        return false;
      }
      // Also while collection is off: a refusal the SDK did not take is tried again.
      if (collection.pending !== undefined) {
        await applyNativeChoice();
      }
      // The SDK drops events while its own collection is off.
      if (!collection.enabled || collection.pending !== undefined) {
        return false;
      }
      try {
        await plugin.logEvent(event);
        return true;
      } catch {
        // Analytics must never affect play.
        return false;
      }
    },
    async setCollectionEnabled(enabled) {
      // Set before any wait, so a log racing with the switch sees it, in
      // every sink over the plugin.
      collection.enabled = enabled;
      collection.pending = enabled;
      try {
        preference.write(enabled);
      } catch {
        // Kept for this session; the SDK still keeps the native choice.
      }
      await applyNativeChoice();
    },
  };
}
