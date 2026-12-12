/**
 * Where the suite may point, and where it never may (PLAN §3 rule 1).
 * Read by env/guard.ts only. Changing this file needs T4-E2E (lock-required).
 */

export type TargetName = 'local' | 'uat';

/** The one UAT backend. Not overridable from the environment. */
export const UAT_BACKEND_URL = 'https://dq-backend-uat.onrender.com';
export const UAT_BACKEND_HOST = 'dq-backend-uat.onrender.com';

/** Hosts the suite may talk to (backend, web pages, auth emulator). */
export const ALLOW_HOSTS: readonly RegExp[] = [
  /^localhost$/,
  /^127\.0\.0\.1$/,
  /^dq-backend-uat\.onrender\.com$/,
  /^uat-[a-z0-9-]+\.dqstore\.in$/,
];

/** Hosts refused even if a future allow-list entry would match them. */
export const DENY_HOSTS: readonly string[] = ['dqstore.in', 'api.dqstore.in', 'app.dqstore.in'];

/** Any host containing one of these words is refused. */
export const DENY_HOST_WORDS: readonly string[] = ['prod'];

export const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1'];

/** What GET /version must answer for each target. */
export const EXPECTED_VERSION: Record<TargetName, { env: string; service: string }> = {
  local: { env: 'staging', service: 'local' },
  uat: { env: 'staging', service: 'dq-backend-uat' },
};

/** The only database each target may seed and clean. */
export const EXPECTED_DB: Record<TargetName, string> = {
  local: 'dq_e2e',
  uat: 'dq_uat',
};

/** Firebase project of the local Auth Emulator (a "demo-" id never reaches Google). */
export const EMULATOR_PROJECT_ID = 'demo-dq-e2e';
