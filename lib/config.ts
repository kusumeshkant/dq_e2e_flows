/**
 * Where this run points. TARGET=local (default) or TARGET=uat.
 * Every value is checked by env/guard.ts before use.
 *
 * Secrets come only from the environment (GitHub Actions secrets in CI, or a
 * local untracked .env.local): never from a file in this repo.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMULATOR_PROJECT_ID, TargetName, UAT_BACKEND_URL } from '../env/targets';
import type { GuardInput } from '../env/guard';

export interface EnvConfig {
  target: TargetName;
  backendUrl: string;
  graphqlUrl: string;
  mongoUri?: string;
  /** Local only: host:port of the Firebase Auth Emulator. */
  authEmulatorHost?: string;
  /** Firebase Web API key used to sign in (UAT: secret; local: any string). */
  firebaseApiKey: string;
  /** Origin the L2 harness pages are served from (CORS-allowed by the backend outside production). */
  webBaseUrl: string;
  /**
   * Razorpay values the System persona signs with. Never logged or recorded.
   * local: the throwaway values scripts/stack-up.mjs generated in .local/backend.env.
   * uat:   webhook secret from the UAT_RAZORPAY_WEBHOOK_SECRET secret (D4); the key
   *        secret is not given to the suite, so client-callback signing is local only.
   */
  razorpay: { webhookSecret?: string; keySecret?: string; keyId?: string };
  /** Local only: the same backend started WITHOUT a webhook secret (expects 503). */
  noSecretBackendUrl?: string;
}

/** Reads KEY=value lines from the stack's generated, git-ignored env file. */
function localStackEnv(): Record<string, string> {
  const file = join(__dirname, '..', '.local', 'backend.env');
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): EnvConfig {
  const target = (env.TARGET ?? 'local') as TargetName;
  const webBaseUrl = env.E2E_WEB_BASE_URL ?? 'http://localhost:8080';

  if (target === 'uat') {
    // The UAT backend URL is fixed on purpose: it is not read from the environment.
    return {
      target,
      backendUrl: UAT_BACKEND_URL,
      graphqlUrl: `${UAT_BACKEND_URL}/graphql`,
      mongoUri: env.UAT_MONGO_URI || undefined,
      authEmulatorHost: undefined,
      firebaseApiKey: env.UAT_FIREBASE_API_KEY ?? '',
      webBaseUrl,
      razorpay: { webhookSecret: env.UAT_RAZORPAY_WEBHOOK_SECRET || undefined, keyId: env.UAT_RAZORPAY_KEY_ID || undefined },
    };
  }

  const backendUrl = env.E2E_BACKEND_URL ?? 'http://127.0.0.1:4000';
  return {
    target,
    backendUrl,
    graphqlUrl: `${backendUrl}/graphql`,
    mongoUri: env.E2E_MONGO_URI ?? 'mongodb://127.0.0.1:27017/dq_e2e?directConnection=true',
    authEmulatorHost: env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099',
    firebaseApiKey: 'local-emulator-key',
    webBaseUrl,
    noSecretBackendUrl: env.E2E_NOSECRET_BACKEND_URL ?? 'http://127.0.0.1:4001',
    razorpay: (() => {
      const e = localStackEnv();
      return { webhookSecret: e.RAZORPAY_WEBHOOK_SECRET, keySecret: e.RAZORPAY_KEY_SECRET, keyId: e.RAZORPAY_KEY_ID };
    })(),
  };
}

export function guardInput(cfg: EnvConfig, webUrls: string[] = []): GuardInput {
  return {
    target: cfg.target,
    backendUrl: cfg.backendUrl,
    mongoUri: cfg.mongoUri,
    authEmulatorHost: cfg.authEmulatorHost,
    webUrls,
  };
}

export { EMULATOR_PROJECT_ID };

/**
 * Persona alias for a flow that also runs on UAT: there it must be one of the
 * fixed accounts (secrets UAT_ACCOUNT_<ALIAS>_*, D2); locally each flow file
 * gets its own emulator user so parallel files never share one.
 */
export function personaAlias(cfg: EnvConfig, fixedUatAlias: string, localAlias: string): string {
  return cfg.target === 'uat' ? fixedUatAlias : localAlias;
}
