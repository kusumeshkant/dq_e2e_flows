/**
 * Sign-in for personas.
 *
 * local: the Firebase Auth Emulator (loopback only, checked here and by the
 *        guard). Users are created per run with a tagged email.
 * uat:   FIXED pre-made accounts only (C-010 D2). UAT Firebase is the
 *        PRODUCTION Firebase project until C-004, so this module has no code
 *        path that creates or deletes a user there. Email and password come
 *        from GitHub secrets UAT_ACCOUNT_<ALIAS>_EMAIL / _PASSWORD.
 *
 * Auth calls are NOT recorded (they carry passwords); tokens are never logged.
 */
import { randomBytes } from 'node:crypto';
import { isLoopback, GuardError } from '../env/guard';
import type { EnvConfig } from './config';
import { tagEmail } from './run';

export interface AuthSession {
  alias: string;
  uid: string;
  email: string;
  idToken: string;
}

interface IdentityResponse {
  localId?: string;
  email?: string;
  idToken?: string;
  error?: { message?: string };
}

function emulatorBase(cfg: EnvConfig): string {
  const host = cfg.authEmulatorHost;
  if (cfg.target !== 'local' || !host || !isLoopback(host.replace(/:\d+$/, ''))) {
    throw new GuardError('user creation is only allowed against a loopback Auth Emulator');
  }
  return `http://${host}/identitytoolkit.googleapis.com/v1`;
}

async function identity(url: string, body: Record<string, unknown>, what: string): Promise<IdentityResponse> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, returnSecureToken: true }),
  });
  const json = (await res.json()) as IdentityResponse;
  if (!res.ok || !json.idToken || !json.localId) {
    // Firebase error messages are codes like INVALID_PASSWORD; safe to show.
    throw new Error(`${what} failed: ${json.error?.message ?? `HTTP ${res.status}`}`);
  }
  return json;
}

/** Local only: create a fresh emulator user for this run. */
async function emulatorSignUp(cfg: EnvConfig, alias: string): Promise<AuthSession> {
  const email = tagEmail(alias);
  const password = randomBytes(12).toString('hex');
  const r = await identity(`${emulatorBase(cfg)}/accounts:signUp?key=${cfg.firebaseApiKey}`, { email, password }, `emulator sign-up (${alias})`);
  return { alias, uid: r.localId!, email: r.email ?? email, idToken: r.idToken! };
}

/** UAT only: sign in a fixed account. Never signs up. */
async function uatSignIn(cfg: EnvConfig, alias: string, env: NodeJS.ProcessEnv): Promise<AuthSession> {
  const key = alias.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const email = env[`UAT_ACCOUNT_${key}_EMAIL`];
  const password = env[`UAT_ACCOUNT_${key}_PASSWORD`];
  if (!email || !password) {
    throw new Error(`UAT account "${alias}" is not configured: set secrets UAT_ACCOUNT_${key}_EMAIL and UAT_ACCOUNT_${key}_PASSWORD`);
  }
  if (!cfg.firebaseApiKey) throw new Error('UAT_FIREBASE_API_KEY is not set');
  const r = await identity(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(cfg.firebaseApiKey)}`,
    { email, password },
    `UAT sign-in (${alias})`,
  );
  return { alias, uid: r.localId!, email, idToken: r.idToken! };
}

export async function signIn(cfg: EnvConfig, alias: string, env: NodeJS.ProcessEnv = process.env): Promise<AuthSession> {
  return cfg.target === 'local' ? emulatorSignUp(cfg, alias) : uatSignIn(cfg, alias, env);
}
