/**
 * The player's choice over host analytics (`@mpgd/platform/usage-statistics`).
 *
 * A host whose analytics waits for the game, such as Google Analytics for
 * Firebase on Android and iOS, gives its `PlatformAnalyticsSink` a
 * `setCollectionEnabled` method and collects nothing until the game calls it
 * with `true`. Every game that asks the player, or lets them turn statistics
 * off, needs the same parts around that call: keep the player's answer on the
 * device, apply it to the sinks at every start and on every change, keep
 * builds other than the production build out of the production analytics, and
 * show whether the host SDK took the choice. `createUsageStatistics` is those
 * parts and nothing more.
 *
 * What stays with the game: whether, when and how to ask, the wording, which
 * devices may collect at all (the game's audience, the player's region) and
 * what applies before the player chose. The game passes the last two in as
 * `eligible` and `defaultChoice`.
 *
 * The game's first-party analytics (`@mpgd/analytics`, game-services) is not
 * switched by any of this. Everything here is SDK-free and DOM-free.
 */

import {
  readPlatformAnalyticsStatus,
  type PlatformAnalyticsLog,
  type PlatformAnalyticsSink,
  type PlatformAnalyticsStatus,
} from './analytics.js';

/**
 * `granted`: host analytics that waits for the game may collect. `denied`: it
 * collects nothing, and the sink deletes what it kept on the device.
 */
export type UsageStatisticsChoice = 'granted' | 'denied';

export const usageStatisticsChoices: readonly UsageStatisticsChoice[] = Object.freeze([
  'granted',
  'denied',
]);

export function isUsageStatisticsChoice(value: unknown): value is UsageStatisticsChoice {
  return value === 'granted' || value === 'denied';
}

/**
 * Where the player's choice is kept between launches. `read` returns
 * `undefined` when no choice is stored, and throws when it cannot tell (no
 * storage, a storage error, a value it does not recognise). `write` throws when
 * it could not keep the choice. `createUsageStatistics` calls both inside
 * `try`, so a store never breaks the game.
 */
export interface UsageStatisticsChoiceStore {
  read(): UsageStatisticsChoice | undefined;
  write(choice: UsageStatisticsChoice): void;
}

/** The part of Web Storage (`localStorage`) a choice store needs. */
export interface UsageStatisticsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface UsageStatisticsChoiceStoreOptions {
  /**
   * The storage key. Use one per game, such as `mygame.usageStatistics`:
   * games served from one web origin share its storage.
   */
  readonly key: string;
  /**
   * Defaults to the global `localStorage`, looked up at each call, so a
   * runtime where reading `localStorage` throws (a sandboxed frame) gets a
   * store that cannot read rather than an error.
   */
  readonly storage?: UsageStatisticsStorage | undefined;
}

/**
 * A choice store under `key` in Web Storage. It keeps `granted` or `denied`
 * as the text it stores. Any other stored text counts as unreadable rather
 * than as no choice: it may have been a refusal.
 */
export function createUsageStatisticsChoiceStore(options: UsageStatisticsChoiceStoreOptions): UsageStatisticsChoiceStore {
  const { key } = options;
  if (typeof key !== 'string' || key.trim().length === 0) {
    throw new TypeError('A usage statistics choice store needs a non-empty key.');
  }
  const storage = (): UsageStatisticsStorage => {
    const found = options.storage ?? (globalThis as { readonly localStorage?: UsageStatisticsStorage }).localStorage;
    if (found === undefined || found === null) {
      throw new Error('No storage for the usage statistics choice.');
    }
    return found;
  };
  return {
    read() {
      const value = storage().getItem(key);
      if (value === null) {
        return undefined;
      }
      if (!isUsageStatisticsChoice(value)) {
        throw new Error('The stored usage statistics choice is not recognised.');
      }
      return value;
    },
    write(choice) {
      storage().setItem(key, choice);
    },
  };
}

/**
 * How long one `setCollectionEnabled` call may take before the helper stops
 * waiting for it, so that a sink that never answers cannot hold up the next
 * choice. The call itself is not cancelled.
 */
export const usageStatisticsSwitchTimeoutMs = 10_000;

/** The build mode that may collect: `import.meta.env.MODE` of a production build. */
export const usageStatisticsProductionMode = 'production';

/**
 * Whether a build mode (`import.meta.env.MODE`) is the production build:
 * exactly `production`, as game-services decides its authority mode. A
 * staging build, a development server and a mode named like production
 * (`prod`, `release`) are not.
 */
export function isUsageStatisticsProductionMode(mode: unknown): boolean {
  return mode === usageStatisticsProductionMode;
}

