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
export function createUsageStatisticsChoiceStore(
  options: UsageStatisticsChoiceStoreOptions,
): UsageStatisticsChoiceStore {
  const { key } = options;
  if (typeof key !== 'string' || key.trim().length === 0) {
    throw new TypeError('A usage statistics choice store needs a non-empty key.');
  }
  const storage = (): UsageStatisticsStorage => {
    const found = options.storage ??
      (globalThis as { readonly localStorage?: UsageStatisticsStorage }).localStorage;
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
      // A storage object may answer with a promise despite its type; its
      // failure must not surface as an unhandled rejection.
      void Promise.resolve(storage().setItem(key, choice)).catch(() => {});
    },
  };
}

/**
 * How long the helper waits for a sink to answer one status read, one
 * `setCollectionEnabled` call or one log, so that a sink that never answers
 * cannot hold up the start, the next choice, a status or a log. A status that
 * comes too late counts as unreadable and a log as dropped. The call itself is
 * not cancelled: a switch that lands late is followed by the latest choice
 * when that changed meanwhile.
 */
export const usageStatisticsSinkTimeoutMs = 10_000;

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

/** What decides whether collection is requested: every option of `createUsageStatistics` but `sinks`. */
export interface UsageStatisticsRequestOptions {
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

export interface UsageStatisticsOptions extends UsageStatisticsRequestOptions {
  /**
   * The sinks the choice applies to, usually `[gateway.analytics]`. An
   * `undefined` entry is skipped, so an optional sink can be passed as it is.
   * A sink without `setCollectionEnabled` decides collection itself (Apps in
   * Toss) or has no analytics: it is never switched, and receives logs from
   * `log` only while the gate is open.
   */
  readonly sinks: readonly (PlatformAnalyticsSink | undefined)[];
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
   * `collectionConfirmed: false`. `false` while a switch is on its way or a
   * timed-out switch has not answered,
   * when the player changed the choice while the statuses were read, after an SDK did
   * not take it (it is asked again with the next log and at the next start),
   * and when no sink can be switched.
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
   * once each sink has settled, and after `usageStatisticsSinkTimeoutMs` at
   * the latest, also when a switch to a sink that does not answer is still on
   * its way; read `getStatus().confirmed` to learn whether the SDKs took it. Behind a closed gate the choice is kept and
   * collection stays off. A choice the store cannot keep holds for this
   * launch only.
   */
  setChoice(choice: UsageStatisticsChoice): Promise<void>;
  /**
   * Hand one log to the sinks while the gate is open: to a sink that decides
   * collection itself always, and to a switchable sink only while collection
   * is requested, so no log reaches it between a refusal and its SDK taking
   * the refusal. A log for a switchable sink first waits for the sink's
   * start-up check and for a switch of that sink on its way, for
   * `usageStatisticsSinkTimeoutMs` at most, and is dropped if collection is no
   * longer requested then.
   * While collection is not requested, a switchable sink whose status shows
   * collection on, or a refusal not taken, is asked again instead.
   *
   * Resolves `true` when at least one sink handed the log to its SDK within
   * `usageStatisticsSinkTimeoutMs`, and `false` otherwise; with the wait for a
   * switch, a log resolves within twice that time. Send host logs
   * here rather than to `gateway.analytics` directly, so that a
   * non-production build sends none, also to a host that decides collection
   * itself.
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
 * two disagree, but only after it applied its copy: give such a sink
 * `createUsageStatisticsCollectionPreference` as its copy, so it starts from
 * what is requested here.
 *
 * Each sink gets one `setCollectionEnabled` call at a time, and a call reads
 * the choice when it starts: however quickly the player changes their mind,
 * the last call a sink receives carries the last choice. A call that has not
 * answered within `usageStatisticsSinkTimeoutMs` no longer holds up the next
 * one; when it lands after all and the choice changed meanwhile, the sink is
 * switched again to the latest one.
 */
export function createUsageStatistics(options: UsageStatisticsOptions): UsageStatistics {
  const sinks = Array.from(
    new Set(options.sinks.filter((sink): sink is PlatformAnalyticsSink => sink !== undefined)),
  );
  const switchableFlags = sinks.map(isSwitchable);
  const switchableSinks = sinks.filter((_, index) => switchableFlags[index] === true);
  const gate = resolveGate(options);
  const { store } = options;
  const stored = readStoredChoice(store);
  const { readable } = stored;
  let { choice } = stored;

  const requested = (): boolean => isRequested(gate, choice, readable, options.defaultChoice);

  const switches = switchableSinks.map((sink) => ({
    sink,
    switcher: createCollectionSwitch(sink, requested),
  }));
  // Switches a sink to the request when a status read shows it is not there.
  // A switch asked for while the status was read, or one on its way, decides
  // instead: the status may predate it. One read per sink at a time, however
  // many logs ask for one.
  const reading = new Set<PlatformAnalyticsSink>();
  const switchIfReported = async (
    sink: PlatformAnalyticsSink,
    switcher: CollectionSwitch,
    differs: (reported: PlatformAnalyticsStatus | undefined) => boolean,
  ): Promise<void> => {
    if (switcher.busy() || reading.has(sink)) {
      return;
    }
    reading.add(sink);
    const asked = switcher.asked();
    let reported: PlatformAnalyticsStatus | undefined;
    try {
      reported = await readStatus(sink);
    } finally {
      reading.delete(sink);
    }
    if (switcher.asked() === asked && differs(reported)) {
      await switcher.apply();
    }
  };
  // The start-up check of each sink, until it settled.
  const startups = new Map<PlatformAnalyticsSink, Promise<void>>();
  for (const { sink, switcher } of switches) {
    startups.set(
      sink,
      switchIfReported(sink, switcher, (reported) => reported?.collectionEnabled !== requested())
        .finally(() => {
          startups.delete(sink);
        }),
    );
  }
  // Counts the player's choices: a status read across one cannot confirm it.
  let choices = 0;
  const switcherOf = new Map(switches.map(({ sink, switcher }) => [sink, switcher]));
  // A log for a switchable sink waits for the sink's start-up check and for a
  // switch of that sink on its way, so it neither reaches a sink that is still
  // being switched on nor overtakes a refusal, and goes only if collection is
  // still requested then. The wait is bounded as one sink answer is, also
  // while the player keeps changing the choice.
  const deliverAfterSwitches = async (
    sink: PlatformAnalyticsSink,
    switcher: CollectionSwitch,
    entry: PlatformAnalyticsLog,
  ): Promise<boolean> => {
    const startup = startups.get(sink);
    if (startup !== undefined || switcher.busy()) {
      await askSink(async () => {
        await startup;
        while (switcher.busy()) {
          await switcher.settled();
        }
      });
    }
    return requested() ? deliver(sink, entry) : false;
  };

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
        // A store may answer with a promise despite its type; its failure must
        // not surface as an unhandled rejection either.
        void Promise.resolve(store.write(next)).catch(() => {});
      } catch {
        // Kept for this launch.
      }
      // Bounded from here, so a switch still on its way to a sink that does
      // not answer cannot double the wait.
      await Promise.all(switches.map(({ switcher }) => askSink(() => switcher.apply())));
    },
    async log(entry) {
      const enabled = requested();
      if (!enabled) {
        // A switchable sink gets no logs now, so it cannot retry a refusal its
        // SDK did not take on the next log, as it would on its own. Ask it
        // again here when its status shows that.
        for (const { sink, switcher } of switches) {
          // Only a status that says collection is on, or that the refusal was
          // not taken; a status that says neither is left alone.
          void switchIfReported(sink, switcher, (reported) => !requested()
            && (reported?.collectionEnabled === true
              || (reported?.collectionEnabled === false && reported.collectionConfirmed === false)));
        }
      }
      if (gate !== 'open') {
        return false;
      }
      const results = await Promise.all(sinks.map((sink) => {
        const switcher = switcherOf.get(sink);
        if (switcher === undefined) {
          return deliver(sink, entry);
        }
        return enabled ? deliverAfterSwitches(sink, switcher, entry) : false;
      }));
      return results.includes(true);
    },
    async getStatus() {
      const revision = choices;
      const unsettled = (): boolean => switches.some(({ switcher }) => switcher.busy() || switcher.unanswered());
      const asked = (): readonly number[] => switches.map(({ switcher }) => switcher.asked());
      const unsettledBefore = unsettled();
      const askedBefore = asked();
      const statuses = await Promise.all(sinks.map(readStatus));
      const enabled = requested();
      const switched = statuses.filter((_, index) => switchableFlags[index] === true);
      // A status read while a switch was on its way, or across one, may predate
      // it; a switch that timed out may still land.
      const askedAfter = asked();
      const current = revision === choices
        && !unsettledBefore
        && !unsettled()
        && askedBefore.every((count, index) => count === askedAfter[index]);
      return Object.freeze({
        gate,
        choice,
        requested: enabled,
        confirmed: current && switched.length > 0 && switched.every((status) =>
          status?.collectionEnabled === enabled && status.collectionConfirmed !== false),
        switchable: switchableSinks.length > 0,
        sinks: Object.freeze(statuses),
      });
    },
  };
}

