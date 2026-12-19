import assert from 'node:assert/strict';

import { platformAnalyticsLogTypes } from '@mpgd/platform/analytics';
import {
  createUsageStatistics,
  createUsageStatisticsChoiceStore,
  createUsageStatisticsCollectionPreference,
  isUsageStatisticsProductionMode,
  usageStatisticsChoices,
} from '@mpgd/platform/usage-statistics';

assert.deepEqual(usageStatisticsChoices, ['granted', 'denied']);
assert.equal(isUsageStatisticsProductionMode('production'), true);
assert.equal(isUsageStatisticsProductionMode('staging'), false);

const entries = new Map();
const store = createUsageStatisticsChoiceStore({
  key: 'demo.usageStatistics',
  storage: { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) },
});
let enabled = false;
const sink = {
  getStatus: async () => ({
    provider: 'demo',
    state: 'available',
    logTypes: platformAnalyticsLogTypes,
    collectionEnabled: enabled,
    collectionConfirmed: true,
  }),
  log: async () => enabled,
  setCollectionEnabled: async (next) => {
    enabled = next;
  },
};

const usage = createUsageStatistics({ sinks: [sink], store, mode: 'production' });
assert.equal(usage.gate, 'open');
assert.equal(usage.switchable, true);
assert.equal(usage.choice(), undefined);
await usage.setChoice('granted');
assert.equal(entries.get('demo.usageStatistics'), 'granted');
assert.equal(enabled, true);
assert.equal(await usage.log({ logName: 'demo_play_start', logType: 'event' }), true);
const status = await usage.getStatus();
assert.equal(status.requested, true);
assert.equal(status.confirmed, true);

const staging = createUsageStatistics({ sinks: [sink], store, mode: 'staging' });
assert.equal(staging.gate, 'non-production');
assert.equal(staging.requested(), false);
assert.equal(await staging.log({ logName: 'demo_play_start', logType: 'event' }), false);

assert.equal(createUsageStatisticsCollectionPreference({ store, mode: 'production' }).read(), true);
assert.equal(createUsageStatisticsCollectionPreference({ store, mode: 'staging' }).read(), false);
