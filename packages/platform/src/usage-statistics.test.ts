import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  platformAnalyticsLogTypes,
  type PlatformAnalyticsSink,
  type PlatformAnalyticsStatus,
} from './analytics.js';
import {
  createUsageStatistics,
  createUsageStatisticsChoiceStore,
  createUsageStatisticsCollectionPreference,
  isUsageStatisticsProductionMode,
  usageStatisticsSinkTimeoutMs,
  type UsageStatisticsChoice,
  type UsageStatisticsChoiceStore,
  type UsageStatisticsOptions,
  type UsageStatisticsStorage,
} from './usage-statistics.js';

const log = { logName: 'mygame_stage_clear', logType: 'event', params: { stage: 3 } } as const;

/** A sink that waits for the game, as the Capacitor Firebase sink does: off until told. */
function switchableSink(input: { readonly enabled?: boolean; readonly confirmed?: boolean } = {}) {
  let enabled = input.enabled ?? false;
  let confirmed = input.confirmed ?? true;
  const sink = {
    getStatus: vi.fn(
      async (): Promise<PlatformAnalyticsStatus> => ({
        provider: 'test-analytics',
        state: 'available',
        logTypes: platformAnalyticsLogTypes,
        collectionEnabled: enabled,
        collectionConfirmed: confirmed,
      }),
    ),
    log: vi.fn(async () => enabled && confirmed),
    setCollectionEnabled: vi.fn(async (next: boolean) => {
      enabled = next;
    }),
  } satisfies PlatformAnalyticsSink;
  return Object.assign(sink, {
    refuse: () => {
      confirmed = false;
    },
  });
}

/** A sink whose host decides collection itself, as Apps in Toss does. */
function hostDecidedSink() {
  return {
    getStatus: vi.fn(
      async (): Promise<PlatformAnalyticsStatus> => ({
        provider: 'host-analytics',
        state: 'available',
        logTypes: platformAnalyticsLogTypes,
      }),
    ),
    log: vi.fn(async () => true),
  } satisfies PlatformAnalyticsSink;
}

function memoryStore(initial?: UsageStatisticsChoice): UsageStatisticsChoiceStore & {
  readonly value: () => UsageStatisticsChoice | undefined;
} {
  let stored = initial;
  return {
    read: () => stored,
    write: (choice) => {
      stored = choice;
    },
    value: () => stored,
  };
}

function memoryStorage(entries: Readonly<Record<string, string>> = {}): UsageStatisticsStorage & {
  readonly entries: Map<string, string>;
} {
  const map = new Map(Object.entries(entries));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    entries: map,
  };
}

function production(
  input: Partial<UsageStatisticsOptions> & Pick<UsageStatisticsOptions, 'sinks'>,
) {
  return createUsageStatistics({ store: memoryStore(), mode: 'production', ...input });
}

/** Lets the start-up check of every sink settle: a timer runs after every pending promise job. */
async function settled(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createUsageStatisticsChoiceStore', () => {
  it('keeps the choice as text under the key', () => {
    const storage = memoryStorage();
    const store = createUsageStatisticsChoiceStore({ key: 'mygame.usageStatistics', storage });
    expect(store.read()).toBeUndefined();
    store.write('granted');
    expect(storage.entries.get('mygame.usageStatistics')).toBe('granted');
    expect(store.read()).toBe('granted');
    store.write('denied');
    expect(store.read()).toBe('denied');
  });

  it('cannot tell without storage, on a storage error, or for text it does not know', () => {
    const missing = createUsageStatisticsChoiceStore({ key: 'mygame.usageStatistics' });
    expect(() => missing.read()).toThrow();
    expect(() => missing.write('granted')).toThrow();
    const failing = createUsageStatisticsChoiceStore({
      key: 'mygame.usageStatistics',
      storage: {
        getItem: () => {
          throw new Error('denied by the browser');
        },
        setItem: () => {
          throw new Error('quota');
        },
      },
    });
    expect(() => failing.read()).toThrow();
    expect(() => failing.write('denied')).toThrow();
    for (const value of ['true', 'false', 'allowed', 'GRANTED', '']) {
      const store = createUsageStatisticsChoiceStore({
        key: 'mygame.usageStatistics',
        storage: memoryStorage({ 'mygame.usageStatistics': value }),
      });
      expect(() => store.read(), value).toThrow();
    }
  });

  it('uses the global localStorage by default, looked up at each call', () => {
    const store = createUsageStatisticsChoiceStore({ key: 'mygame.usageStatistics' });
    const storage = memoryStorage({ 'mygame.usageStatistics': 'denied' });
    vi.stubGlobal('localStorage', storage);
    expect(store.read()).toBe('denied');
    store.write('granted');
    expect(storage.entries.get('mygame.usageStatistics')).toBe('granted');
  });

  it('refuses an empty key', () => {
    expect(() => createUsageStatisticsChoiceStore({ key: '' })).toThrow(TypeError);
    expect(() => createUsageStatisticsChoiceStore({ key: '  ' })).toThrow(TypeError);
  });
});