/**
 * A sink's own copy of the choice, in the shape the Capacitor gateway takes as
 * `analytics.collectionPreference`: `read` says whether collection is on.
 */
export interface UsageStatisticsCollectionPreference {
  read(): boolean;
  write(enabled: boolean): void;
}

/**
 * The copy of the choice for a sink that keeps its own and applies it when it
 * is created, such as the Capacitor gateway's Firebase sink. It reads what
 * `createUsageStatistics` will request from the same options, so the sink
 * starts from the gated request: a closed gate, a refusal or a store that
 * cannot be read never has collection turned on while the helper starts,
 * however the sink's own copy was left. Pass it where the sink is created:
 *
 * ```ts
 * const request = { store, mode: import.meta.env.MODE, eligible };
 * const gateway = createCapacitorPlatformGateway({
 *   // ...
 *   analytics: { collectionPreference: createUsageStatisticsCollectionPreference(request) },
 * });
 * const usage = createUsageStatistics({ ...request, sinks: [gateway.analytics] });
 * ```
 *
 * `read` never throws. `write` does nothing, because `store` keeps the choice:
 * change it through `setChoice`, not on the sink.
 */
export function createUsageStatisticsCollectionPreference(
  options: UsageStatisticsRequestOptions,
): UsageStatisticsCollectionPreference {
  return {
    read() {
      const { choice, readable } = readStoredChoice(options.store);
      return isRequested(resolveGate(options), choice, readable, options.defaultChoice);
    },
    write() {
      // The helper's store keeps the choice.
    },
  };
}

