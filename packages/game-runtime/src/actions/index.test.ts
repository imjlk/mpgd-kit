import { describe, expect, it, vi } from 'vitest';

import type {
  GameServicesOperationClient,
  GameServicesPurchaseResult,
  GameServicesRewardedAdResult,
} from '@mpgd/game-services/operations';

import { createGameExecutionController } from '../index.js';
import { createFullScreenPresentationScope } from '../presentation/index.js';
import { createGameUiBridge } from '../ui/index.js';
import {
  createGameActionCoordinator,
  createPurchaseActionController,
  createRewardedAdActionController,
  GameActionExecutionError,
  type PurchaseActionSnapshot,
} from './index.js';

const purchaseInput = { productId: 'gems', source: 'shop', idempotencyKey: 'purchase-1' } as const;
const adInput = { placementId: 'revive', idempotencyKey: 'ad-1' } as const;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function purchaseResult(status: GameServicesPurchaseResult['status']): GameServicesPurchaseResult {
  return { status, purchase: { status: 'cancelled', entitlementIds: [] } };
}
function adResult(status: GameServicesRewardedAdResult['status']): GameServicesRewardedAdResult {
  return { status, reward: { status: 'skipped', rewardGranted: false } };
}
function setup(client: Pick<GameServicesOperationClient, 'purchase' | 'claimRewardedAd'> = {
  purchase: async () => purchaseResult('granted'),
  claimRewardedAd: async () => adResult('granted'),
}, maxRememberedKeys?: number) {
  const execution = createGameExecutionController();
  const errors: unknown[] = [];
  const coordinator = createGameActionCoordinator({
    execution,
    client,
    ...(maxRememberedKeys === undefined ? {} : { maxRememberedKeys }),
    onObserverError: (error) => {
      errors.push(error);
    },
  });
  const purchase = createPurchaseActionController({ coordinator });
  const ad = createRewardedAdActionController({ coordinator });
  return { execution, coordinator, purchase, ad, errors };
}

