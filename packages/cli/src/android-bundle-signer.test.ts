import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { inspectAndroidBundleSigner } from './android-bundle-signer.js';
import { inspectionOutputExcerpt, resolveJdkTool } from './jdk-tools.js';
import { createSignedAabFixture } from '../test/signed-aab-fixture.js';

const fixture = mkdtempSync(path.join(tmpdir(), 'mpgd-aab-signer-test-'));
const executable = (name: string): string => process.platform === 'win32' ? `${name}.exe` : name;
// What mise prints when its shim runs in a checkout with an untrusted config.
const miseTrustError = 'mise ERROR Config files in /tmp/mpgd-release-1/.mise.toml are not trusted.';

const rejection = async (inspection: Promise<unknown>): Promise<string> => {
  try {
    await inspection;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  assert.fail('Expected the inspection to reject.');
};

try {
  // A JDK tool comes from JAVA_HOME/bin when that file exists, else from PATH.
  const jdk = path.join(fixture, 'jdk');
  mkdirSync(path.join(jdk, 'bin'), { recursive: true });
  const jdkKeytool = path.join(jdk, 'bin', executable('keytool'));
  writeFileSync(jdkKeytool, '');
  mkdirSync(path.join(jdk, 'bin', executable('java')));
  assert.equal(resolveJdkTool('keytool', { JAVA_HOME: jdk }), jdkKeytool);
  assert.equal(resolveJdkTool('keytool', { JAVA_HOME: ` ${jdk} ` }), jdkKeytool);
  assert.equal(resolveJdkTool('jarsigner', { JAVA_HOME: jdk }), 'jarsigner');
  assert.equal(resolveJdkTool('java', { JAVA_HOME: jdk }), 'java');
  assert.equal(resolveJdkTool('keytool', { JAVA_HOME: ' ' }), 'keytool');
  assert.equal(resolveJdkTool('keytool', {}), 'keytool');

  // The excerpt is a bounded, redacted tail without terminal control bytes.
  assert.equal(inspectionOutputExcerpt(' \n\n', {}), '');
  assert.equal(
    inspectionOutputExcerpt('first\r\n\u001B[1;31msecond\u001B[0m\u0007\n', {}),
    '  first\n  second',
  );
  const secret = 'fixture-store-password-value';
  const excerpt = inspectionOutputExcerpt(
    [...Array.from({ length: 40 }, (_, index) => `line ${index}`), `near ${secret}`].join('\n'),
    { MPGD_ANDROID_SIGNING_STORE_PASSWORD: secret },
  );
  assert.equal(excerpt.split('\n').length, 12);
  assert.match(excerpt, /^ {2}line 29\n[\s\S]* {2}near \[REDACTED\]$/u);
  // OSC (window title) and two-byte escapes leave no printable payload behind.
  assert.equal(inspectionOutputExcerpt('\u001B]0;title\u0007done \u001B(Bok\n', {}), '  done ok');
  // A value split by escape sequences is whole once they are stripped.
  assert.equal(
    inspectionOutputExcerpt(`near fixture-\u001B[1mstore\u0007-password-value\n`, {
      MPGD_ANDROID_SIGNING_STORE_PASSWORD: secret,
    }),
    '  near [REDACTED]',
  );
  assert.ok(inspectionOutputExcerpt('y'.repeat(5_000), {}).length <= 803);

  if (process.platform !== 'win32') {
    const shim = (file: string, body: string): void => {
      writeFileSync(file, `#!/bin/sh\n${body}\n`);
      chmodSync(file, 0o755);
    };
    const emptyPath = path.join(fixture, 'empty-path');
    mkdirSync(emptyPath);
    const fakeJdk = path.join(fixture, 'fake-jdk');
    mkdirSync(path.join(fakeJdk, 'bin'), { recursive: true });
    const fakeJarsigner = path.join(fakeJdk, 'bin', 'jarsigner');
    const fakeKeytool = path.join(fakeJdk, 'bin', 'keytool');
    const bundle = path.join(fixture, 'any.aab');

    // A failing JDK tool is reported with its path, status and output, and the
    // credential-named values the caller holds are neither passed nor echoed.
    shim(
      fakeJarsigner,
      [
        `echo '${miseTrustError}' >&2`,
        'echo "store=${MPGD_ANDROID_SIGNING_STORE_PASSWORD:-absent}" >&2',
        `echo 'echoed ${secret}' >&2`,
        'exit 1',
      ].join('\n'),
    );
    const jarsignerFailure = await rejection(
      inspectAndroidBundleSigner(bundle, {
        environment: {
          PATH: emptyPath,
          JAVA_HOME: fakeJdk,
          MPGD_ANDROID_SIGNING_STORE_PASSWORD: secret,
        },
      }),
    );
    assert.equal(
      jarsignerFailure,
      [
        'jarsigner did not verify the Android App Bundle. '
        + `${fakeJarsigner} exited with status 1.`,
        'Last output lines:',
        `  ${miseTrustError}`,
        '  store=absent',
        '  echoed [REDACTED]',
      ].join('\n'),
    );

    shim(fakeJarsigner, 'echo "jar verified."');
    shim(fakeKeytool, `echo '${miseTrustError}' >&2\nexit 2`);
    const keytoolFailure = await rejection(
      inspectAndroidBundleSigner(bundle, {
        environment: { PATH: emptyPath, JAVA_HOME: fakeJdk },
      }),
    );
    assert.match(keytoolFailure, /^keytool did not read the Android App Bundle signer\. /u);
    assert.match(keytoolFailure, /exited with status 2\.\nLast output lines:\n {2}mise ERROR/u);
    // Output cut at the capture limit drops a credential value it ends inside.
    shim(
      fakeKeytool,
      `head -c ${4 * 1024 * 1024 - 5} /dev/zero | tr '\\0' x\nprintf '%s' '${secret}'\nexit 1`,
    );
    const truncatedFailure = await rejection(
      inspectAndroidBundleSigner(bundle, {
        environment: {
          PATH: `/usr/bin${path.delimiter}/bin`,
          JAVA_HOME: fakeJdk,
          MPGD_ANDROID_SIGNING_STORE_PASSWORD: secret,
        },
      }),
    );
    assert.match(truncatedFailure, /x\n {2}\[output truncated\]$/u);
    assert.ok(!truncatedFailure.includes(secret.slice(0, 5)));
    // Output cut at the capture limit is a tool problem, not a failed signature.
    shim(fakeJarsigner, `head -c ${5 * 1024 * 1024} /dev/zero | tr '\\0' x\necho 'jar verified.'`);
    assert.equal(
      await rejection(
        inspectAndroidBundleSigner(bundle, {
          environment: { PATH: `/usr/bin${path.delimiter}/bin`, JAVA_HOME: fakeJdk },
        }),
      ),
      'jarsigner printed more than 4 MiB while verifying the Android App Bundle, '
      + 'so its verdict was not read.',
    );
    shim(fakeJarsigner, 'echo "jar verified."');
    // A tool killed by a signal has no exit status to report.
    shim(fakeKeytool, 'kill -9 $$');
    assert.equal(
      await rejection(
        inspectAndroidBundleSigner(bundle, {
          environment: { PATH: emptyPath, JAVA_HOME: fakeJdk },
        }),
      ),
      'keytool did not read the Android App Bundle signer. '
      + `${fakeKeytool} stopped without an exit status.\nIt printed no output.`,
    );

    const missingTool = await rejection(
      inspectAndroidBundleSigner(bundle, {
        environment: { PATH: emptyPath },
      }),
    );
    assert.match(
      missingTool,
      /^jarsigner did not verify the Android App Bundle\. jarsigner \(from PATH\) could not start\.\nJAVA_HOME is not set, so jarsigner came from PATH;/u,
    );

    // The incident: a version-manager shim earlier on PATH that refuses to
    // run. JAVA_HOME's JDK still verifies a genuinely signed bundle.
    const realJdk = findRealJdk();
    if (realJdk === undefined) {
      // CI images ship a JDK, so this regression case must not skip there.
      assert.notEqual(process.env.CI, 'true', 'CI must provide a JDK for the signer cases.');
      console.info('Skipped the real JDK signer cases: no JDK in JAVA_HOME or behind PATH.');
    } else {
      const signed = path.join(fixture, 'signed.aab');
      createSignedAabFixture(signed, realJdk);
      const shims = path.join(fixture, 'shims');
      mkdirSync(shims);
      for (const tool of ['jarsigner', 'keytool']) {
        shim(path.join(shims, tool), `echo '${miseTrustError}' >&2\nexit 1`);
      }
      const shimmedPath = `${shims}${path.delimiter}${process.env.PATH ?? ''}`;
      const signer = await inspectAndroidBundleSigner(signed, {
        environment: { PATH: shimmedPath, JAVA_HOME: realJdk },
      });
      assert.match(signer, /^[0-9a-f]{64}$/u);
      assert.match(
        await rejection(inspectAndroidBundleSigner(signed, { environment: { PATH: shimmedPath } })),
        /jarsigner \(from PATH\) exited with status 1\.\n[\s\S]*are not trusted\.$/u,
      );

      // A completed check keeps the strict verdict for an unsigned bundle.
      const payload = path.join(fixture, 'payload');
      mkdirSync(payload);
      writeFileSync(path.join(payload, 'payload.txt'), 'unsigned payload');
      const unsigned = path.join(fixture, 'unsigned.aab');
      const jar = spawnSync(
        path.join(realJdk, 'bin', executable('jar')),
        ['--create', '--file', unsigned, '-C', payload, 'payload.txt'],
        { encoding: 'utf8' },
      );
      assert.equal(jar.status, 0, jar.stderr);
      assert.equal(
        await rejection(inspectAndroidBundleSigner(unsigned, {
          environment: { PATH: shimmedPath, JAVA_HOME: realJdk },
        })),
        'Android App Bundle JAR signature verification failed.',
      );
    }
  }
  console.info('Android bundle signer inspection passed.');
} finally {
  rmSync(fixture, { recursive: true, force: true });
}

/** JAVA_HOME, or the JDK that a non-shim `jarsigner` on PATH links into. */
function findRealJdk(): string | undefined {
  const candidates = [process.env.JAVA_HOME?.trim() ?? ''];
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    const jarsigner = path.join(directory, executable('jarsigner'));
    if (directory !== '' && existsSync(jarsigner)) {
      candidates.push(path.dirname(path.dirname(realpathSync(jarsigner))));
    }
  }
  // Ask each candidate's java where its JDK lives: a launcher stub (macOS
  // /usr/bin) hands off to another home, and a shim resolves to no JDK at all.
  for (const candidate of candidates.filter((home) => home !== '')) {
    const probe = spawnSync(
      path.join(candidate, 'bin', executable('java')),
      ['-XshowSettings:properties', '-version'],
      { encoding: 'utf8', timeout: 30_000 },
    );
    const home = /^\s*java\.home = (.+)$/mu.exec(probe.stderr ?? '')?.[1]?.trim();
    if (probe.status === 0 && home !== undefined
      && path.isAbsolute(resolveJdkTool('jarsigner', { JAVA_HOME: home }))
      && path.isAbsolute(resolveJdkTool('keytool', { JAVA_HOME: home }))) {
      return home;
    }
  }
  return undefined;
}