/**
 * Whether this build and device may collect.
 *
 * - `open`: they may; the choice decides.
 * - `non-production`: the build mode is not `production`. A staging or local
 *   build would put test play into the production analytics property.
 * - `ineligible`: the game's own rules keep this device out (`eligible: false`).
 */
export type UsageStatisticsGate = 'open' | 'non-production' | 'ineligible';

export interface UsageStatisticsOptions {
  /**
   * The sinks the choice applies to, usually `[gateway.analytics]`. An
   * `undefined` entry is skipped, so an optional sink can be passed as it is.
   * A sink without `setCollectionEnabled` decides collection itself (Apps in
   * Toss) or has no analytics: it is never switched, and receives logs from
   * `log` only while the gate is open.
   */
  readonly sinks: readonly (PlatformAnalyticsSink | undefined)[];
  /** Where the player's choice is kept: `createUsageStatisticsChoiceStore({ key })`. */
  readonly store: UsageStatisticsChoiceStore;
  /** The build mode, `import.meta.env.MODE`. Only `production` may collect. */
  readonly mode: string;
  /**
   * `false` when the game's own rules keep this device out, for example by
   * its audience or the player's region. Defaults to `true`.
   */
  readonly eligible?: boolean;
  /**
   * What applies until the player chose. Defaults to `denied`: nothing is
   * collected before `setChoice('granted')`. `granted` collects from the
   * first launch until the player turns it off; use it only where the game's
   * rules need no consent first. While the store cannot be read, `denied`
   * applies for the launch whatever this says: the lost choice may have been
   * a refusal.
   */
  readonly defaultChoice?: UsageStatisticsChoice;
}

export interface UsageStatisticsStatus {
  readonly gate: UsageStatisticsGate;
  /** The player's choice; `undefined` until they chose, or while the store cannot be read. */
  readonly choice: UsageStatisticsChoice | undefined;
  /**
   * What was asked of the switchable sinks: collection on (`true`) or off.
   * `true` only behind an open gate, with `granted` chosen or as the default.
   */
  readonly requested: boolean;
  /**
   * Whether the host SDKs took `requested`: every switchable sink reports
   * `collectionEnabled` equal to it and has not reported
   * `collectionConfirmed: false`. `false` while the choice is on its way,
   * after an SDK did not take it (the sink tries again with the next log and
   * at the next start), and when no sink can be switched.
   */
  readonly confirmed: boolean;
  /** Whether any sink waits for the game's choice; see `UsageStatistics.switchable`. */
  readonly switchable: boolean;
  /**
   * Each sink's own status, in the order of `sinks` without the skipped
   * entries; `undefined` where a sink's status could not be read.
   */
  readonly sinks: readonly (PlatformAnalyticsStatus | undefined)[];
}

/**
 * The game's handle on host analytics. Every method resolves and never throws
 * into game code; `choice` and `requested` answer at once, for a settings
 * screen.
 */
export interface UsageStatistics {
  readonly gate: UsageStatisticsGate;
  /**
   * Whether any sink waits for the game's choice (`setCollectionEnabled`).
   * `false` where the host decides collection itself or has no analytics:
   * there is nothing to ask or switch.
   */
  readonly switchable: boolean;
  /** The player's choice; `undefined` until they chose, or while the store cannot be read. */
  choice(): UsageStatisticsChoice | undefined;
  /** Whether collection is requested from the switchable sinks now. */
  requested(): boolean;
  /**
   * Keep the player's choice and apply it to every switchable sink. Resolves
   * once each sink has settled, or has not answered within
   * `usageStatisticsSwitchTimeoutMs`; read `getStatus().confirmed` to learn
   * whether the SDKs took it. Behind a closed gate the choice is kept and
   * collection stays off. A choice the store cannot keep holds for this
   * launch only.
   */
  setChoice(choice: UsageStatisticsChoice): Promise<void>;
  /**
   * Hand one log to every sink while the gate is open. Resolves `true` when
   * at least one sink handed it to its SDK, and `false` behind a closed gate
   * or when every sink dropped it (a switchable sink drops logs while its
   * collection is off). Send host logs here rather than to
   * `gateway.analytics` directly, so that a non-production build sends none,
   * also to a host that decides collection itself.
   */
  log(entry: PlatformAnalyticsLog): Promise<boolean>;
  getStatus(): Promise<UsageStatisticsStatus>;
}

/**
 * Keeps the player's choice and applies it to the given analytics sinks.
 * Create one at start, after the platform gateway; two handles on the same
 * sink would undo each other's choices.
 *
 * At creation it reads the stored choice and asks each switchable sink for
 * its status. A sink that reports a different `collectionEnabled` than
 * requested, or no status, is switched; a sink that already reports it is
 * left alone, so a launch with an unchanged choice makes no call from here. A
 * sink that keeps its own copy of the choice and applies it when it is created
 * (the Capacitor gateway does) is overruled by the stored choice here when the
 * two disagree, for example after one of them was cleared.
 *
 * Each sink gets one `setCollectionEnabled` call at a time, and a call reads
 * the choice when it starts: however quickly the player changes their mind,
 * the last call a sink receives carries the last choice. A call that has not
 * answered within `usageStatisticsSwitchTimeoutMs` no longer holds up the
 * next one.
 */