describe('monetization action ownership', () => {
  it.each(['granted', 'cancelled', 'pending', 'failed', 'rejected'] as const)(
    'preserves purchase %s and owns only its block',
    async (status) => {
      const result = purchaseResult(status);
      const { execution, purchase } = setup({
        purchase: async () => result,
        claimRewardedAd: async () => adResult('skipped'),
      });
      const settings = execution.acquireBlock({
        reason: 'settings',
        channels: ['simulation', 'gameplay-input'],
      });
      const promise = purchase.execute(purchaseInput);
      expect(execution.getSnapshot().blocks).toHaveLength(2);
      expect(await promise).toBe(result);
      expect(purchase.getSnapshot()).toEqual({ kind: 'purchase', operationId: 1, status });
      expect(execution.getSnapshot().blocks).toEqual([settings.info]);
      settings.release();
    },
  );

  it.each(['granted', 'skipped', 'unavailable', 'failed', 'rejected'] as const)(
    'preserves ad %s',
    async (status) => {
      const { execution, ad } = setup({
        purchase: async () => purchaseResult('cancelled'),
        claimRewardedAd: async () => adResult(status),
      });
      await ad.execute(adInput);
      expect(ad.getSnapshot()).toEqual({ kind: 'rewarded-ad', operationId: 1, status });
      expect(execution.getSnapshot().blocks).toHaveLength(0);
    },
  );

  it('shares one exact in-flight Promise across recreated controllers and rejects conflicting/concurrent inputs', async () => {
    const pending = deferred<GameServicesPurchaseResult>();
    const call = vi.fn(() => pending.promise);
    const { execution, coordinator, purchase, ad } = setup({
      purchase: call,
      claimRewardedAd: vi.fn(),
    });
    const first = purchase.execute(purchaseInput);
    expect(purchase.execute(purchaseInput)).toBe(first);
    expect(coordinator.createPurchaseController().execute(purchaseInput)).toBe(first);
    await expect(purchase.execute({ ...purchaseInput, productId: 'different' })).rejects.toMatchObject({ code: 'key-conflict' });
    await expect(purchase.execute({ ...purchaseInput, source: 'event' })).rejects.toMatchObject({ code: 'key-conflict' });
    await expect(ad.execute({ ...adInput, idempotencyKey: purchaseInput.idempotencyKey })).rejects.toMatchObject({ code: 'key-conflict' });
    await expect(ad.execute(adInput)).rejects.toMatchObject({ code: 'busy' });
    expect(call).toHaveBeenCalledTimes(1);
    expect(execution.getSnapshot().blocks).toHaveLength(1);
    pending.resolve(purchaseResult('granted'));
    await first;
    expect(purchase.execute(purchaseInput)).toBe(first);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('uses actual progress without treating platform completion as a grant', async () => {
    const pending = deferred<GameServicesPurchaseResult>();
    const { purchase } = setup({
      purchase: (_input, options) => {
        void options?.onProgress?.({ kind: 'purchase', sequence: 1, phase: 'platform-result', status: 'completed', receipt: 'secret' } as never);
        return pending.promise;
      },
      claimRewardedAd: async () => adResult('skipped'),
    });
    const promise = purchase.execute(purchaseInput);
    expect(purchase.getSnapshot()).toEqual({
      kind: 'purchase',
      status: 'running',
      operationId: 1,
      progress: { kind: 'purchase', sequence: 1, phase: 'platform-result', status: 'completed' },
    });
    expect(Object.isFrozen(purchase.getSnapshot())).toBe(true);
    pending.resolve(purchaseResult('rejected'));
    await promise;
    expect(purchase.getSnapshot().status).toBe('rejected');
  });

  it('falls back to running when a legacy client has no progress support', async () => {
    const pending = deferred<GameServicesPurchaseResult>();
    const { purchase } = setup({
      purchase: () => pending.promise,
      claimRewardedAd: async () => adResult('skipped'),
    });
    const promise = purchase.execute(purchaseInput);
    expect(purchase.getSnapshot()).toEqual({ kind: 'purchase', status: 'running', operationId: 1 });
    pending.resolve(purchaseResult('granted'));
    await promise;
  });

  it('continues validation after scope A closes and never writes its completion into scope B', async () => {
    const pending = deferred<GameServicesPurchaseResult>();
    const { purchase, execution } = setup({
      purchase: () => pending.promise,
      claimRewardedAd: async () => adResult('skipped'),
    });
    const ui = createGameUiBridge<string, never, string>({ initialSnapshot: 'initial' });
    const events: string[] = [];
    const a = ui.createScope();
    const viewA = purchase.bindScope(a, {
      snapshot: (value) => `A:${value.status}`,
      event: () => 'A:done',
    });
    const promise = viewA.execute(purchaseInput);
    a.dispose();
    const b = ui.createScope();
    purchase.bindScope(b, { snapshot: (value) => `B:${value.status}`, event: () => 'B:done' });
    b.setSnapshot('B:idle');
    b.onEvent((value) => {
      events.push(value);
    });
    expect(execution.getSnapshot().blocked.simulation).toBe(true);
    pending.resolve(purchaseResult('granted'));
    await promise;
    expect(ui.getSnapshot()).toBe('B:idle');
    expect(events).toEqual([]);
    expect(purchase.getSnapshot().status).toBe('granted');
    expect(execution.getSnapshot().blocks).toHaveLength(0);
  });

  it('isolates throwing/rejecting listeners and detaches a view before late callbacks', async () => {
    const { purchase, errors } = setup();
    const ui = createGameUiBridge<PurchaseActionSnapshot | undefined, never, string>({
      initialSnapshot: undefined,
    });
    const scope = ui.createScope();
    const view = purchase.bindScope(scope, {
      snapshot: () => {
        throw new Error('projection');
      },
      event: () => 'done',
    });
    purchase.subscribe(() => {
      throw new Error('listener');
    });
    purchase.subscribe(async () => {
      throw new Error('async-listener');
    });
    const detached = vi.fn();
    purchase.subscribe(detached)();
    expect((await view.execute(purchaseInput)).status).toBe('granted');
    await Promise.resolve();
    expect(errors.length).toBeGreaterThanOrEqual(4);
    expect(detached).not.toHaveBeenCalled();
    view.dispose();
    view.dispose();
    await expect(view.execute(purchaseInput)).rejects.toMatchObject({ code: 'disposed' });
  });

  it.each(['pending', 'exception'] as const)(
    'does not re-invoke after %s, even with a new owner/key',
    async (status) => {
      const failure = new Error('provider raw detail');
      const call = vi.fn(async () => {
        if (status === 'exception') {
          throw failure;
        }
        return purchaseResult('pending');
      });
      const { purchase, coordinator, execution } = setup({
        purchase: call,
        claimRewardedAd: async () => adResult('skipped'),
      });
      const promise = purchase.execute(purchaseInput);
      if (status === 'exception') {
        await expect(promise).rejects.toBe(failure);
      } else {
        await promise;
      }
      expect(purchase.getSnapshot().status).toBe(status);
      expect(JSON.stringify(purchase.getSnapshot())).not.toContain('provider');
      expect(execution.getSnapshot().blocks).toHaveLength(0);
      expect(coordinator.getAvailability()).toBe('reconciliation-required');
      expect(coordinator.createPurchaseController().execute(purchaseInput)).toBe(promise);
      await expect(purchase.execute({ ...purchaseInput, idempotencyKey: 'new' })).rejects.toMatchObject({ code: 'reconciliation-required' });
      expect(call).toHaveBeenCalledTimes(1);
    },
  );

  it('bounds key history without evicting conflict protection or replaying old purchases', async () => {
    const { purchase, coordinator } = setup(undefined, 2);
    await purchase.execute(purchaseInput);
    await purchase.execute({ ...purchaseInput, idempotencyKey: '2' });
    expect(coordinator.getAvailability()).toBe('history-full');
    await expect(purchase.execute(purchaseInput)).rejects.toMatchObject({ code: 'already-completed' });
    await expect(purchase.execute({ ...purchaseInput, productId: 'changed' })).rejects.toMatchObject({ code: 'key-conflict' });
    await expect(purchase.execute({ ...purchaseInput, idempotencyKey: '3' })).rejects.toMatchObject({ code: 'history-full' });
  });

  it('owner/coordinator disposal cannot release blocks early or discard a later result', async () => {
    const pending = deferred<GameServicesPurchaseResult>();
    const { purchase, coordinator, execution } = setup({
      purchase: () => pending.promise,
      claimRewardedAd: async () => adResult('skipped'),
    });
    const promise = purchase.execute(purchaseInput);
    purchase.dispose();
    purchase.dispose();
    coordinator.dispose();
    coordinator.dispose();
    expect(execution.getSnapshot().blocks).toHaveLength(1);
    await expect(purchase.execute(purchaseInput)).rejects.toMatchObject({ code: 'disposed' });
    pending.resolve(purchaseResult('granted'));
    await promise;
    expect(purchase.getSnapshot().status).toBe('granted');
    expect(execution.getSnapshot().blocks).toHaveLength(0);
  });

  it('reserves before reentrant observers and checks destruction before invoking the client', async () => {
    const call = vi.fn(async () => purchaseResult('granted'));
    const { purchase, execution } = setup({
      purchase: call,
      claimRewardedAd: async () => adResult('skipped'),
    });
    execution.subscribe(() => {
      execution.destroy();
    });
    await expect(purchase.execute(purchaseInput)).rejects.toMatchObject({ code: 'disposed' });
    expect(call).not.toHaveBeenCalled();
    expect(execution.getSnapshot().status).toBe('destroyed');
  });

  it('handles a new action started by a completion observer without stale overwrite', async () => {
    const second = deferred<GameServicesPurchaseResult>();
    const call = vi.fn().mockResolvedValueOnce(purchaseResult('granted')).mockImplementationOnce(
      () => second.promise,
    );
    const { purchase, execution } = setup({
      purchase: call,
      claimRewardedAd: async () => adResult('skipped'),
    });
    let next: Promise<GameServicesPurchaseResult> | undefined;
    purchase.subscribe((value) => {
      if (value.status === 'granted' && value.operationId === 1) {
        void (next = purchase.execute({ ...purchaseInput, idempotencyKey: '2' }));
      }
    });
    await purchase.execute(purchaseInput);
    expect(purchase.getSnapshot()).toEqual({ kind: 'purchase', status: 'running', operationId: 2 });
    expect(execution.getSnapshot().blocks).toHaveLength(1);
    second.resolve(purchaseResult('cancelled'));
    await next;
    expect(purchase.getSnapshot().status).toBe('cancelled');
    expect(execution.getSnapshot().blocks).toHaveLength(0);
  });
  it('joins safely from token release and does not retain a stale running snapshot', async () => {
    const { purchase, execution, coordinator } = setup();
    const joined = coordinator.createPurchaseController();
    let joinedPromise: Promise<GameServicesPurchaseResult> | undefined;
    execution.subscribe((value) => {
      if (value.blocks.length === 0) {
        void (joinedPromise = joined.execute(purchaseInput));
      }
    });
    const first = purchase.execute(purchaseInput);
    await first;
    expect(joinedPromise).toBe(first);
    expect(joined.getSnapshot().status).toBe('granted');
  });

  it('isolates a throwing view projection accessor without orphaning the reserved flight', async () => {
    const { purchase, execution, errors } = setup();
    const ui = createGameUiBridge<string, never, string>({ initialSnapshot: 'idle' });
    const view = purchase.bindScope(ui.createScope(), {
      snapshot: (value) => value.status,
      get event(): (value: PurchaseActionSnapshot) => string {
        throw new Error('event getter');
      },
    });
    expect((await view.execute(purchaseInput)).status).toBe('granted');
    expect(execution.getSnapshot().blocks).toHaveLength(0);
    expect(errors).toHaveLength(2);
  });

  it('keeps the last completed Promise when a later reservation fails before the client call', async () => {
    const { purchase, coordinator, execution } = setup();
    const first = purchase.execute(purchaseInput);
    await first;
    const aborted = coordinator.createPurchaseController();
    aborted.subscribe(() => aborted.dispose());
    await expect(aborted.execute({ ...purchaseInput, idempotencyKey: 'aborted' })).rejects.toMatchObject({ code: 'disposed' });
    expect(purchase.execute(purchaseInput)).toBe(first);
    expect(coordinator.getAvailability()).toBe('ready');
    expect(execution.getSnapshot().blocks).toHaveLength(0);
    expect(() => aborted.subscribe(() => {})).toThrow('Game action cannot start: disposed');
  });

  it('keeps startup authority with the reserving owner when a reentrant joiner disposes', async () => {
    const call = vi.fn(async () => purchaseResult('granted'));
    const { purchase, coordinator, execution } = setup({
      purchase: call,
      claimRewardedAd: async () => adResult('skipped'),
    });
    const joiner = coordinator.createPurchaseController();
    joiner.subscribe(() => joiner.dispose());
    let joined: Promise<GameServicesPurchaseResult> | undefined;
    purchase.subscribe((value) => {
      if (value.status === 'running') {
        void (joined = joiner.execute(purchaseInput));
      }
    });
    const original = purchase.execute(purchaseInput);
    expect(joined).toBe(original);
    expect((await original).status).toBe('granted');
    expect(call).toHaveBeenCalledTimes(1);
    expect(joiner.getSnapshot().status).toBe('granted');
    expect(execution.getSnapshot().blocks).toHaveLength(0);
  });

  it.each(['owner', 'runtime'] as const)(
    'publishes no business exception when %s disposal prevents invocation',
    async (kind) => {
      const call = vi.fn(async () => purchaseResult('granted'));
      const { purchase, execution } = setup({
        purchase: call,
        claimRewardedAd: async () => adResult('skipped'),
      });
      const ui = createGameUiBridge<string, never, string>({ initialSnapshot: 'idle' });
      const scope = ui.createScope();
      const events = vi.fn();
      scope.onEvent(events);
      const view = purchase.bindScope(scope, {
        snapshot: (value) => value.status,
        event: (value) => value.status,
      });
      if (kind === 'owner') {
        purchase.subscribe(() => purchase.dispose());
      } else {
        execution.subscribe(() => execution.destroy());
      }
      await expect(view.execute(purchaseInput)).rejects.toMatchObject({ code: 'disposed' });
      expect(call).not.toHaveBeenCalled();
      expect(purchase.getSnapshot()).toEqual({ kind: 'purchase', status: 'idle' });
      expect(ui.getSnapshot()).toBe('idle');
      expect(events).not.toHaveBeenCalled();
    },
  );
});

describe('confirmed late rewarded non-grants', () => {
  it('retires only the original rewarded key, retaining deduplication and purchase protection', async () => {
    const client = {
      purchase: vi.fn(async () => purchaseResult('pending')),
      claimRewardedAd: vi.fn(async () => adResult('pending')),
    };
    const { coordinator, ad } = setup(client);
    await ad.execute(adInput);
    const failed: GameServicesRewardedAdResult = {
      status: 'failed',
      reward: { status: 'failed', rewardGranted: false },
    };
    expect(coordinator.confirmRecoveredRewardResult('foreign', failed)).toBe(false);
    expect(coordinator.getAvailability()).toBe('reconciliation-required');
    expect(() => coordinator.confirmRecoveredRewardResult('ad-1', { status: 'granted', reward: { status: 'completed', rewardGranted: false }, ledgerEntryId: 'untrusted-ledger' })).toThrow(
      'invalid-reconciliation',
    );
    expect(coordinator.confirmRecoveredRewardResult('ad-1', failed)).toBe(true);
    expect(coordinator.getAvailability()).toBe('ready');
    await ad.execute(adInput);
    expect(client.claimRewardedAd).toHaveBeenCalledOnce();
    const purchase = coordinator.createPurchaseController();
    await purchase.execute(purchaseInput);
    expect(coordinator.confirmRecoveredRewardResult(purchaseInput.idempotencyKey, failed)).toBe(
      false,
    );
    expect(coordinator.getAvailability()).toBe('reconciliation-required');
  });
  it('remembers a trusted non-grant that arrives before the original caller settles', async () => {
    const waiting = deferred<GameServicesRewardedAdResult>();
    const { coordinator, ad } = setup({
      purchase: async () => purchaseResult('cancelled'),
      claimRewardedAd: async () => waiting.promise,
    });
    const original = ad.execute(adInput);
    expect(coordinator.confirmRecoveredRewardResult('ad-1', { status: 'rejected', reward: { status: 'pending', rewardGranted: false }, claim: { granted: false, disposition: 'rejected', alreadyProcessed: false } })).toBe(
      true,
    );
    waiting.resolve(adResult('pending'));
    await original;
    expect(coordinator.getPendingOperation()).toBeUndefined();
    expect(coordinator.getAvailability()).toBe('ready');
  });
});

describe('availability', () => {
  function withScope(actionBlock?: 'without-presentation' | 'always') {
    const execution = createGameExecutionController();
    const presentation = createFullScreenPresentationScope({ execution });
    const unsubscribed = vi.fn();
    const subscribe = presentation.subscribe;
    const scope = {
      ...presentation,
      subscribe: (listener: Parameters<typeof subscribe>[0]) => {
        const off = subscribe(listener);
        return () => {
          unsubscribed();
          off();
        };
      },
    };
    const purchase = deferred<GameServicesPurchaseResult>();
    const client = { purchase: vi.fn(() => purchase.promise), claimRewardedAd: vi.fn(async () => adResult('granted')) };
    const coordinator = createGameActionCoordinator({
      execution, client, presentation: scope,
      ...(actionBlock === undefined ? {} : { actionBlock }),
    });
    const seen: string[] = [];
    coordinator.subscribeAvailability((value) => {
      seen.push(value);
    });
    return { execution, presentation, scope, coordinator, client, purchase, seen, unsubscribed };
  }

  it('follows any owner of the shared scope without an initial delivery', async () => {
    const { presentation, coordinator, client, seen } = withScope('always');
    expect(seen).toEqual([]);
    const lease = presentation.acquire({ kind: 'purchase', invocationId: 'outside' });
    expect(seen).toEqual(['busy']);
    lease.markStarted();
    lease.markUnknown();
    expect(seen).toEqual(['busy']);
    await expect(coordinator.createPurchaseController().execute(purchaseInput)).rejects.toMatchObject({ code: 'busy' });
    await expect(coordinator.createRewardedAdController().execute(adInput)).rejects.toMatchObject({ code: 'busy' });
    expect(client.purchase).not.toHaveBeenCalled();
    lease.confirmClosed();
    expect(seen).toEqual(['busy', 'ready']);
    expect(coordinator.getAvailability()).toBe('ready');
  });

  it("holds the action's own block with actionBlock 'always' and relies on leases by default", async () => {
    for (const [mode, reasons] of [['always', ['action:purchase']], [undefined, []]] as const) {
      const { execution, coordinator, purchase, seen } = withScope(mode);
      const result = coordinator.createPurchaseController().execute(purchaseInput);
      await Promise.resolve();
      expect(execution.getSnapshot().blocks.map((block) => block.reason)).toEqual(reasons);
      expect(seen).toEqual(['busy']);
      purchase.resolve(purchaseResult('granted'));
      await result;
      expect(execution.getSnapshot().blocks).toHaveLength(0);
      expect(seen).toEqual(['busy', 'ready']);
    }
    const execution = createGameExecutionController();
    expect(() => createGameActionCoordinator({
      execution,
      client: { purchase: vi.fn(), claimRewardedAd: vi.fn() },
      actionBlock: 'never' as never,
    })).toThrow(TypeError);
  });

  it('reports reconciliation and history-full changes', async () => {
    const pending = deferred<GameServicesPurchaseResult>();
    const { coordinator } = setup({ purchase: () => pending.promise, claimRewardedAd: async () => adResult('granted') }, 1);
    const seen: string[] = [];
    coordinator.subscribeAvailability((value) => {
      seen.push(value);
    });
    const result = coordinator.createPurchaseController().execute(purchaseInput);
    pending.resolve(purchaseResult('pending'));
    await result;
    expect(seen).toEqual(['busy', 'reconciliation-required']);
  });

  it('delivers in order to reentrant listeners and ends with disposed', () => {
    const { presentation, coordinator, seen, unsubscribed } = withScope();
    const nested: string[] = [];
    coordinator.subscribeAvailability((value) => {
      if (value === 'busy') {
        coordinator.dispose();
      }
      nested.push(value);
    });
    const late = vi.fn();
    const off = coordinator.subscribeAvailability(late);
    off();
    presentation.acquire({ kind: 'purchase', invocationId: 'outside' });
    expect(seen).toEqual(['busy', 'disposed']);
    expect(nested).toEqual(['busy', 'disposed']);
    expect(late).not.toHaveBeenCalled();
    expect(unsubscribed).toHaveBeenCalledOnce();
    expect(() => coordinator.subscribeAvailability(() => {})).toThrow(GameActionExecutionError);
  });

  it('watches the scope only while someone listens', () => {
    const { presentation, scope, coordinator, seen, unsubscribed } = withScope();
    // withScope's listener is attached; a second one shares the same sources.
    const other = vi.fn();
    const offOther = coordinator.subscribeAvailability(other);
    offOther();
    expect(unsubscribed).not.toHaveBeenCalled();
    const lease = presentation.acquire({ kind: 'purchase', invocationId: 'outside' });
    expect(seen).toEqual(['busy']);
    expect(other).not.toHaveBeenCalled();

    const standalone = createGameActionCoordinator({
      execution: presentation.execution,
      client: { purchase: vi.fn(), claimRewardedAd: vi.fn() },
      presentation: scope,
    });
    const first = vi.fn();
    const offFirst = standalone.subscribeAvailability(first);
    offFirst();
    expect(unsubscribed).toHaveBeenCalledOnce();
    // Nobody listens: the closing lease is not observed, and a new listener
    // starts from the current value without a stale delivery.
    lease.confirmClosed();
    const second = vi.fn();
    standalone.subscribeAvailability(second);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    presentation.acquire({ kind: 'purchase', invocationId: 'again' });
    expect(second).toHaveBeenCalledExactlyOnceWith('busy');
  });

  it('ends with disposed when execution is destroyed and detaches from the scope', () => {
    const { execution, presentation, seen, unsubscribed } = withScope();
    execution.destroy();
    expect(seen).toEqual(['disposed']);
    expect(unsubscribed).toHaveBeenCalledOnce();
    presentation.dispose();
    expect(seen).toEqual(['disposed']);
    expect(() => createGameActionCoordinator({ execution, client: { purchase: vi.fn(), claimRewardedAd: vi.fn() } }).subscribeAvailability(() => {}))
      .toThrow(GameActionExecutionError);
  });
});

describe('coordinated store refusals', () => {
  const busyRefusal: GameServicesPurchaseResult = {
    status: 'failed',
    purchase: { status: 'failed', entitlementIds: [], diagnostic: { code: 'IN_PROGRESS', retryable: true, providerCode: 'PRESENTATION_BUSY' } },
  };
  function withRefusals(
    answers: GameServicesPurchaseResult[],
    refuse: (key: string) => string | undefined,
  ) {
    const listeners = new Set<(
      refusal: { idempotencyKey: string; reason: 'busy' | 'disposed' | 'history-full' },
    ) => void>();
    const purchase = vi.fn(async (input: { readonly idempotencyKey: string }) => {
      const reason = refuse(input.idempotencyKey);
      if (reason !== undefined) {
        for (const listener of [...listeners]) {
          listener({ idempotencyKey: reason === 'other' ? 'someone-else' : input.idempotencyKey, reason: reason === 'other' ? 'busy' : reason as 'busy' | 'disposed' | 'history-full' });
        }
      }
      const answer = answers.shift();
      if (answer === undefined) {
        throw new Error('no answer');
      }
      return answer;
    });
    const coordinator = createGameActionCoordinator({
      execution: createGameExecutionController(),
      client: { purchase, claimRewardedAd: async () => adResult('granted') },
      purchaseRefusals: {
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      },
    });
    return { coordinator, purchase, listeners };
  }

  it('answers busy and keeps the key only for the coordinator refusal of this call', async () => {
    let refuse = true;
    const { coordinator, purchase, listeners } = withRefusals([busyRefusal, purchaseResult('granted')], () => (refuse ? 'busy' : undefined));
    const controller = coordinator.createPurchaseController();
    await expect(controller.execute(purchaseInput)).rejects.toMatchObject({ name: 'GameActionExecutionError', code: 'busy' });
    expect(controller.getSnapshot()).toEqual({ kind: 'purchase', status: 'idle' });
    expect(coordinator.getAvailability()).toBe('ready');
    expect(listeners.size).toBe(0);
    refuse = false;
    await expect(controller.execute(purchaseInput)).resolves.toMatchObject({ status: 'granted' });
    expect(purchase).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['another key', 'other', busyRefusal],
    ['a disposed refusal', 'disposed', busyRefusal],
    ['no refusal', undefined, busyRefusal],
    ['another store code', 'busy', { ...busyRefusal, purchase: { ...busyRefusal.purchase, diagnostic: { code: 'IN_PROGRESS', retryable: true, providerCode: 'PLAY_BILLING_BUSY' } } }],
    ['no store code', 'busy', { ...busyRefusal, purchase: { ...busyRefusal.purchase, diagnostic: { code: 'IN_PROGRESS', retryable: true } } }],
    ['a non-retryable failure', 'busy', { ...busyRefusal, purchase: { ...busyRefusal.purchase, diagnostic: { code: 'IN_PROGRESS', retryable: false, providerCode: 'PRESENTATION_BUSY' } } }],
    ['a cancellation', 'busy', { ...busyRefusal, status: 'cancelled' }],
  ] as const)('keeps a failed result with %s', async (_label, reason, answer) => {
    const { coordinator, purchase } = withRefusals([answer as GameServicesPurchaseResult], () => reason);
    const controller = coordinator.createPurchaseController();
    await expect(controller.execute(purchaseInput)).resolves.toBe(answer);
    await expect(controller.execute(purchaseInput)).resolves.toBe(answer);
    expect(purchase).toHaveBeenCalledOnce();
  });

  it.each([
    ['history-full', 'IN_PROGRESS', 'PRESENTATION_HISTORY_FULL'],
    ['disposed', 'NOT_PREPARED', 'PRESENTATION_DISPOSED'],
  ] as const)('answers a %s refusal with the same code and keeps the key', async (
    reason,
    code,
    providerCode,
  ) => {
    const refusal: GameServicesPurchaseResult = {
      status: 'failed',
      purchase: { status: 'failed', entitlementIds: [], diagnostic: { code, retryable: true, providerCode } },
    };
    let refuse = true;
    const { coordinator, purchase } = withRefusals([refusal, purchaseResult('granted')], () => (refuse ? reason : undefined));
    const controller = coordinator.createPurchaseController();
    await expect(controller.execute(purchaseInput)).rejects.toMatchObject({ name: 'GameActionExecutionError', code: reason });
    expect(controller.getSnapshot()).toEqual({ kind: 'purchase', status: 'idle' });
    refuse = false;
    await expect(controller.execute(purchaseInput)).resolves.toMatchObject({ status: 'granted' });
    expect(purchase).toHaveBeenCalledTimes(2);
  });

  it('keeps a failed result whose refusal shape names another reason than the coordinator did', async () => {
    const historyFull: GameServicesPurchaseResult = {
      status: 'failed',
      purchase: { status: 'failed', entitlementIds: [], diagnostic: { code: 'IN_PROGRESS', retryable: true, providerCode: 'PRESENTATION_HISTORY_FULL' } },
    };
    const { coordinator, purchase } = withRefusals([historyFull], () => 'busy');
    const controller = coordinator.createPurchaseController();
    await expect(controller.execute(purchaseInput)).resolves.toBe(historyFull);
    await expect(controller.execute(purchaseInput)).resolves.toBe(historyFull);
    expect(purchase).toHaveBeenCalledOnce();
  });

  it('reports reconciliation-required before busy, as execute refuses', async () => {
    const execution = createGameExecutionController();
    const presentation = createFullScreenPresentationScope({ execution });
    const coordinator = createGameActionCoordinator({
      execution,
      presentation,
      actionBlock: 'always',
      client: { purchase: async () => purchaseResult('pending'), claimRewardedAd: async () => adResult('granted') },
    });
    await coordinator.createPurchaseController().execute(purchaseInput);
    expect(coordinator.getAvailability()).toBe('reconciliation-required');
    const seen: string[] = [];
    coordinator.subscribeAvailability((value) => {
      seen.push(value);
    });
    const lease = presentation.acquire({ kind: 'purchase', invocationId: 'outside' });
    expect(coordinator.getAvailability()).toBe('reconciliation-required');
    await expect(coordinator.createPurchaseController().execute({ ...purchaseInput, idempotencyKey: 'purchase-2' }))
      .rejects.toMatchObject({ code: 'reconciliation-required' });
    lease.confirmClosed();
    expect(seen).toEqual([]);
  });
});