function resolveGate(
  options: Pick<UsageStatisticsRequestOptions, 'mode' | 'eligible'>,
): UsageStatisticsGate {
  if (!isUsageStatisticsProductionMode(options.mode)) {
    return 'non-production';
  }
  return options.eligible === false ? 'ineligible' : 'open';
}

/** The stored choice; `readable` is `false` when the store threw or kept something else. */
function readStoredChoice(store: UsageStatisticsChoiceStore): {
  readonly choice: UsageStatisticsChoice | undefined;
  readonly readable: boolean;
} {
  try {
    const stored = store.read();
    if (isUsageStatisticsChoice(stored)) {
      return { choice: stored, readable: true };
    }
    return { choice: undefined, readable: stored === undefined };
  } catch {
    return { choice: undefined, readable: false };
  }
}

function isRequested(
  gate: UsageStatisticsGate,
  choice: UsageStatisticsChoice | undefined,
  readable: boolean,
  defaultChoice: UsageStatisticsChoice | undefined,
): boolean {
  const applied = choice ?? (readable && defaultChoice === 'granted' ? 'granted' : 'denied');
  return gate === 'open' && applied === 'granted';
}

function isSwitchable(sink: PlatformAnalyticsSink): boolean {
  try {
    return typeof sink.setCollectionEnabled === 'function';
  } catch {
    // Treated as one that waits for the choice: it gets logs only while
    // collection is requested, and the failing switch shows as unconfirmed.
    return true;
  }
}

