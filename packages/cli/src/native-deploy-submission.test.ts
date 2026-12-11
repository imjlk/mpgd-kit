import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { NativeDeploymentPlan } from './deploy-planning.js';
import {
  assertSettledAndroidReleaseOptions,
  isNativeDeployApproved,
  readRecordedIosBuild,
  submitRecordedNativeTargetWithPorts,
  verifyRecordedReleaseManifest,
  type NativeSubmissionPorts,
} from './native-deploy-submission.js';
import { PlaySubmissionUncertainError } from './play-internal-submission.js';
import { playReleaseRequestDigest, type PlayReleaseRequest } from './play-release-options.js';
import { IosSubmissionUncertainError } from './testflight-submission.js';
import type {
  ImmutableNativeBuildRecord,
  NativeReleaseStatus,
  NativeSubmissionCheckpoint,
} from './release-state.js';

const gameRoot = mkdtempSync(path.join(tmpdir(), 'mpgd-deploy-submit-test-'));
try {
  writeFileSync(path.join(gameRoot, 'android.aab'), 'test Android bytes');
  writeFileSync(path.join(gameRoot, 'ios.ipa'), 'test iOS bytes');
  const digest = 'd'.repeat(64);
  const plan: NativeDeploymentPlan = {
    schemaVersion: 1,
    gameRoot,
    profile: 'beta',
    buildProfile: 'production',
    approval: 'manual',
    targetConfigSha256: digest,
    deployConfigSha256: 'e'.repeat(64),
    targets: [
      { target: 'android', destination: 'play-internal', appId: 'dev.mpgd.test' },
      { target: 'ios', destination: 'testflight', appId: 'dev.mpgd.test', testGroup: 'group-1' },
    ],
  };
  const android = {
    releaseKey: 'beta-01',
    target: 'android',
    buildRunId: 'android-run',
    inspectedAppId: 'dev.mpgd.test',
    artifactLocation: 'android.aab',
    artifactSha256: 'a'.repeat(64),
    deployConfigSha256: plan.deployConfigSha256,
    deploymentProfile: plan.profile,
    deploymentDestination: 'play-internal',
  } as ImmutableNativeBuildRecord;
  const ios = {
    releaseKey: 'beta-01',
    target: 'ios',
    buildRunId: 'ios-run',
    inspectedAppId: 'dev.mpgd.test',
    artifactLocation: 'ios.ipa',
    artifactSha256: 'b'.repeat(64),
    deployConfigSha256: plan.deployConfigSha256,
    deploymentProfile: plan.profile,
    deploymentDestination: 'testflight',
    internalTestGroupId: 'group-1',
  } as ImmutableNativeBuildRecord;
  const manifestBytes = Buffer.from('{"release":"beta-01"}');
  const manifestHash = createHash('sha256').update(manifestBytes).digest('hex');
  const manifestDirectory = path.join(gameRoot, '.mpgd', 'releases', 'beta-01');
  mkdirSync(manifestDirectory, { recursive: true });
  const manifestFile = path.join(manifestDirectory, `android-manifest-${manifestHash}.json`);
  writeFileSync(manifestFile, manifestBytes);
  const manifestRecord = {
    artifactLocation: '.mpgd/releases/beta-01/android-bundle.aab',
    releaseManifestSha256: manifestHash,
    target: 'android' as const,
  };
  verifyRecordedReleaseManifest(gameRoot, manifestRecord);
  writeFileSync(manifestFile, 'substituted manifest');
  assert.throws(
    () => verifyRecordedReleaseManifest(gameRoot, manifestRecord),
    /manifest differs from the immutable build record/u,
  );
  writeFileSync(manifestFile, manifestBytes);
  let checkpoints: NativeReleaseStatus['submissions'] = {};
  let androidCalls = 0;
  let iosCalls = 0;
  let ordinaryAndroidFailure = false;
  let failIosCheckpoint = false;
  let shortenIosInitialLease = false;
  const ports: NativeSubmissionPorts = {
    async readStatus() {
      return {
        plan: {
          gameId: 'game',
          targetConfigDigest: digest,
          targets: { android: {}, ios: {} },
        } as unknown as NativeReleaseStatus['plan'],
        builds: { android, ios },
        submissions: checkpoints,
        stateCommit: 'c'.repeat(40),
      };
    },
    async checkpoint({ checkpoint }) {
      if (failIosCheckpoint && checkpoint.target === 'ios'
        && checkpoint.status !== 'started') {
        throw new Error('release-state push response lost');
      }
      const saved = shortenIosInitialLease && checkpoint.target === 'ios'
        && checkpoint.status === 'started' && checkpoints.ios === undefined
        ? { ...checkpoint, leaseExpiresAt: new Date(Date.now() + 60_000).toISOString() }
        : checkpoint;
      checkpoints = { ...checkpoints, [checkpoint.target]: saved };
      return { checkpoint: saved, stateCommit: 'c'.repeat(40) };
    },
    async reclaim() {
      const current = checkpoints.ios ?? checkpoints.android;
      assert.ok(current);
      const reclaimed = {
        ...current,
        attemptId: 'd'.repeat(32),
        leaseExpiresAt: new Date(Date.now() + 24 * 60_000).toISOString(),
      };
      checkpoints = { ...checkpoints, [current.target]: reclaimed };
      return { checkpoint: reclaimed, stateCommit: 'c'.repeat(40) };
    },
    async releaseLease({ target }) {
      const current = checkpoints[target];
      assert.ok(current);
      const released = { ...current, leaseExpiresAt: new Date(0).toISOString() };
      checkpoints = { ...checkpoints, [target]: released };
      return released;
    },
    async submitAndroid(input) {
      androidCalls += 1;
      if (androidCalls === 1) {
        assert.equal(input.resumeEditId, undefined);
        await input.onEditCreated?.('edit-1');
        if (ordinaryAndroidFailure) {
          throw new Error('bundle listing temporarily failed');
        }
        throw new PlaySubmissionUncertainError('validate', 'edit-1');
      }
      assert.equal(input.resumeEditId, 'edit-1');
      return {
        status: 'committed',
        packageName: 'dev.mpgd.test',
        editId: 'edit-1',
        track: 'internal',
        releaseStatus: 'completed',
        draftAppFallback: false,
        versionCode: 42,
        bundleSha256: android.artifactSha256,
        alreadyCommitted: false,
      };
    },
    async submitIos(input) {
      iosCalls += 1;
      if (iosCalls === 1) {
        assert.equal(input.resumeUploadId, undefined);
        try {
          await input.onUploadCommitted?.('upload-1');
          assert.ok(Date.parse(checkpoints.ios?.leaseExpiresAt ?? '') > Date.now() + 20 * 60_000);
        } catch {
          throw new IosSubmissionUncertainError('upload-1');
        }
      } else {
        assert.equal(input.resumeUploadId, 'upload-1');
        assert.equal(input.resumeArtifactSha256, ios.artifactSha256);
      }
      return {
        status: iosCalls === 1 ? 'processing' : 'testflight-ready',
        appStoreAppId: '123456',
        bundleId: 'dev.mpgd.test',
        marketingVersion: '1.0.0',
        buildNumber: '42',
        internalGroupId: 'group-1',
        uploadId: 'upload-1',
        buildId: 'build-1',
      };
    },
  };
  const androidInput = {
    plan,
    gameId: 'game',
    releaseKey: 'beta-01',
    credential: { target: 'android' as const, serviceAccountFile: '/unused/service-account.json' },
    approved: true,
  };
  writeFileSync(path.join(manifestDirectory, 'android-bundle.aab'), 'restored bundle');
  const guardedPorts: NativeSubmissionPorts = {
    ...ports,
    async readStatus(input) {
      const status = await ports.readStatus(input);
      return {
        ...status,
        builds: { ...status.builds, android: { ...android, ...manifestRecord } },
      };
    },
    async submitAndroid(input) {
      // The signer recheck runs with the deploy's environment, not process.env.
      assert.equal(input.environment?.MPGD_VERIFY_RELEASE_MANIFEST, '1');
      return {
        status: 'committed',
        packageName: 'dev.mpgd.test',
        editId: 'edit-restored',
        track: 'internal',
        releaseStatus: 'completed',
        draftAppFallback: false,
        versionCode: 42,
        bundleSha256: android.artifactSha256,
        alreadyCommitted: false,
      };
    },
  };
  const guardedInput = {
    ...androidInput,
    environment: { MPGD_VERIFY_RELEASE_MANIFEST: '1' },
  };
  writeFileSync(manifestFile, 'substituted manifest');
  await assert.rejects(
    submitRecordedNativeTargetWithPorts(guardedInput, guardedPorts),
    /manifest differs from the immutable build record/u,
  );
  writeFileSync(manifestFile, manifestBytes);
  assert.equal(
    (await submitRecordedNativeTargetWithPorts(guardedInput, guardedPorts)).status,
    'committed',
  );
  checkpoints = {};
  await assert.rejects(
    submitRecordedNativeTargetWithPorts({ ...androidInput, approved: false }, ports),
    /explicit approval/u,
  );
  const changedConfigInput = {
    ...androidInput,
    plan: { ...plan, deployConfigSha256: '0'.repeat(64) },
  };
  const changedConfig = submitRecordedNativeTargetWithPorts(changedConfigInput, ports);
  await assert.rejects(changedConfig, /matching immutable native build record/u);
  const changedProfileInput = {
    ...androidInput,
    plan: { ...plan, profile: 'another-profile' },
  };
  const changedProfile = submitRecordedNativeTargetWithPorts(changedProfileInput, ports);
  await assert.rejects(changedProfile, /matching immutable native build record/u);
  await assert.rejects(
    submitRecordedNativeTargetWithPorts(androidInput, ports),
    (error: unknown) => error instanceof PlaySubmissionUncertainError,
  );
  assert.equal(checkpoints.android?.status, 'unknown');
  assert.equal(checkpoints.android?.remoteEditId, 'edit-1');
  const androidResult = await submitRecordedNativeTargetWithPorts(androidInput, ports);
  assert.equal(androidResult.status, 'committed');
  assert.equal(androidCalls, 2);
  await submitRecordedNativeTargetWithPorts(androidInput, ports);
  assert.equal(androidCalls, 2);
  checkpoints = {};
  await assert.rejects(
    submitRecordedNativeTargetWithPorts(androidInput, {
      ...ports,
      async submitAndroid() {
        throw new Error('temporary edit creation failure');
      },
    }),
    /temporary edit creation failure/u,
  );
  assert.equal(checkpoints.android?.status, 'started');
  assert.equal(checkpoints.android?.remoteEditId, undefined);
  checkpoints = {};
  androidCalls = 0;
  ordinaryAndroidFailure = true;
  await assert.rejects(
    submitRecordedNativeTargetWithPorts(androidInput, ports),
    /bundle listing temporarily failed/u,
  );
  assert.equal(checkpoints.android?.status, 'unknown');
  assert.equal(checkpoints.android?.remoteEditId, 'edit-1');
  await submitRecordedNativeTargetWithPorts(androidInput, ports);
  assert.equal(androidCalls, 2);

  // The unknown submission's edit is gone: a replacement edit reads the live
  // track, which already holds the release, and the record settles as committed.
  const beforeClosedEdit = checkpoints;
  checkpoints = {};
  await assert.rejects(
    submitRecordedNativeTargetWithPorts(androidInput, {
      ...ports,
      async submitAndroid(input) {
        await input.onEditCreated?.('edit-1');
        throw new Error('Only one completed release is allowed.');
      },
    }),
    /Only one completed release/u,
  );
  assert.equal(checkpoints.android?.status, 'unknown');
  const recoveredStatuses: unknown[] = [];
  const recovered = await submitRecordedNativeTargetWithPorts(androidInput, {
    ...ports,
    async submitAndroid(input) {
      assert.equal(input.resumeEditId, 'edit-1');
      await input.onEditCreated?.('edit-2');
      recoveredStatuses.push(checkpoints.android?.status);
      return {
        status: 'committed',
        packageName: 'dev.mpgd.test',
        editId: 'edit-2',
        track: 'internal',
        releaseStatus: 'completed',
        draftAppFallback: false,
        versionCode: 42,
        bundleSha256: android.artifactSha256,
        alreadyCommitted: true,
      };
    },
  });
  assert.deepEqual(recoveredStatuses, ['edit-open']);
  assert.equal(recovered.status, 'committed');
  assert.equal(recovered.remoteEditId, 'edit-2');
  checkpoints = beforeClosedEdit;

  // Google Play release options are bound to the checkpoint that starts with them.
  const savedCheckpoints = checkpoints;
  checkpoints = {};
  const alphaRelease: PlayReleaseRequest = { track: 'alpha', status: 'completed' };
  const receivedReleases: unknown[] = [];
  const optionPorts: NativeSubmissionPorts = {
    ...ports,
    async submitAndroid(input) {
      receivedReleases.push(input.release);
      await input.onEditCreated?.('edit-alpha');
      return {
        status: 'committed',
        packageName: 'dev.mpgd.test',
        editId: 'edit-alpha',
        track: input.release?.track ?? 'internal',
        releaseStatus: 'completed',
        draftAppFallback: false,
        versionCode: 42,
        bundleSha256: android.artifactSha256,
        alreadyCommitted: false,
      };
    },
  };
  const alphaInput = { ...androidInput, androidRelease: alphaRelease };
  const committedAlpha = await submitRecordedNativeTargetWithPorts(alphaInput, optionPorts);
  assert.equal(committedAlpha.status, 'committed');
  assert.equal(committedAlpha.playReleaseSha256, playReleaseRequestDigest(alphaRelease));
  assert.deepEqual(receivedReleases, [alphaRelease]);
  assert.equal(
    (await submitRecordedNativeTargetWithPorts(alphaInput, optionPorts)).status,
    'committed',
  );
  await assert.rejects(
    submitRecordedNativeTargetWithPorts(androidInput, optionPorts),
    /already committed to Google Play with other release options/u,
  );
  checkpoints = {
    android: {
      ...committedAlpha,
      status: 'unknown',
      leaseExpiresAt: new Date(0).toISOString(),
    },
  };
  await assert.rejects(
    submitRecordedNativeTargetWithPorts(
      {
        ...androidInput,
        androidRelease: { track: 'beta', status: 'completed' },
      },
      optionPorts,
    ),
    /started with other Google Play release options/u,
  );
  assert.equal(receivedReleases.length, 1);
  // An attempt refused before it checkpointed a Play edit may change its options.
  const { playReleaseSha256: _alphaDigest, remoteEditId: _alphaEdit, ...alphaStarted } = committedAlpha;
  checkpoints = {
    android: {
      ...alphaStarted,
      status: 'started',
      playReleaseSha256: playReleaseRequestDigest(alphaRelease) ?? '',
      leaseExpiresAt: new Date(0).toISOString(),
    },
  };
  const corrected = await submitRecordedNativeTargetWithPorts(androidInput, optionPorts);
  assert.equal(corrected.status, 'committed');
  assert.equal(corrected.playReleaseSha256, undefined);
  assert.deepEqual(receivedReleases, [alphaRelease, undefined]);
  // An unconfirmed production or staged request is refused before release state is read.
  checkpoints = {};
  let statusReads = 0;
  const countingPorts: NativeSubmissionPorts = {
    ...optionPorts,
    async readStatus(input) {
      statusReads += 1;
      return optionPorts.readStatus(input);
    },
  };
  for (const androidRelease of [
    { track: 'production', status: 'completed' },
    { track: 'beta', status: 'inProgress', userFraction: 0.1 },
  ] satisfies PlayReleaseRequest[]) {
    await assert.rejects(
      submitRecordedNativeTargetWithPorts({ ...androidInput, androidRelease }, countingPorts),
      /needs --confirm-production/u,
    );
  }
  assert.equal(statusReads, 0);
  assert.deepEqual(checkpoints, {});
  // deploy run skips a committed target; changed Play options must fail there too.
  const { playReleaseSha256: _internalDigest, ...alphaStartedAsInternal } = committedAlpha;
  assertSettledAndroidReleaseOptions(committedAlpha, alphaRelease);
  assertSettledAndroidReleaseOptions(undefined, { track: 'production', status: 'completed' });
  assert.throws(
    () => assertSettledAndroidReleaseOptions(committedAlpha, undefined),
    /already committed to Google Play with other release options/u,
  );
  assert.throws(
    () =>
      assertSettledAndroidReleaseOptions(alphaStartedAsInternal, {
        track: 'production',
        status: 'completed',
      }),
    /already committed to Google Play with other release options/u,
  );
  assertSettledAndroidReleaseOptions(
    { ...committedAlpha, status: 'unknown' },
    { track: 'production', status: 'completed' },
  );
  // A profile's internal-test preapproval never covers another track.
  assert.equal(isNativeDeployApproved({ approval: 'preapproved-internal-test' }, false), true);
  assert.equal(
    isNativeDeployApproved({ approval: 'preapproved-internal-test' }, false, { track: 'internal' }),
    true,
  );
  assert.equal(
    isNativeDeployApproved({ approval: 'preapproved-internal-test' }, false, {
      track: 'production',
    }),
    false,
  );
  assert.equal(isNativeDeployApproved({ approval: 'manual' }, true, { track: 'production' }), true);
  assert.equal(isNativeDeployApproved({ approval: 'manual' }, false), false);
  checkpoints = savedCheckpoints;

  const iosInput = {
    plan,
    gameId: 'game',
    releaseKey: 'beta-01',
    credential: {
      target: 'ios' as const,
      ascBinary: '/unused/asc',
      appStoreAppId: '123456',
      apiKeyId: 'ABCDEFGHIJ',
      apiIssuerId: 'issuer',
      apiPrivateKeyBase64: 'private-key',
    },
    approved: true,
  };
  const changedGroupPlan = {
    ...plan,
    targets: plan.targets.map((entry) => {
      return entry.target === 'ios' ? { ...entry, testGroup: 'different-group' } : entry;
    }),
  };
  const changedGroupInput = { ...iosInput, plan: changedGroupPlan };
  const changedGroup = submitRecordedNativeTargetWithPorts(changedGroupInput, ports);
  await assert.rejects(changedGroup, /matching immutable native build record/u);
  shortenIosInitialLease = true;
  const processing = await submitRecordedNativeTargetWithPorts(iosInput, ports);
  shortenIosInitialLease = false;
  assert.equal(processing.status, 'processing');
  const ready = await submitRecordedNativeTargetWithPorts(iosInput, ports);
  assert.equal(ready.status, 'testflight-ready');
  await submitRecordedNativeTargetWithPorts(iosInput, ports);
  assert.equal(iosCalls, 2);
  checkpoints = {
    ios: {
      ...processing,
      status: 'action-required',
      leaseExpiresAt: new Date(0).toISOString(),
    },
  };
  const clearedAction = await submitRecordedNativeTargetWithPorts(iosInput, ports);
  assert.equal(clearedAction.status, 'testflight-ready');
  const { remoteUploadId: unusedUploadId, ...withoutUpload } = processing;
  void unusedUploadId;
  checkpoints = {
    ios: {
      ...withoutUpload,
      status: 'unknown',
      remoteBuildId: 'build-1',
      leaseExpiresAt: new Date(0).toISOString(),
    },
  };
  const buildOnly = await submitRecordedNativeTargetWithPorts(iosInput, {
    ...ports,
    async submitIos(input) {
      assert.equal(input.resumeBuildId, 'build-1');
      assert.equal(input.resumeUploadId, undefined);
      return {
        status: 'testflight-ready',
        appStoreAppId: '123456',
        bundleId: 'dev.mpgd.test',
        marketingVersion: '1.0.0',
        buildNumber: '42',
        internalGroupId: 'group-1',
        buildId: 'build-1',
      };
    },
  });
  assert.equal(buildOnly.status, 'testflight-ready');
  checkpoints = {};
  await assert.rejects(
    submitRecordedNativeTargetWithPorts(iosInput, {
      ...ports,
      async submitIos() {
        throw new Error('temporary app lookup outage');
      },
    }),
    /temporary app lookup outage/u,
  );
  assert.equal(checkpoints.ios?.status, 'started');
  assert.equal(checkpoints.ios?.remoteUploadId, undefined);
  const retriedPreUpload = await submitRecordedNativeTargetWithPorts(iosInput, {
    ...ports,
    async submitIos() {
      return {
        status: 'testflight-ready',
        appStoreAppId: '123456',
        bundleId: 'dev.mpgd.test',
        marketingVersion: '1.0.0',
        buildNumber: '42',
        internalGroupId: 'group-1',
        uploadId: 'upload-retry',
        buildId: 'build-retry',
      };
    },
  });
  assert.equal(retriedPreUpload.status, 'testflight-ready');
  checkpoints = {};
  iosCalls = 0;
  failIosCheckpoint = true;
  await assert.rejects(
    submitRecordedNativeTargetWithPorts(iosInput, ports),
    (error: unknown) => error instanceof AggregateError
      && error.message.includes('upload upload-1')
      && error.errors[0] instanceof IosSubmissionUncertainError,
  );
  // `mpgd deploy testflight` reads the recorded build without its IPA.
  const recordedIos = {
    ...ios,
    artifactLocation: 'missing.ipa',
    platformVersion: { marketingVersion: '1.4.0', buildNumber: 42 },
  };
  const recordedStatus = async (): Promise<NativeReleaseStatus> => ({
    ...(await ports.readStatus({ gameRoot, gameId: 'game', releaseKey: 'beta-01' })),
    builds: { android, ios: recordedIos as ImmutableNativeBuildRecord },
    submissions: { ios: { remoteBuildId: 'build-1' } as NativeSubmissionCheckpoint },
  });
  assert.deepEqual(
    await readRecordedIosBuild({ plan, gameId: 'game', releaseKey: 'beta-01' }, recordedStatus),
    { bundleId: 'dev.mpgd.test', marketingVersion: '1.4.0', buildNumber: '42', buildId: 'build-1' },
  );
  await assert.rejects(
    readRecordedIosBuild({ plan, gameId: 'other-game', releaseKey: 'beta-01' }, recordedStatus),
    /differs from the reserved release/u,
  );
  console.info('Resumable recorded native submissions passed.');
} finally {
  rmSync(gameRoot, { recursive: true, force: true });
}
