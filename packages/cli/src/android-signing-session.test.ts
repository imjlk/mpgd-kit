import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  prepareAndroidUploadSigningSession,
  withAndroidUploadSigningSession,
} from './android-signing-session.js';

const fixture = mkdtempSync(path.join(tmpdir(), 'mpgd-android-signing-test-'));
const sessions = path.join(fixture, 'sessions');
const keystore = path.join(fixture, 'upload.jks');
const pkcs12Keystore = path.join(fixture, 'upload.p12');
const storePassword = 'throwaway-store-password';
const keyPassword = 'throwaway-key-password';
const keyAlias = 'mpgd-upload';

function keytool(args: readonly string[]): string {
  const result = spawnSync('keytool', [...args], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

try {
  mkdirSync(sessions);
  keytool([
    '-genkeypair',
    '-noprompt',
    '-alias',
    keyAlias,
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '30',
    '-dname',
    'CN=mpgd-test,O=mpgd,C=US',
    '-keystore',
    keystore,
    '-storetype',
    'JKS',
    '-storepass',
    storePassword,
    '-keypass',
    keyPassword,
  ]);
  const description = keytool([
    '-J-Duser.language=en',
    '-list',
    '-v',
    '-keystore',
    keystore,
    '-alias',
    keyAlias,
    '-storepass',
    storePassword,
  ]);
  const fingerprint = /\bSHA256:\s*((?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2})/u
    .exec(description)?.[1]?.replace(/:/gu, '').toUpperCase();
  assert.match(fingerprint ?? '', /^[0-9A-F]{64}$/u);
  const input = {
    keystoreFile: keystore,
    storePassword,
    keyPassword,
    keyAlias,
    expectedCertSha256: fingerprint ?? '',
    temporaryParent: sessions,
    environment: { ...process.env, MPGD_API_TOKEN: 'A' },
  };
  const prepared = await prepareAndroidUploadSigningSession(input);
  assert.equal(existsSync(prepared.temporaryKeystore), true);
  assert.equal(prepared.environment.MPGD_ANDROID_UPLOAD_CERT_SHA256, fingerprint);
  assert.equal(prepared.environment.MPGD_ANDROID_SIGNING_INIT_SCRIPT, prepared.gradleInitScript);
  const script = readFileSync(prepared.gradleInitScript, 'utf8');
  assert.match(script, /mpgdUpload/u);
  assert.doesNotMatch(script, /throwaway-/u);
  if (process.platform !== 'win32') {
    assert.equal(statSync(prepared.temporaryKeystore).mode & 0o777, 0o600);
    assert.equal(statSync(path.dirname(prepared.temporaryKeystore)).mode & 0o777, 0o700);
  }
  if (process.env.MPGD_TEST_ANDROID_GRADLE_SIGNING === '1'
    || process.env.MPGD_TEST_ANDROID_GRADLE_SIGNING === 'bundle') {
    const androidProject = path.resolve('apps/mobile-capacitor/android');
    const buildBundle = process.env.MPGD_TEST_ANDROID_GRADLE_SIGNING === 'bundle';
    const gradle = spawnSync(
      process.platform === 'win32' ? 'gradlew.bat' : './gradlew',
      [
        buildBundle ? ':app:bundleRelease' : 'help',
        '--no-daemon',
        '--init-script',
        prepared.gradleInitScript,
      ],
      {
        cwd: androidProject,
        env: prepared.environment,
        encoding: 'utf8',
        timeout: 180_000,
      },
    );
    assert.equal(gradle.status, 0, `${gradle.stdout}\n${gradle.stderr}`);
    if (buildBundle) {
      const bundle = path.join(androidProject, 'app/build/outputs/bundle/release/app-release.aab');
      assert.equal(existsSync(bundle), true);
      const signed = spawnSync('jarsigner', ['-verify', '-verbose', bundle], {
        encoding: 'utf8',
        timeout: 30_000,
      });
      assert.equal(signed.status, 0, `${signed.stdout}\n${signed.stderr}`);
      assert.match(signed.stdout, /jar verified\./u);
      const certificate = keytool(['-J-Duser.language=en', '-printcert', '-jarfile', bundle]);
      const signer = /\bSHA256:\s*((?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2})/u
        .exec(certificate)?.[1]?.replace(/:/gu, '').toUpperCase();
      assert.equal(signer, fingerprint);
    }
  }
  prepared.dispose();
  assert.deepEqual(readdirSync(sessions), []);

  await assert.rejects(
    prepareAndroidUploadSigningSession({ ...input, storePassword: 'wrong-store-password' }),
  );
  assert.deepEqual(readdirSync(sessions), []);
  await assert.rejects(
    prepareAndroidUploadSigningSession({ ...input, keyPassword: 'wrong-key-password' }),
  );
  assert.deepEqual(readdirSync(sessions), []);
  keytool([
    '-genkeypair',
    '-noprompt',
    '-alias',
    keyAlias,
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '30',
    '-dname',
    'CN=mpgd-pkcs12-test,O=mpgd,C=US',
    '-keystore',
    pkcs12Keystore,
    '-storetype',
    'PKCS12',
    '-storepass',
    storePassword,
    '-keypass',
    storePassword,
  ]);
  const pkcs12Description = keytool([
    '-J-Duser.language=en',
    '-list',
    '-v',
    '-keystore',
    pkcs12Keystore,
    '-alias',
    keyAlias,
    '-storepass',
    storePassword,
  ]);
  const pkcs12Fingerprint = /\bSHA256:\s*((?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2})/u
    .exec(pkcs12Description)?.[1]?.replace(/:/gu, '').toUpperCase();
  assert.match(pkcs12Fingerprint ?? '', /^[0-9A-F]{64}$/u);
  const pkcs12Input = {
    ...input,
    keystoreFile: pkcs12Keystore,
    keyPassword: storePassword,
    expectedCertSha256: pkcs12Fingerprint ?? '',
  };
  const pkcs12Session = await prepareAndroidUploadSigningSession(pkcs12Input);
  pkcs12Session.dispose();
  await assert.rejects(
    prepareAndroidUploadSigningSession({ ...pkcs12Input, keyPassword: 'wrong-key-password' }),
    /PKCS12 upload signing requires/u,
  );
  assert.deepEqual(readdirSync(sessions), []);
  await assert.rejects(
    prepareAndroidUploadSigningSession({
      ...input,
      expectedCertSha256: 'F'.repeat(64),
    }),
    /certificate does not match/u,
  );
  assert.deepEqual(readdirSync(sessions), []);
  await assert.rejects(
    prepareAndroidUploadSigningSession({ ...input, keyAlias: 'wrong-alias' }),
    /^Error: keytool did not read the Android upload key certificate\. .*keytool.* exited with status 1\./u,
  );
  assert.deepEqual(readdirSync(sessions), []);
  // A keytool that cannot start is named, with where it was looked up.
  const emptyPath = path.join(fixture, 'empty-path');
  mkdirSync(emptyPath);
  await assert.rejects(
    prepareAndroidUploadSigningSession({ ...input, environment: { PATH: emptyPath } }),
    /^Error: keytool did not read the Android upload key certificate\. keytool \(from PATH\) could not start\.\nJAVA_HOME is not set/u,
  );
  assert.deepEqual(readdirSync(sessions), []);
  const normalized = await prepareAndroidUploadSigningSession({
    ...input,
    keyAlias: ` ${keyAlias} `,
    environment: { ...process.env, JAVA_HOME: ' ' },
  });
  assert.equal(normalized.environment.MPGD_ANDROID_SIGNING_KEY_ALIAS, keyAlias);
  normalized.dispose();
  assert.deepEqual(readdirSync(sessions), []);
  await assert.rejects(
    prepareAndroidUploadSigningSession({
      ...input,
      keystoreFile: path.join(fixture, 'missing.jks'),
    }),
    /keystore is missing or unreadable/u,
  );
  assert.deepEqual(readdirSync(sessions), []);
  await assert.rejects(
    withAndroidUploadSigningSession(input, async (session) => {
      assert.equal(existsSync(session.temporaryKeystore), true);
      throw new Error('cancelled build');
    }),
    /cancelled build/u,
  );
  assert.deepEqual(readdirSync(sessions), []);
  await assert.rejects(
    withAndroidUploadSigningSession(input, async (session) => {
      const dispose = session.dispose.bind(session);
      session.dispose = () => {
        dispose();
        throw new Error('simulated cleanup failure');
      };
      throw new Error('simulated build failure');
    }),
    (error: unknown) => error instanceof AggregateError
      && error.errors.length === 2
      && String(error.errors[0]).includes('simulated build failure')
      && String(error.errors[1]).includes('simulated cleanup failure'),
  );
  assert.deepEqual(readdirSync(sessions), []);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    prepareAndroidUploadSigningSession({ ...input, signal: controller.signal }),
    /aborted/u,
  );
  assert.deepEqual(readdirSync(sessions), []);
  console.info('Android upload signing session passed with a throwaway JKS key.');
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
