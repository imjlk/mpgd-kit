import path from 'node:path';

import { sensitiveEnvironmentValues } from './deploy-process.js';
import { artifactInspectionEnvironment } from './artifact-inspection-environment.js';
import { resolveJdkTool, runJdkTool } from './jdk-tools.js';

const signerPattern = /\bSHA256:\s*((?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2})/u;
const timeoutMs = 60_000;
// As much as the build-time inspection holds: a large bundle's verbose
// jarsigner listing must not be cut off before its verdict.
const maxOutputBytes = 4 * 1024 * 1024;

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
  const verified = await runJdkTool(
    'jarsigner did not verify the Android App Bundle.',
    {
      ...processOptions,
      command: resolveJdkTool('jarsigner', environment),
      args: ['-verify', '-verbose', bundle],
    },
    environment,
  );
  if (verified.truncated) {
    throw new Error(outgrownOutput('jarsigner', 'verifying the Android App Bundle'));
  }
  if (!/\bjar verified\./u.test(verified.output)
    || /jar is unsigned|contains unsigned entries|has expired/iu.test(verified.output)) {
    throw new Error('Android App Bundle JAR signature verification failed.');
  }
  const certificate = await runJdkTool(
    'keytool did not read the Android App Bundle signer.',
    {
      ...processOptions,
      command: resolveJdkTool('keytool', environment),
      args: ['-J-Duser.language=en', '-printcert', '-jarfile', bundle],
    },
    environment,
  );
  if (certificate.truncated) {
    throw new Error(outgrownOutput('keytool', 'reading the Android App Bundle signer'));
  }
  const signer = /\bSigner #1:/u.test(certificate.output)
    ? signerPattern.exec(certificate.output)?.[1]
    : undefined;
  if (/\bSigner #2:/u.test(certificate.output)
    || signer === undefined) {
    throw new Error('Android App Bundle must have exactly one inspectable signer.');
  }
  return signer.replaceAll(':', '').toLowerCase();
}

/** Output cut at the capture limit is a tool problem, not a signature verdict. */
function outgrownOutput(tool: string, task: string): string {
  return `${tool} printed more than ${maxOutputBytes / (1024 * 1024)} MiB while ${task}, `
    + 'so its verdict was not read.';
}
