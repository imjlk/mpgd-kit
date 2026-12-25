import assert from 'node:assert/strict';

import { isRootRelativeNotificationRoute as throughCatalog } from '@mpgd/catalog';
import { isRootRelativeNotificationRoute } from '@mpgd/platform/notifications';

// @mpgd/catalog exports this function on from @mpgd/platform. The two names are
// one function only when a run reads every workspace package from its sources;
// a run that reads catalog's own import from `dist` loads platform twice.
assert.equal(throughCatalog, isRootRelativeNotificationRoute, 'MPGD_WORKSPACE_SOURCE_CANARY');
process.stdout.write('MPGD_WORKSPACE_SOURCE_CANARY_PASSED\n');
