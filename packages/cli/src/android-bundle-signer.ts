import path from 'node:path';

import {
  ReleaseProcessError,
  runReleaseProcess,
  sensitiveEnvironmentValues,
  type ReleaseProcessInput,
  type ReleaseProcessResult,
} from './deploy-process.js';
import { artifactInspectionEnvironment } from './artifact-inspection-environment.js';
import { describeInspectionToolFailure, resolveJdkTool } from './jdk-tools.js';

const signerPattern = /\bSHA256:\s*((?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2})/u;
const timeoutMs = 60_000;
const maxOutputBytes = 1024 * 1024;

export interface AndroidBundleSignerOptions {
  /**
   * Selects JAVA_HOME for jarsigner and keytool, and names credential values to
   * keep out of errors; defaults to process.env. Tools receive only the
   * allowlisted part.
   */
  readonly environment?: NodeJS.ProcessEnv;
}

/** Recheck the signer of these AAB bytes before persisting or submitting them. */
export async function inspectAndroidBundleSigner(
  aabFile: string,
  options: AndroidBundleSignerOptions = {},
): Promise<string> {
  const bundle = path.resolve(aabFile);
  const environment = options.environment ?? process.env;
  const processOptions = {
    cwd: path.dirname(bundle),
    timeoutMs,
    maxOutputBytes,
    environment: artifactInspectionEnvironment(environment),
    // Never given to the child: they let a truncated stream drop a cut-off value.
    secretValues: sensitiveEnvironmentValues(environment),
  };
  const verified = await runInspectionTool(
    'jarsigner did not verify the Android App Bundle.',
    {
      ...processOptions,
      command: resolveJdkTool('jarsigner', environment),
      args: ['-verify', '-verbose', bundle],
    },
    environment,
  );
  if (verified.truncated || !/\bjar verified\./u.test(verified.output)
    || /jar is unsigned|contains unsigned entries|has expired/iu.test(verified.output)) {
    throw new Error('Android App Bundle JAR signature verification failed.');
  }
  const certificate = await runInspectionTool(
    'keytool did not read the Android App Bundle signer.',
    {
      ...processOptions,
      command: resolveJdkTool('keytool', environment),
      args: ['-J-Duser.language=en', '-printcert', '-jarfile', bundle],
    },
    environment,
  );
  const signer = /\bSigner #1:/u.test(certificate.output)
    ? signerPattern.exec(certificate.output)?.[1]
    : undefined;
  if (certificate.truncated || /\bSigner #2:/u.test(certificate.output)
    || signer === undefined) {
    throw new Error('Android App Bundle must have exactly one inspectable signer.');
  }
  return signer.replaceAll(':', '').toLowerCase();
}

/** A tool that did not finish is reported as such, not as a signature verdict. */
async function runInspectionTool(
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
    // The full output can be a megabyte of entry listing; keep only its tail.
    throw new Error(`${purpose} ${describeInspectionToolFailure({
      command: input.command,
      outcome: inspectionToolOutcome(error, input.timeoutMs),
      output: error.output,
      jdkTool: true,
    }, environment)}`);
  }
}

function inspectionToolOutcome(error: ReleaseProcessError, timeoutMs: number): string {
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
