import assert from 'node:assert/strict';

import type { StoreProduct } from '@mpgd/platform/commerce';
import typia from 'typia';

// Runs from every emitted program that uses @ttsc/paths. If a build rewrites
// the aliased import before the checker has resolved it, typia sees `any` and
// writes a validator that accepts every value. Type checks do not notice.
const isStoreProduct = typia.createIs<StoreProduct>();

assert.equal(isStoreProduct({ logicalId: 1 }), false, 'MPGD_ALIAS_VALIDATOR_CANARY');
process.stdout.write('MPGD_ALIAS_VALIDATOR_CANARY_PASSED\n');
