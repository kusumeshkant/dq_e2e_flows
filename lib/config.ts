/**
 * Where this run points. TARGET=local (default) or TARGET=uat.
 * Every value is checked by env/guard.ts before use.
 *
 * Secrets come only from the environment (GitHub Actions secrets in CI, or a
 * local untracked .env.local): never from a file in this repo.
 */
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
