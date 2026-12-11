import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Tiny genuinely signed JAR fixture; an AAB is a signed ZIP/JAR container. The
 * tools come from `javaHome/bin` when given, else from PATH.
 */
export function createSignedAabFixture(outputFile: string, javaHome?: string): void {
  const run = (command: string, args: readonly string[]): void =>
    runTool(
      javaHome === undefined ? command : path.join(javaHome, 'bin', executable(command)),
      args,
    );
  const directory = mkdtempSync(path.join(tmpdir(), 'mpgd-aab-sign-fixture-'));
  const password = 'fixture-only-password';
  try {
    const keystore = path.join(directory, 'fixture.p12');
    const unsigned = path.join(directory, 'unsigned.aab');
    writeFileSync(path.join(directory, 'payload.txt'), 'test bundle payload');
    run('keytool', [
      '-genkeypair',
      '-alias',
      'fixture',
      '-keyalg',
      'RSA',
      '-keysize',
      '2048',
      '-validity',
      '2',
      '-dname',
      'CN=mpgd test fixture',
      '-storetype',
      'PKCS12',
      '-keystore',
      keystore,
      '-storepass',
      password,
      '-keypass',
      password,
      '-noprompt',
    ]);
    run('jar', ['--create', '--file', unsigned, '-C', directory, 'payload.txt']);
    run('jarsigner', [
      '-keystore',
      keystore,
      '-storepass',
      password,
      '-keypass',
      password,
      '-signedjar',
      outputFile,
      unsigned,
      'fixture',
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function executable(name: string): string {
  return process.platform === 'win32' ? `${name}.exe` : name;
}

function runTool(command: string, args: readonly string[]): void {
  const result = spawnSync(command, [...args], {
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`Signed AAB fixture ${command} failed: ${result.stderr}`);
  }
}
