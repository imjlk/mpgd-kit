import { statSync } from 'node:fs';
import path from 'node:path';

import {
  redactSecretValues,
  ReleaseProcessError,
  runReleaseProcess,
  sensitiveEnvironmentValues,
  type ReleaseProcessInput,
  type ReleaseProcessResult,
} from './deploy-process.js';

export type JdkToolName = 'jarsigner' | 'java' | 'keytool';

export interface InspectionToolFailure {
  /** The command that ran: a resolved path, or a bare name looked up on PATH. */
  readonly command: string;
  /** How it ended, for example `exited with status 1`. */
  readonly outcome: string;
  /** Its stdout and stderr; only a bounded, redacted tail is reported. */
  readonly output: string;
  /** A JDK tool that ran from PATH gets a JAVA_HOME hint. */
  readonly jdkTool?: boolean;
}

const excerptLineLimit = 12;
const excerptCharacterLimit = 800;
// CSI (colors, cursor moves), OSC (window titles, links) and two-byte escapes.
const ansiEscapePattern =
  /\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)|[ -/]*[0-~])/gu;
const controlCharacterPattern = /(?![\t\n])\p{Cc}/gu;

/**
 * Run a JDK tool from `JAVA_HOME/bin` when that file exists, else by name from
 * PATH. A version-manager shim on PATH can refuse to start in a temporary
 * release checkout (mise does for an untrusted `.mise.toml`) even though
 * JAVA_HOME names a working JDK.
 */
export function resolveJdkTool(
  name: JdkToolName,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const javaHome = environment.JAVA_HOME?.trim();
  if (javaHome === undefined || javaHome === '') {
    return name;
  }
  const candidate = path.resolve(
    javaHome,
    'bin',
    process.platform === 'win32' ? `${name}.exe` : name,
  );
  try {
    return statSync(candidate).isFile() ? candidate : name;
  } catch {
    return name;
  }
}

/**
 * Say that an inspection tool did not finish its check. That is not a verdict
 * on the artifact: the cause may be the tool, a shim in front of it, or the
 * artifact, and the output tail shows which.
 */
export function describeInspectionToolFailure(
  failure: InspectionToolFailure,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const fromPath = !path.isAbsolute(failure.command);
  const lines = [`${failure.command}${fromPath ? ' (from PATH)' : ''} ${failure.outcome}.`];
  if (failure.jdkTool === true && fromPath) {
    const javaHome = environment.JAVA_HOME?.trim();
    lines.push(
      javaHome === undefined || javaHome === ''
        ? `JAVA_HOME is not set, so ${failure.command} came from PATH; set it to a JDK to use that JDK's bin/${failure.command}.`
        : `JAVA_HOME has no bin/${failure.command} file, so ${failure.command} came from PATH: ${javaHome}`,
    );
  }
  const excerpt = inspectionOutputExcerpt(failure.output, environment);
  lines.push(excerpt === '' ? 'It printed no output.' : `Last output lines:\n${excerpt}`);
  return lines.join('\n');
}

/**
 * The last lines of tool output, bounded, with credential-named environment
 * values redacted and terminal control characters removed. JDK tools print
 * their own errors to stdout while shims print to stderr, so callers pass both.
 */
export function inspectionOutputExcerpt(
  output: string,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const secrets = sensitiveEnvironmentValues(environment);
  // Redact again once control sequences are gone: a value split by an escape
  // sequence only becomes whole after they are removed.
  const lines = redactSecretValues(
    redactSecretValues(output, secrets)
      .replace(ansiEscapePattern, '')
      .replace(controlCharacterPattern, ''),
    secrets,
  )
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');
  let excerpt = lines.slice(-excerptLineLimit).join('\n');
  if (excerpt.length > excerptCharacterLimit) {
    excerpt = `…${excerpt.slice(-excerptCharacterLimit)}`;
  }
  return excerpt === '' ? '' : excerpt.split('\n').map((line) => `  ${line}`).join('\n');
}

/**
 * Run a JDK tool as a release process. A tool that does not finish (cannot
 * start, times out, exits nonzero, is killed) is reported with its command,
 * outcome and output tail after `purpose`, never as a verdict on its input.
 * Cancellation and other errors pass through unchanged.
 */
export async function runJdkTool(
  purpose: string,
  input: ReleaseProcessInput,
  environment: NodeJS.ProcessEnv,
): Promise<ReleaseProcessResult> {
  try {
    return await runReleaseProcess(input);
  } catch (error) {
    if (!(error instanceof ReleaseProcessError) || error.reason === 'abort') {
      throw error;
    }
    // The full output can be megabytes of entry listing; keep only its tail.
    throw new Error(`${purpose} ${describeInspectionToolFailure({
      command: input.command,
      outcome: releaseProcessOutcome(error, input.timeoutMs),
      output: error.output,
      jdkTool: true,
    }, environment)}`);
  }
}

function releaseProcessOutcome(error: ReleaseProcessError, timeoutMs: number): string {
  if (error.reason === 'spawn') {
    return 'could not start';
  }
  if (error.reason === 'timeout') {
    return `timed out after ${timeoutMs / 1000} s`;
  }
  // A tool killed by a signal has no exit status, as in the build-time inspection.
  return error.exitCode === undefined
    ? 'stopped without an exit status'
    : `exited with status ${error.exitCode}`;
}