const timedOut: unique symbol = Symbol('timed out');

/**
 * Calls into a sink and waits for its answer for at most
 * `usageStatisticsSinkTimeoutMs`. The call starts at once; a sink that throws
 * rejects, and one that answers too late resolves `timedOut`.
 */
async function askSink<T>(
  call: () => T | Promise<T>,
): Promise<{ readonly answer: Promise<T>; readonly result: T | typeof timedOut }> {
  const answer = (async () => call())();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      answer,
      new Promise<typeof timedOut>((resolve) => {
        timer = setTimeout(() => {
          resolve(timedOut);
        }, usageStatisticsSinkTimeoutMs);
      }),
    ]);
    return { answer, result };
  } finally {
    clearTimeout(timer);
  }
}

async function readStatus(
  sink: PlatformAnalyticsSink,
): Promise<PlatformAnalyticsStatus | undefined> {
  try {
    const { result } = await askSink(() => sink.getStatus());
    return result === timedOut ? undefined : readPlatformAnalyticsStatus(result);
  } catch {
    return undefined;
  }
}

async function deliver(sink: PlatformAnalyticsSink, entry: PlatformAnalyticsLog): Promise<boolean> {
  try {
    const { result } = await askSink(() => sink.log(entry));
    return result === true;
  } catch {
    // Analytics must never affect play.
    return false;
  }
}

interface CollectionSwitch {
  /** Switch the sink to the current request, one call at a time. */
  apply(): Promise<void>;
  /** How many switches were asked for so far. */
  asked(): number;
  /** Whether a switch waits for its turn or waits for the sink's answer. */
  busy(): boolean;
  /** Settles when the switches asked for so far have settled. */
  settled(): Promise<void>;
  /** Whether a call that timed out has not answered yet, and may still land. */
  unanswered(): boolean;
}

/**
 * Switches one sink to what `requested` says when the call starts, one call at
 * a time. A switch asked for while another one waits joins the waiting one,
 * which will read the newer choice anyway. A call that lands after the
 * timeout, when the choice has changed since it started, is followed by
 * another switch.
 */
function createCollectionSwitch(
  sink: PlatformAnalyticsSink,
  requested: () => boolean,
): CollectionSwitch {
  let last: Promise<void> = Promise.resolve();
  let waiting: Promise<void> | undefined;
  let asked = 0;
  let calling = false;
  let unanswered = 0;
  const apply = (): Promise<void> => {
    if (waiting !== undefined) {
      return waiting;
    }
    asked += 1;
    const next = last.then(async () => {
      waiting = undefined;
      calling = true;
      const enabled = requested();
      try {
        const { answer, result } = await askSink(() => sink.setCollectionEnabled?.(enabled));
        if (result === timedOut) {
          unanswered += 1;
          void answer.then(() => {
            unanswered -= 1;
            if (requested() !== enabled) {
              void apply();
            }
          }, () => {
            unanswered -= 1;
            // It did not switch; the status says so.
          });
        }
      } catch {
        // Asked again with the next log and at the next start; the sink's
        // status says whether the SDK took the choice.
      } finally {
        calling = false;
      }
    });
    waiting = next;
    last = next;
    return next;
  };
  return {
    apply,
    asked: () => asked,
    busy: () => waiting !== undefined || calling,
    settled: () => last,
    unanswered: () => unanswered > 0,
  };
}