describe('isUsageStatisticsProductionMode', () => {
  it('accepts only the production mode', () => {
    expect(isUsageStatisticsProductionMode('production')).toBe(true);
    for (
      const mode of
      ['development', 'staging', 'prod', 'release', 'Production', ' production', '', undefined]
    ) {
      expect(isUsageStatisticsProductionMode(mode), String(mode)).toBe(false);
    }
  });
});

describe('createUsageStatistics', () => {
  it('collects nothing until the player grants, then switches every sink that waits', async () => {
    const sink = switchableSink();
    const store = memoryStore();
    const usage = production({ sinks: [sink], store });
    await settled();
    expect(usage.gate).toBe('open');
    expect(usage.switchable).toBe(true);
    expect(usage.choice()).toBeUndefined();
    expect(usage.requested()).toBe(false);
    // The sink already reports what is requested, so the start makes no call.
    expect(sink.setCollectionEnabled).not.toHaveBeenCalled();
    expect(await usage.log(log)).toBe(false);

    await usage.setChoice('granted');
    expect(store.value()).toBe('granted');
    expect(sink.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(true);
    expect(usage.choice()).toBe('granted');
    expect(usage.requested()).toBe(true);
    expect(await usage.log(log)).toBe(true);
    expect(sink.log).toHaveBeenLastCalledWith(log);
    expect(await usage.getStatus()).toEqual({
      gate: 'open',
      choice: 'granted',
      requested: true,
      confirmed: true,
      switchable: true,
      sinks: [expect.objectContaining({ provider: 'test-analytics', collectionEnabled: true })],
    });

    await usage.setChoice('denied');
    expect(store.value()).toBe('denied');
    expect(sink.setCollectionEnabled).toHaveBeenLastCalledWith(false);
    expect(await usage.getStatus()).toMatchObject({ choice: 'denied', requested: false, confirmed: true });
  });

  it('applies the stored choice to a sink that reports another one', async () => {
    const cleared = switchableSink({ enabled: false });
    production({ sinks: [cleared], store: memoryStore('granted') });
    await settled();
    expect(cleared.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(true);

    const stale = switchableSink({ enabled: true });
    production({ sinks: [stale], store: memoryStore() });
    await settled();
    expect(stale.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(false);

    const unchanged = switchableSink({ enabled: true });
    production({ sinks: [unchanged], store: memoryStore('granted') });
    await settled();
    expect(unchanged.setCollectionEnabled).not.toHaveBeenCalled();
  });

  it('keeps every build but production off, and sends it no log', async () => {
    for (const mode of ['development', 'staging', 'prod']) {
      const sink = switchableSink({ enabled: true });
      const host = hostDecidedSink();
      const store = memoryStore('granted');
      const usage = createUsageStatistics({ sinks: [sink, host], store, mode });
      await settled();
      expect(usage.gate, mode).toBe('non-production');
      expect(usage.requested()).toBe(false);
      // An earlier production launch on the same device may have left it on.
      expect(sink.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(false);
      expect(await usage.log(log)).toBe(false);
      expect(sink.log).not.toHaveBeenCalled();
      expect(host.log).not.toHaveBeenCalled();

      // The question can still be tried out; the choice is kept and nothing collects.
      await usage.setChoice('granted');
      expect(store.value()).toBe('granted');
      expect(sink.setCollectionEnabled).toHaveBeenLastCalledWith(false);
      expect(await usage.getStatus()).toMatchObject({
        gate: 'non-production',
        choice: 'granted',
        requested: false,
        confirmed: true,
      });
    }
  });

  it('keeps a device the game rules out off', async () => {
    const sink = switchableSink();
    const host = hostDecidedSink();
    const usage = production({ sinks: [sink, host], store: memoryStore('granted'), eligible: false });
    await settled();
    expect(usage.gate).toBe('ineligible');
    expect(usage.requested()).toBe(false);
    expect(sink.setCollectionEnabled).not.toHaveBeenCalled();
    expect(await usage.log(log)).toBe(false);
    expect(host.log).not.toHaveBeenCalled();
    expect(production({ sinks: [sink], eligible: true }).gate).toBe('open');
  });

  it('collects by default only where the game says so, and never on a choice it cannot read', async () => {
    const sink = switchableSink();
    const usage = production({ sinks: [sink], defaultChoice: 'granted' });
    await settled();
    expect(usage.choice()).toBeUndefined();
    expect(usage.requested()).toBe(true);
    expect(sink.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(true);

    const unreadable = switchableSink();
    const broken = production({
      sinks: [unreadable],
      defaultChoice: 'granted',
      store: {
        read: () => {
          throw new Error('storage unavailable');
        },
        write: () => {
          throw new Error('storage unavailable');
        },
      },
    });
    await settled();
    expect(broken.requested()).toBe(false);
    expect(unreadable.setCollectionEnabled).not.toHaveBeenCalled();
    // The player's own choice still applies for the launch.
    await broken.setChoice('granted');
    expect(broken.choice()).toBe('granted');
    expect(unreadable.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(true);

    const odd = production({
      sinks: [switchableSink()],
      defaultChoice: 'granted',
      store: { read: () => 'yes' as unknown as UsageStatisticsChoice, write: () => {} },
    });
    expect(odd.choice()).toBeUndefined();
    expect(odd.requested()).toBe(false);
  });

  it('reports a choice the SDK has not taken as unconfirmed', async () => {
    const sink = switchableSink();
    const usage = production({ sinks: [sink] });
    await usage.setChoice('granted');
    sink.refuse();
    expect(await usage.getStatus()).toMatchObject({ choice: 'granted', requested: true, confirmed: false });

    const pending = switchableSink({ enabled: false });
    const starting = production({ sinks: [pending], store: memoryStore('granted') });
    // Read before the start-up switch reached the sink.
    expect(await starting.getStatus()).toMatchObject({ requested: true, confirmed: false });
  });

  it('switches nothing and confirms nothing where no sink waits for the game', async () => {
    const host = hostDecidedSink();
    const usage = production({ sinks: [host, undefined] });
    expect(usage.switchable).toBe(false);
    await usage.setChoice('denied');
    expect(await usage.log(log)).toBe(true);
    expect(host.log).toHaveBeenCalledWith(log);
    expect(await usage.getStatus()).toEqual({
      gate: 'open',
      choice: 'denied',
      requested: false,
      confirmed: false,
      switchable: false,
      sinks: [{ provider: 'host-analytics', state: 'available', logTypes: platformAnalyticsLogTypes }],
    });
    expect(await production({ sinks: [] }).getStatus()).toMatchObject({ switchable: false, sinks: [] });
  });

  it('logs to a host-decided sink always and to a switchable sink only while collection is requested', async () => {
    const sink = switchableSink();
    const host = hostDecidedSink();
    const usage = production({ sinks: [sink, host] });
    expect(await usage.log(log)).toBe(true);
    expect(sink.log).not.toHaveBeenCalled();
    expect(host.log).toHaveBeenCalledWith(log);
    host.log.mockResolvedValueOnce(false);
    expect(await usage.log(log)).toBe(false);

    await usage.setChoice('granted');
    expect(await usage.log(log)).toBe(true);
    expect(sink.log).toHaveBeenCalledWith(log);
    host.log.mockResolvedValueOnce(false);
    expect(await usage.log(log)).toBe(true);
  });

  it('sends a switchable sink no log once the player refused, before the sink switched', async () => {
    const sink = switchableSink({ enabled: true });
    const host = hostDecidedSink();
    const usage = production({ sinks: [sink, host], store: memoryStore('granted') });
    await settled();
    const refusal = usage.setChoice('denied');
    // The switch has not reached the sink yet, and the sink still collects.
    expect(sink.setCollectionEnabled).not.toHaveBeenCalled();
    expect(await usage.log(log)).toBe(true);
    expect(sink.log).not.toHaveBeenCalled();
    expect(host.log).toHaveBeenCalledWith(log);
    await refusal;
    expect(sink.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(false);

    // A stored refusal keeps logs from a sink that still collects at start too.
    const stale = switchableSink({ enabled: true });
    const starting = production({ sinks: [stale], store: memoryStore('denied') });
    expect(await starting.log(log)).toBe(false);
    expect(stale.log).not.toHaveBeenCalled();
  });

  it('asks a sink again on the next log when its SDK did not take a refusal', async () => {
    const sink = switchableSink({ enabled: true });
    sink.setCollectionEnabled.mockRejectedValueOnce(new Error('bridge'));
    const usage = createUsageStatistics({ sinks: [sink], store: memoryStore('granted'), mode: 'staging' });
    await settled();
    expect(sink.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(false);
    expect(await usage.getStatus()).toMatchObject({ requested: false, confirmed: false });

    // Behind the closed gate the log is not sent, but the refusal is repeated.
    expect(await usage.log(log)).toBe(false);
    await settled();
    expect(sink.setCollectionEnabled.mock.calls).toEqual([[false], [false]]);
    expect(sink.log).not.toHaveBeenCalled();
    expect(await usage.getStatus()).toMatchObject({ confirmed: true });

    // A refusal the SDK reports as not taken is repeated as well; a taken one is not.
    sink.refuse();
    await usage.log(log);
    await settled();
    expect(sink.setCollectionEnabled).toHaveBeenCalledTimes(3);

    const settledSink = switchableSink();
    const quiet = production({ sinks: [settledSink] });
    await quiet.log(log);
    await settled();
    expect(settledSink.setCollectionEnabled).not.toHaveBeenCalled();
  });

  it('holds a log for a switchable sink until its switch settled, and drops it after a refusal', async () => {
    let settleGrant: (fails: boolean) => void = () => {};
    const sink = switchableSink();
    const setCollectionEnabled = sink.setCollectionEnabled.getMockImplementation();
    sink.setCollectionEnabled.mockImplementationOnce((next) => new Promise<void>((
      resolve,
      reject,
    ) => {
      settleGrant = (fails) => {
        if (fails) {
          reject(new Error('bridge'));
          return;
        }
        void setCollectionEnabled?.(next);
        resolve();
      };
    }));
    const host = hostDecidedSink();
    const usage = production({ sinks: [sink, host] });
    await settled();
    const grant = usage.setChoice('granted');
    await settled();
    const logged = usage.log(log);
    await settled();
    expect(sink.log).not.toHaveBeenCalled();
    expect(host.log).toHaveBeenCalledOnce();
    // The player refuses while the grant is on its way, and the grant fails.
    const refusal = usage.setChoice('denied');
    settleGrant(true);
    await Promise.all([grant, refusal]);
    expect(await logged).toBe(true);
    expect(sink.log).not.toHaveBeenCalled();
    expect(sink.setCollectionEnabled.mock.calls).toEqual([[true], [false]]);

    // A grant that lands lets the held log through.
    sink.setCollectionEnabled.mockImplementationOnce((next) => new Promise<void>((
      resolve,
      reject,
    ) => {
      settleGrant = (fails) => {
        if (fails) {
          reject(new Error('bridge'));
          return;
        }
        void setCollectionEnabled?.(next);
        resolve();
      };
    }));
    const again = usage.setChoice('granted');
    await settled();
    const held = usage.log(log);
    await settled();
    expect(sink.log).not.toHaveBeenCalled();
    settleGrant(false);
    await again;
    expect(await held).toBe(true);
    expect(sink.log).toHaveBeenCalledExactlyOnceWith(log);
  });

  it('holds a log sent right at start until the start-up check switched the sink', async () => {
    const sink = switchableSink({ enabled: false });
    const usage = production({ sinks: [sink], store: memoryStore('granted') });
    // Sent before the start-up status read answered.
    expect(await usage.log(log)).toBe(true);
    expect(sink.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(true);
    expect(sink.log).toHaveBeenCalledExactlyOnceWith(log);
    expect(sink.setCollectionEnabled.mock.invocationCallOrder[0]).toBeLessThan(
      sink.log.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('does not confirm from a status read that spans a switch', async () => {
    let answer: (status: PlatformAnalyticsStatus) => void = () => {};
    const sink = switchableSink();
    const usage = production({ sinks: [sink] });
    await settled();
    sink.getStatus.mockImplementationOnce(() => new Promise((resolve) => {
      answer = resolve;
    }));
    const reading = usage.getStatus();
    // The SDK drops the refusal; a log sends it again, and it settles during the read.
    sink.refuse();
    await usage.log(log);
    await settled();
    expect(sink.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(false);
    answer({
      provider: 'test-analytics',
      state: 'available',
      logTypes: [],
      collectionEnabled: false,
      collectionConfirmed: true,
    });
    expect(await reading).toMatchObject({ requested: false, confirmed: false });
  });

  it('keeps the choice when a store or a storage object answers with a failing promise', async () => {
    // Plain functions: a vitest mock would observe the promise and hide an unhandled rejection.
    const written: string[] = [];
    const rejecting = (choice: string): Promise<never> => {
      written.push(choice);
      return Promise.reject(new Error('quota'));
    };
    const usage = production({
      sinks: [switchableSink()],
      store: { read: () => undefined, write: rejecting as unknown as UsageStatisticsChoiceStore['write'] },
    });
    await usage.setChoice('granted');
    expect(written).toEqual(['granted']);
    expect(usage.choice()).toBe('granted');

    const stored: string[] = [];
    const setItem = (key: string, value: string): Promise<never> => {
      stored.push(`${key}=${value}`);
      return Promise.reject(new Error('quota'));
    };
    const store = createUsageStatisticsChoiceStore({
      key: 'mygame.usageStatistics',
      storage: { getItem: () => null, setItem: setItem as unknown as UsageStatisticsStorage['setItem'] },
    });
    expect(() => store.write('denied')).not.toThrow();
    expect(stored).toEqual(['mygame.usageStatistics=denied']);
    // An unhandled rejection would fail the run.
    await settled();
  });

  it('does not confirm a choice while its switch is on its way', async () => {
    const sink = switchableSink();
    const usage = production({ sinks: [sink] });
    await settled();
    const refusal = usage.setChoice('denied');
    expect(await usage.getStatus()).toMatchObject({ requested: false, confirmed: false });
    await refusal;
    expect(await usage.getStatus()).toMatchObject({ requested: false, confirmed: true });
  });

  it('withholds logs from a sink whose switch cannot be read while collection is not requested', async () => {
    const odd = {
      getStatus: vi.fn(async (): Promise<PlatformAnalyticsStatus> => ({
        provider: 'test-analytics',
        state: 'available',
        logTypes: platformAnalyticsLogTypes,
      })),
      log: vi.fn(async () => true),
      get setCollectionEnabled(): (enabled: boolean) => Promise<void> {
        throw new Error('bridge');
      },
    } satisfies PlatformAnalyticsSink;
    const usage = production({ sinks: [odd] });
    await settled();
    expect(usage.switchable).toBe(true);
    expect(await usage.log(log)).toBe(false);
    expect(odd.log).not.toHaveBeenCalled();
    await usage.setChoice('granted');
    expect(await usage.getStatus()).toMatchObject({ requested: true, confirmed: false });
  });

  it('repeats a refusal only on a clear status, with one status read per sink at a time', async () => {
    const vague = switchableSink();
    vague.getStatus.mockResolvedValue({ provider: 'test-analytics', state: 'available', logTypes: [] });
    const usage = production({ sinks: [vague] });
    await settled();
    // A sink that reports no collection state is told what is requested once, at start.
    expect(vague.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(false);
    await usage.log(log);
    await usage.log(log);
    await settled();
    expect(vague.setCollectionEnabled).toHaveBeenCalledOnce();

    let answer: (status: PlatformAnalyticsStatus) => void = () => {};
    const slow = switchableSink();
    const busy = production({ sinks: [slow] });
    await settled();
    expect(slow.getStatus).toHaveBeenCalledOnce();
    slow.getStatus.mockImplementationOnce(() => new Promise((resolve) => {
      answer = resolve;
    }));
    await Promise.all([busy.log(log), busy.log(log), busy.log(log)]);
    expect(slow.getStatus).toHaveBeenCalledTimes(2);
    answer({ provider: 'test-analytics', state: 'available', logTypes: [], collectionEnabled: true });
    await settled();
    expect(slow.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(false);
    await busy.log(log);
    expect(slow.getStatus).toHaveBeenCalledTimes(3);
  });

  it('does not confirm a choice that changed while the statuses were read', async () => {
    let answer: (status: PlatformAnalyticsStatus) => void = () => {};
    const sink = switchableSink();
    const usage = production({ sinks: [sink] });
    await settled();
    sink.getStatus.mockImplementationOnce(() => new Promise((resolve) => {
      answer = resolve;
    }));
    const reading = usage.getStatus();
    await usage.setChoice('granted');
    await usage.setChoice('denied');
    // A snapshot from before the two changes happens to match the refusal.
    answer({
      provider: 'test-analytics',
      state: 'available',
      logTypes: [],
      collectionEnabled: false,
      collectionConfirmed: true,
    });
    expect(await reading).toMatchObject({ choice: 'denied', requested: false, confirmed: false });
    expect(await usage.getStatus()).toMatchObject({ requested: false, confirmed: true });
  });

  it('switches a sink passed twice once', async () => {
    const sink = switchableSink();
    const usage = production({ sinks: [sink, sink] });
    await usage.setChoice('granted');
    expect(sink.setCollectionEnabled).toHaveBeenCalledOnce();
    expect((await usage.getStatus()).sinks).toHaveLength(1);
  });

  it('lets a choice made during the start-up check win', async () => {
    let answer: (status: PlatformAnalyticsStatus) => void = () => {};
    const sink = switchableSink({ enabled: false });
    sink.getStatus.mockImplementationOnce(() => new Promise((resolve) => {
      answer = resolve;
    }));
    const usage = production({ sinks: [sink], store: memoryStore('granted') });
    await usage.setChoice('denied');
    expect(sink.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(false);
    answer({ provider: 'test-analytics', state: 'available', logTypes: [], collectionEnabled: false });
    await settled();
    // The start-up check read `granted` but must not switch the sink back on.
    expect(sink.setCollectionEnabled).toHaveBeenCalledOnce();
    expect(usage.requested()).toBe(false);
  });

  it('switches a sink one call at a time, ending on the last choice', async () => {
    let finishFirst: () => void = () => {};
    const sink = switchableSink({ enabled: true });
    sink.setCollectionEnabled.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishFirst = resolve;
    }));
    const usage = production({ sinks: [sink] });
    await settled();
    // The start-up switch to the default refusal is still on its way.
    expect(sink.setCollectionEnabled.mock.calls).toEqual([[false]]);

    const changes = [usage.setChoice('granted'), usage.setChoice('denied'), usage.setChoice('granted')];
    await settled();
    // Nothing overtakes the call on its way.
    expect(sink.setCollectionEnabled).toHaveBeenCalledOnce();

    finishFirst();
    await Promise.all(changes);
    // The three changes waited as one call, which read the last choice when it started.
    expect(sink.setCollectionEnabled.mock.calls).toEqual([[false], [true]]);
    expect(usage.requested()).toBe(true);
    expect(await usage.getStatus()).toMatchObject({ requested: true, confirmed: true });
  });

  it('stops waiting for a sink that does not answer', async () => {
    vi.useFakeTimers();
    try {
      const sink = switchableSink({ enabled: true });
      sink.setCollectionEnabled.mockImplementationOnce(() => new Promise<void>(() => {}));
      const usage = production({ sinks: [sink] });
      await vi.advanceTimersByTimeAsync(0);
      expect(sink.setCollectionEnabled.mock.calls).toEqual([[false]]);

      let done = false;
      const change = usage.setChoice('granted').then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs - 1);
      expect(sink.setCollectionEnabled).toHaveBeenCalledOnce();
      expect(done).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      await change;
      expect(sink.setCollectionEnabled.mock.calls).toEqual([[false], [true]]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds a choice from the moment it is made, also behind a switch on its way', async () => {
    vi.useFakeTimers();
    try {
      const sink = switchableSink({ enabled: true });
      sink.setCollectionEnabled.mockImplementation(() => new Promise<void>(() => {}));
      const usage = production({ sinks: [sink] });
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs / 2);
      // The start-up switch to the default refusal has not answered.
      expect(sink.setCollectionEnabled.mock.calls).toEqual([[false]]);

      let done = false;
      const change = usage.setChoice('granted').then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs - 1);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await change;
      expect(done).toBe(true);
      // The choice still reaches the sink, once the earlier switch timed out.
      expect(sink.setCollectionEnabled.mock.calls).toEqual([[false], [true]]);
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('switches a sink again when a switch lands after the timeout and the choice changed', async () => {
    vi.useFakeTimers();
    try {
      let landLate: () => void = () => {};
      const sink = switchableSink();
      const setCollectionEnabled = sink.setCollectionEnabled.getMockImplementation();
      sink.setCollectionEnabled.mockImplementationOnce((next) => new Promise<void>((resolve) => {
        landLate = () => {
          void setCollectionEnabled?.(next);
          resolve();
        };
      }));
      const usage = production({ sinks: [sink] });
      await vi.advanceTimersByTimeAsync(0);

      const grant = usage.setChoice('granted');
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs);
      await grant;
      await usage.setChoice('denied');
      expect(sink.setCollectionEnabled.mock.calls).toEqual([[true], [false]]);
      // The sink reports the refusal, but the grant may still land.
      expect(await usage.getStatus()).toMatchObject({ requested: false, confirmed: false });

      // The grant lands after the refusal and turns collection back on.
      landLate();
      await vi.advanceTimersByTimeAsync(0);
      expect(sink.setCollectionEnabled.mock.calls).toEqual([[true], [false], [false]]);
      expect(await usage.getStatus()).toMatchObject({ requested: false, confirmed: true });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds how long a log waits for switches on their way', async () => {
    vi.useFakeTimers();
    try {
      const sink = switchableSink();
      sink.setCollectionEnabled.mockImplementation(() => new Promise<void>(() => {}));
      const host = hostDecidedSink();
      const usage = production({ sinks: [sink, host] });
      await vi.advanceTimersByTimeAsync(0);
      void usage.setChoice('granted');
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs / 2);
      let done = false;
      const logged = usage.log(log).then((result) => {
        done = true;
        return result;
      });
      // A refusal queues behind the grant that does not answer.
      void usage.setChoice('denied');
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs - 1);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await logged).toBe(true);
      // The refusal is still on its way; the held log was dropped for the sink.
      expect(sink.setCollectionEnabled.mock.calls).toEqual([[true], [false]]);
      expect(sink.log).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs * 2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not confirm from a status read while a late switch is being put right', async () => {
    vi.useFakeTimers();
    try {
      let landLate: () => void = () => {};
      const sink = switchableSink();
      const setCollectionEnabled = sink.setCollectionEnabled.getMockImplementation();
      sink.setCollectionEnabled.mockImplementationOnce((next) => new Promise<void>((resolve) => {
        landLate = () => {
          void setCollectionEnabled?.(next);
          resolve();
        };
      }));
      const usage = production({ sinks: [sink] });
      await vi.advanceTimersByTimeAsync(0);
      const grant = usage.setChoice('granted');
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs);
      await grant;
      await usage.setChoice('denied');

      let answer: (status: PlatformAnalyticsStatus) => void = () => {};
      sink.getStatus.mockImplementationOnce(() => new Promise((resolve) => {
        answer = resolve;
      }));
      const reading = usage.getStatus();
      // The late grant lands during the read, and the switch putting it right hangs.
      sink.setCollectionEnabled.mockImplementationOnce(() => new Promise<void>(() => {}));
      landLate();
      await vi.advanceTimersByTimeAsync(0);
      expect(sink.setCollectionEnabled.mock.calls).toEqual([[true], [false], [false]]);
      answer({
        provider: 'test-analytics',
        state: 'available',
        logTypes: [],
        collectionEnabled: false,
        collectionConfirmed: true,
      });
      expect(await reading).toMatchObject({ requested: false, confirmed: false });
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops waiting for a status or a log that does not come', async () => {
    vi.useFakeTimers();
    try {
      const never = <T>(): Promise<T> => new Promise<T>(() => {});
      const sink = switchableSink({ enabled: true });
      sink.getStatus.mockImplementationOnce(never);
      const host = hostDecidedSink();
      const usage = production({ sinks: [sink, host] });
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs - 1);
      expect(sink.setCollectionEnabled).not.toHaveBeenCalled();
      // A status that never comes counts as none, and the sink is told what is requested.
      await vi.advanceTimersByTimeAsync(1);
      expect(sink.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(false);

      sink.getStatus.mockImplementationOnce(never);
      const status = usage.getStatus();
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs);
      expect(await status).toMatchObject({ confirmed: false, sinks: [undefined, expect.anything()] });

      await usage.setChoice('granted');
      sink.log.mockImplementationOnce(never);
      host.log.mockImplementationOnce(never);
      const logged = usage.log(log);
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs);
      expect(await logged).toBe(false);
      host.log.mockImplementationOnce(never);
      const partly = usage.log(log);
      await vi.advanceTimersByTimeAsync(usageStatisticsSinkTimeoutMs);
      expect(await partly).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never throws when a store or a sink fails', async () => {
    const failing = {
      getStatus: vi.fn(async (): Promise<PlatformAnalyticsStatus> => {
        throw new Error('bridge');
      }),
      log: vi.fn((): Promise<boolean> => {
        throw new Error('bridge');
      }),
      setCollectionEnabled: vi.fn(async () => {
        throw new Error('bridge');
      }),
    } satisfies PlatformAnalyticsSink;
    const usage = production({
      sinks: [failing],
      store: {
        read: () => undefined,
        write: () => {
          throw new Error('quota');
        },
      },
    });
    await settled();
    // A sink that reports nothing is told what is requested.
    expect(failing.setCollectionEnabled).toHaveBeenCalledExactlyOnceWith(false);
    await expect(usage.setChoice('granted')).resolves.toBeUndefined();
    expect(usage.choice()).toBe('granted');
    await expect(usage.log(log)).resolves.toBe(false);
    expect(await usage.getStatus()).toMatchObject({ requested: true, confirmed: false, sinks: [undefined] });
    await usage.setChoice('maybe' as unknown as UsageStatisticsChoice);
    expect(usage.choice()).toBe('granted');
  });

  it('reads a sink status as an untrusted answer', async () => {
    const sink = switchableSink();
    sink.getStatus.mockResolvedValue({
      provider: 'Not A Provider',
      state: 'available',
      logTypes: [],
    } satisfies PlatformAnalyticsStatus);
    const usage = production({ sinks: [sink] });
    expect((await usage.getStatus()).sinks).toEqual([undefined]);
  });
});

describe('createUsageStatisticsCollectionPreference', () => {
  it('reads what the helper will request from the same options', () => {
    const unreadable: UsageStatisticsChoiceStore = {
      read: () => {
        throw new Error('storage unavailable');
      },
      write: () => {},
    };
    const cases: readonly [Omit<UsageStatisticsOptions, 'sinks'>, boolean][] = [
      [{ store: memoryStore('granted'), mode: 'production' }, true],
      [{ store: memoryStore('denied'), mode: 'production' }, false],
      [{ store: memoryStore(), mode: 'production' }, false],
      [{ store: memoryStore(), mode: 'production', defaultChoice: 'granted' }, true],
      [{ store: memoryStore('granted'), mode: 'staging' }, false],
      [{ store: memoryStore('granted'), mode: 'production', eligible: false }, false],
      [{ store: unreadable, mode: 'production', defaultChoice: 'granted' }, false],
    ];
    for (const [request, expected] of cases) {
      expect(createUsageStatisticsCollectionPreference(request).read()).toBe(expected);
      expect(createUsageStatistics({ ...request, sinks: [] }).requested()).toBe(expected);
    }
  });

  it('reads the store at each call and leaves the store to the helper', () => {
    const store = memoryStore();
    const preference = createUsageStatisticsCollectionPreference({ store, mode: 'production' });
    expect(preference.read()).toBe(false);
    preference.write(true);
    expect(store.value()).toBeUndefined();
    store.write('granted');
    expect(preference.read()).toBe(true);
  });
});