export function createUsageStatistics(options: UsageStatisticsOptions): UsageStatistics {
  const sinks = Array.from(
    new Set(options.sinks.filter((sink): sink is PlatformAnalyticsSink => sink !== undefined)),
  );
  const switchableFlags = sinks.map(isSwitchable);
  const switchableSinks = sinks.filter((_, index) => switchableFlags[index] === true);
  const gate: UsageStatisticsGate = !isUsageStatisticsProductionMode(options.mode)
    ? 'non-production'
    : options.eligible === false
      ? 'ineligible'
      : 'open';
  const defaultChoice: UsageStatisticsChoice = options.defaultChoice === 'granted'
    ? 'granted'
    : 'denied';
  const { store } = options;

  let readable = true;
  let choice: UsageStatisticsChoice | undefined;
  try {
    const stored = store.read();
    if (isUsageStatisticsChoice(stored)) {
      choice = stored;
    } else if (stored !== undefined) {
      readable = false;
    }
  } catch {
    readable = false;
  }

  const requested = (): boolean => gate === 'open'
    && (choice ?? (readable ? defaultChoice : 'denied')) === 'granted';

  const switches = switchableSinks.map((sink) => ({
    sink,
    apply: createCollectionSwitch(sink, requested),
  }));
  // Counts the player's choices: a start-up check that finishes after one
  // leaves the sink to the switch that choice started.
  let choices = 0;
  for (const { sink, apply } of switches) {
    void (async () => {
      const reported = await readStatus(sink);
      if (choices === 0 && reported?.collectionEnabled !== requested()) {
        await apply();
      }
    })();
  }

  return {
    gate,
    switchable: switchableSinks.length > 0,
    choice: () => choice,
    requested,
    async setChoice(next) {
      if (!isUsageStatisticsChoice(next)) {
        return;
      }
      choice = next;
      choices += 1;
      try {
        store.write(next);
      } catch {
        // Kept for this launch.
      }
      await Promise.all(switches.map(({ apply }) => apply()));
    },
    async log(entry) {
      if (gate !== 'open') {
        return false;
      }
      const results = await Promise.all(sinks.map(async (sink) => {
        try {
          return (await sink.log(entry)) === true;
        } catch {
          // Analytics must never affect play.
          return false;
        }
      }));
      return results.includes(true);
    },
    async getStatus() {
      const statuses = await Promise.all(sinks.map(readStatus));
      const enabled = requested();
      const switched = statuses.filter((_, index) => switchableFlags[index] === true);
      return Object.freeze({
        gate,
        choice,
        requested: enabled,
        confirmed: switched.length > 0 && switched.every((status) =>
          status?.collectionEnabled === enabled && status.collectionConfirmed !== false),
        switchable: switchableSinks.length > 0,
        sinks: Object.freeze(statuses),
      });
    },
  };
}

function isSwitchable(sink: PlatformAnalyticsSink): boolean {
  try {
    return typeof sink.setCollectionEnabled === 'function';
  } catch {
    return false;
  }
}

async function readStatus(sink: PlatformAnalyticsSink): Promise<PlatformAnalyticsStatus | undefined> {
  try {
    return readPlatformAnalyticsStatus(await sink.getStatus());
  } catch {
    return undefined;
  }
}

/**
 * Switches one sink to what `requested` says when the call starts, one call at
 * a time. A switch asked for while another one waits joins the waiting one,
 * which will read the newer choice anyway.
 */
function createCollectionSwitch(
  sink: PlatformAnalyticsSink,
  requested: () => boolean,
): () => Promise<void> {
  let last: Promise<void> = Promise.resolve();
  let waiting: Promise<void> | undefined;
  return () => {
    if (waiting !== undefined) {
      return waiting;
    }
    const next = last.then(async () => {
      waiting = undefined;
      await applyCollection(sink, requested());
    });
    waiting = next;
    last = next;
    return next;
  };
}

async function applyCollection(sink: PlatformAnalyticsSink, enabled: boolean): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      sink.setCollectionEnabled?.(enabled),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, usageStatisticsSwitchTimeoutMs);
      }),
    ]);
  } catch {
    // The sink tries again with the next log and at the next start; its status
    // says whether the SDK took the choice.
  } finally {
    clearTimeout(timer);
  }
}
