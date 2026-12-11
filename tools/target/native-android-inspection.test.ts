import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  inspectSignedAndroidBundle,
  type NativeInspectionCommandResult,
  type NativeInspectionCommandRunner,
} from './native-android-inspection';

const root = mkdtempSync(path.join(tmpdir(), 'mpgd-aab-inspection-'));
const bundle = path.join(root, 'game.aab');
const calls: { readonly command: string; readonly args: readonly string[] }[] = [];
const signerFingerprint = 'A1'.repeat(32);
const executable = (name: string): string => process.platform === 'win32' ? `${name}.exe` : name;
// What mise prints when its shim runs in a checkout with an untrusted config.
const miseTrustError = [
  'mise ERROR error parsing config file: /tmp/mpgd-release-1/.mise.toml',
  'mise ERROR Config files in /tmp/mpgd-release-1/.mise.toml are not trusted.',
  'Trust them with `mise trust`. See https://mise.jdx.dev/cli/trust.html for more information.',
].join('\n');

try {
  writeFileSync(bundle, 'fixture');
  const runner: NativeInspectionCommandRunner = {
    run(command, args) {
      calls.push({ command, args: [...args] });
      const tool = path.basename(command, path.extname(command));
      if (tool === 'jarsigner') {
        return { status: 0, stdout: 'jar verified.\n', stderr: '' };
      }
      if (tool === 'keytool') {
        return {
          status: 0,
          stdout: `Signer #1:\nSHA256: ${signerFingerprint.match(/../gu)?.join(':')}\n`,
          stderr: '',
        };
      }
      if (command === 'unzip') {
        return { status: 0, stdout: '{"server":{"androidScheme":"https"}}', stderr: '' };
      }
      const xpath = args.find((argument) => argument.startsWith('--xpath='));
      const value = xpath?.endsWith('@package')
        ? 'dev.example.game'
        : xpath?.endsWith('@android:versionCode')
          ? '42'
          : '1.4.0';
      return { status: 0, stdout: `${value}\n`, stderr: '' };
    },
  };
  const expected = {
    bundle,
    expectedPackageId: 'dev.example.game',
    expectedVersionCode: '42',
    expectedVersionName: '1.4.0',
    expectedSignerSha256: signerFingerprint,
    // No JAVA_HOME: each JDK tool resolves to its bare name on PATH.
    environment: {},
  };
  assert.deepEqual(inspectSignedAndroidBundle({ ...expected, runner }), {
    packageId: 'dev.example.game',
    versionCode: '42',
    versionName: '1.4.0',
    signed: true,
  });
  assert.equal(calls.length, 6);
  assert.deepEqual(
    calls.slice(0, 3).map((call) => call.command),
    ['jarsigner', 'keytool', 'bundletool'],
  );
  assert.throws(
    () =>
      inspectSignedAndroidBundle({
        ...expected,
        expectedSignerSha256: 'B2'.repeat(32),
        runner,
      }),
    /signer does not match/u,
  );
  assert.throws(
    () =>
      inspectSignedAndroidBundle({
        ...expected,
        expectedSignerSha256: '',
        runner,
      }),
    /fingerprint is missing or invalid/u,
  );
  assert.throws(
    () =>
      inspectSignedAndroidBundle({
        ...expected,
        expectedVersionCode: '43',
        runner,
      }),
    /versionCode does not match/u,
  );
  assert.throws(
    () =>
      inspectSignedAndroidBundle({
        ...expected,
        expectedPackageId: 'dev.example.wrong',
        runner,
      }),
    /packageId does not match/u,
  );
  assert.throws(
    () =>
      inspectSignedAndroidBundle({
        ...expected,
        runner: { run: () => ({ status: 0, stdout: 'jar is unsigned.', stderr: '' }) },
      }),
    /not verifiably signed/u,
  );
  assert.throws(
    () => inspectSignedAndroidBundle({
      ...expected,
      runner: {
        run(command, args) {
          if (command === 'unzip') {
            return { status: 0, stdout: '{"server":{"url":"http://localhost:5173"}}', stderr: '' };
          }
          return runner.run(command, args);
        },
      },
    }),
    /live-reload bridge/u,
  );
  assert.throws(
    () =>
      inspectSignedAndroidBundle({
        ...expected,
        runner: {
          run(command, args) {
            if (command === 'unzip') {
              return {
                status: 0,
                stdout: '{"android":{"webContentsDebuggingEnabled":true}}',
                stderr: '',
              };
            }
            return runner.run(command, args);
          },
        },
      }),
    /enables WebView debugging/u,
  );
  // JAVA_HOME's own tools run when present, so a PATH shim cannot intercept them.
  const jdk = path.join(root, 'jdk');
  mkdirSync(path.join(jdk, 'bin'), { recursive: true });
  for (const name of ['jarsigner', 'keytool', 'java']) {
    writeFileSync(path.join(jdk, 'bin', executable(name)), '');
  }
  const bundletoolJar = path.join(root, 'bundletool.jar');
  writeFileSync(bundletoolJar, 'jar');
  calls.length = 0;
  inspectSignedAndroidBundle({
    ...expected,
    bundletoolJar,
    environment: { JAVA_HOME: `${jdk} ` },
    runner,
  });
  assert.deepEqual(
    calls.slice(0, 3).map((call) => [call.command, ...call.args.slice(0, 2)]),
    [
      [path.join(jdk, 'bin', executable('jarsigner')), '-verify', '-verbose'],
      [path.join(jdk, 'bin', executable('keytool')), '-J-Duser.language=en', '-printcert'],
      [path.join(jdk, 'bin', executable('java')), '-jar', bundletoolJar],
    ],
  );
  // A JAVA_HOME without the tool leaves the lookup to PATH.
  const jre = path.join(root, 'jre');
  mkdirSync(path.join(jre, 'bin'), { recursive: true });
  calls.length = 0;
  inspectSignedAndroidBundle({ ...expected, environment: { JAVA_HOME: jre }, runner });
  assert.deepEqual(
    calls.slice(0, 2).map((call) => call.command),
    ['jarsigner', 'keytool'],
  );

  const failing = (
    tool: string,
    result: NativeInspectionCommandResult,
  ): NativeInspectionCommandRunner => ({
    run(command, args) {
      return path.basename(command, path.extname(command)) === tool
        ? result
        : runner.run(command, args);
    },
  });
  const message = (run: () => unknown): string => {
    try {
      run();
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    assert.fail('Expected the inspection to throw.');
  };

  // A jarsigner that could not run is reported with its exit status and
  // output, not as an unsigned bundle.
  const shimFailure = message(() =>
    inspectSignedAndroidBundle({
      ...expected,
      environment: { JAVA_HOME: jdk },
      runner: failing('jarsigner', { status: 1, stdout: '', stderr: `${miseTrustError}\n` }),
    }),
  );
  assert.match(shimFailure, /^jarsigner did not verify the Android app bundle\./u);
  assert.match(shimFailure, /exited with status 1\./u);
  assert.ok(shimFailure.includes(path.join(jdk, 'bin', executable('jarsigner'))));
  assert.match(shimFailure, /mise\.toml are not trusted\./u);
  assert.doesNotMatch(shimFailure, /not verifiably signed/u);
  const pathFailure = message(() =>
    inspectSignedAndroidBundle({
      ...expected,
      runner: failing('jarsigner', { status: 1, stdout: '', stderr: miseTrustError }),
    }),
  );
  assert.match(pathFailure, /jarsigner \(from PATH\) exited with status 1\./u);
  assert.match(pathFailure, /JAVA_HOME is not set, so jarsigner came from PATH;/u);
  assert.ok(
    message(() =>
      inspectSignedAndroidBundle({
        ...expected,
        environment: { JAVA_HOME: jre },
        runner: failing('jarsigner', { status: 1, stdout: '', stderr: miseTrustError }),
      }),
    ).includes(`JAVA_HOME has no bin/jarsigner file, so jarsigner came from PATH: ${jre}`),
  );
  // jarsigner prints its own errors on stdout; a broken signature exits 1 too.
  assert.match(
    message(() =>
      inspectSignedAndroidBundle({
        ...expected,
        runner: failing('jarsigner', {
          status: 1,
          stdout: 'jarsigner: java.lang.SecurityException: SHA-256 digest error for base/x\n',
          stderr: '',
        }),
      }),
    ),
    /SHA-256 digest error for base\/x/u,
  );
  assert.match(
    message(() =>
      inspectSignedAndroidBundle({
        ...expected,
        runner: failing('jarsigner', { status: null, stdout: '', stderr: '' }),
      }),
    ),
    /stopped without an exit status\.\nJAVA_HOME is not set.*\nIt printed no output\.$/u,
  );
  // A completed check keeps the strict unsigned and expired verdicts.
  for (const stdout of [
    'jar verified.\nThis jar contains unsigned entries which have not been integrity-checked.',
    'jar verified.\nThis jar contains entries whose signer certificate has expired.',
    'no manifest.\n',
  ]) {
    assert.match(
      message(() =>
        inspectSignedAndroidBundle({
          ...expected,
          runner: failing('jarsigner', { status: 0, stdout, stderr: '' }),
        }),
      ),
      /^Android app bundle is not verifiably signed for upload\.$/u,
    );
  }
  const keytoolFailure = message(() =>
    inspectSignedAndroidBundle({
      ...expected,
      runner: failing('keytool', { status: 1, stdout: '', stderr: miseTrustError }),
    }),
  );
  assert.match(keytoolFailure, /^keytool did not read the Android app bundle signer\./u);
  assert.match(keytoolFailure, /are not trusted/u);
  assert.doesNotMatch(keytoolFailure, /does not match/u);
  assert.match(
    message(() =>
      inspectSignedAndroidBundle({
        ...expected,
        runner: failing('bundletool', { status: 127, stdout: '', stderr: 'bundletool: not found' }),
      }),
    ),
    /^Could not inspect Android bundle packageId; .* bundletool \(from PATH\) exited with status 127\.\nLast output lines:\n {2}bundletool: not found$/u,
  );
  // With a configured JAR the failing command is java, so the hint names it.
  assert.equal(
    message(() =>
      inspectSignedAndroidBundle({
        ...expected,
        bundletoolJar,
        environment: { JAVA_HOME: jdk },
        runner: failing('java', { status: 1, stdout: '', stderr: 'Error: Invalid or corrupt jarfile' }),
      }),
    ),
    'Could not inspect Android bundle packageId; check that JAVA_HOME names a JDK with a working '
    + `bin/java. ${path.join(jdk, 'bin', executable('java'))} exited with status 1.\n`
    + 'Last output lines:\n  Error: Invalid or corrupt jarfile',
  );
  // unzip reports how it failed; an empty config keeps its own message.
  assert.equal(
    message(() =>
      inspectSignedAndroidBundle({
        ...expected,
        runner: failing('unzip', {
          status: 11,
          stdout: '',
          stderr: 'caution: filename not matched:  base/assets/capacitor.config.json',
        }),
      }),
    ),
    'Android bundle Capacitor configuration could not be inspected. '
    + 'unzip (from PATH) exited with status 11.\nLast output lines:\n'
    + '  caution: filename not matched:  base/assets/capacitor.config.json',
  );
  assert.equal(
    message(() =>
      inspectSignedAndroidBundle({
        ...expected,
        runner: failing('unzip', { status: 0, stdout: '\n', stderr: '' }),
      }),
    ),
    'Android bundle Capacitor configuration could not be inspected.',
  );

  // The excerpt is a bounded tail with credential values and escapes removed.
  const secret = 'fixture-store-password-value';
  const noisy = message(() => inspectSignedAndroidBundle({
    ...expected,
    environment: { MPGD_ANDROID_SIGNING_STORE_PASSWORD: secret },
    runner: failing('jarsigner', {
      status: 1,
      stdout: Array.from({ length: 500 }, (_, index) => `  s   ${index} base/entry-${index}.pb`)
        .join('\n'),
      stderr: `\u001B[31mwarning\u001B[0m ${'x'.repeat(2_000)}\nfailed near ${secret}\n`,
    }),
  }));
  assert.ok(!noisy.includes(secret));
  assert.match(noisy, /failed near \[REDACTED\]$/u);
  assert.ok(!noisy.includes('\u001B'));
  assert.ok(!noisy.includes('entry-0.pb'));
  assert.ok(noisy.length < 1_200, `excerpt is ${noisy.length} characters`);

  // The default runner reports a tool it cannot start by name.
  assert.throws(
    () =>
      inspectSignedAndroidBundle({
        ...expected,
        environment: { PATH: path.join(root, 'empty-path') },
      }),
    /^Error: Required native inspection command is unavailable: jarsigner \(ENOENT\)\.$/u,
  );
  if (process.platform !== 'win32') {
    // A tool that ran but outgrew the output buffer is not called unavailable.
    const loudJdk = path.join(root, 'loud-jdk');
    mkdirSync(path.join(loudJdk, 'bin'), { recursive: true });
    const loudJarsigner = path.join(loudJdk, 'bin', 'jarsigner');
    writeFileSync(loudJarsigner, '#!/bin/sh\nhead -c 5000000 /dev/zero\n');
    chmodSync(loudJarsigner, 0o755);
    assert.throws(
      () =>
        inspectSignedAndroidBundle({
          ...expected,
          environment: { JAVA_HOME: loudJdk, PATH: '/usr/bin:/bin' },
        }),
      (error: unknown) =>
        error instanceof Error
        && error.message === `Native inspection command ${loudJarsigner} printed more than `
          + `${4 * 1024 * 1024} bytes of output.`,
    );
  }
  console.info('Signed Android app bundle inspection passed.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
