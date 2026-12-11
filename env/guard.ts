/**
 * env/guard.ts: the suite never touches production (PLAN §3 rule 1).
 *
 * Runs before anything else (Jest and Playwright global setup) and again on
 * every backend request (GqlClient calls assertSafeBackendUrl). Never weaken
 * or skip it, not even for one run (T4_E2E.md "Never").
 *
 * Error messages never echo a Mongo URI or any query string: they can carry
 * credentials.
 */
import {
  ALLOW_HOSTS,
  DENY_HOSTS,
  DENY_HOST_WORDS,
  EXPECTED_DB,
  EXPECTED_VERSION,
  LOOPBACK_HOSTS,
  TargetName,
  UAT_BACKEND_HOST,
} from './targets';

export class GuardError extends Error {
  constructor(message: string) {
    super(`[guard] REFUSED: ${message}`);
    this.name = 'GuardError';
  }
}

export interface GuardInput {
  target: TargetName;
  backendUrl: string;
  mongoUri?: string;
  /** host:port of the Firebase Auth Emulator (local only). */
  authEmulatorHost?: string;
  /** Web pages the L2 tests will open. */
  webUrls?: string[];
}

export interface VersionInfo {
  env: string;
  service: string;
  commit: string;
}

export interface GuardResult {
  version: VersionInfo;
  /** Present once the backend's /health reports the DB name (C-007 follow-up). */
  dbName: string | null;
  warnings: string[];
}

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

function normaliseHost(host: string): string {
  return host.toLowerCase().replace(/\.$/, '');
}

function parseUrl(raw: string, what: string): URL {
  try {
    return new URL(raw);
  } catch {
    throw new GuardError(`${what} is not a valid URL`);
  }
}

/** Throws unless the host is allowed and not denied. */
export function assertAllowedHost(hostRaw: string, what: string): void {
  const host = normaliseHost(hostRaw);
  if (DENY_HOSTS.includes(host)) throw new GuardError(`${what} host ${host} is production (deny-list)`);
  for (const word of DENY_HOST_WORDS) {
    if (host.includes(word)) throw new GuardError(`${what} host ${host} contains "${word}" (deny-list)`);
  }
  if (!ALLOW_HOSTS.some((re) => re.test(host))) {
    throw new GuardError(`${what} host ${host} is not on the allow-list`);
  }
}

export function isLoopback(hostRaw: string): boolean {
  return LOOPBACK_HOSTS.includes(normaliseHost(hostRaw));
}

/** Any URL the suite opens or calls (web pages included). */
export function assertSafeUrl(raw: string, what = 'URL'): URL {
  const url = parseUrl(raw, what);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new GuardError(`${what} must be http(s), got ${url.protocol}`);
  }
  if (url.username || url.password) throw new GuardError(`${what} must not carry credentials`);
  assertAllowedHost(url.hostname, what);
  if (!isLoopback(url.hostname) && url.protocol !== 'https:') {
    throw new GuardError(`${what} host ${url.hostname} must use https`);
  }
  return url;
}

/** The backend URL must match the target exactly. */
export function assertSafeBackendUrl(raw: string, target: TargetName): URL {
  const url = assertSafeUrl(raw, 'backend URL');
  if (target === 'local' && !isLoopback(url.hostname)) {
    throw new GuardError(`target "local" needs a loopback backend, got ${url.hostname}`);
  }
  if (target === 'uat' && (normaliseHost(url.hostname) !== UAT_BACKEND_HOST || url.protocol !== 'https:')) {
    throw new GuardError(`target "uat" needs https://${UAT_BACKEND_HOST}, got ${url.protocol}//${url.hostname}`);
  }
  return url;
}

/** Only the target's own database may be seeded and cleaned. */
export function assertSafeMongoUri(uri: string, target: TargetName): string {
  const m = /^(mongodb(?:\+srv)?):\/\/(?:[^@/]*@)?([^/?]+)\/([^?]*)/.exec(uri);
  if (!m) throw new GuardError('Mongo URI is malformed or names no database');
  const hosts = m[2].split(',').map((h) => normaliseHost(h.replace(/:\d+$/, '')));
  const dbName = decodeURIComponent(m[3]);
  const expected = EXPECTED_DB[target];
  if (dbName !== expected) {
    throw new GuardError(`target "${target}" may only use database ${expected}, the URI names "${dbName}"`);
  }
  for (const h of hosts) {
    for (const word of DENY_HOST_WORDS) {
      if (h.includes(word)) throw new GuardError(`Mongo host contains "${word}" (deny-list)`);
    }
  }
  if (target === 'local' && !hosts.every(isLoopback)) {
    throw new GuardError('target "local" needs a loopback Mongo');
  }
  if (target === 'uat' && hosts.some(isLoopback)) {
    throw new GuardError('target "uat" must not use a loopback Mongo');
  }
  return dbName;
}

export function assertSafeEmulatorHost(hostPort: string | undefined, target: TargetName): void {
  if (target === 'local') {
    if (!hostPort) throw new GuardError('target "local" needs the Firebase Auth Emulator (users are created there)');
    const host = hostPort.replace(/:\d+$/, '');
    if (!isLoopback(host)) throw new GuardError(`Auth Emulator must be loopback, got ${host}`);
  } else if (hostPort) {
    throw new GuardError('target "uat" must not set an Auth Emulator host');
  }
}

async function getJson(fetchImpl: FetchLike, url: string, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctl.signal });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Full check, once per run. Static checks first (no network), then the
 * backend must say who it is: /version env + service.
 */
export async function assertSafeTarget(
  input: GuardInput,
  opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<GuardResult> {
  const fetchImpl = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  const timeoutMs = opts.timeoutMs ?? 90_000; // Render may be waking up
  const { target } = input;
  if (target !== 'local' && target !== 'uat') throw new GuardError(`unknown target "${String(target)}"`);

  const backend = assertSafeBackendUrl(input.backendUrl, target);
  assertSafeEmulatorHost(input.authEmulatorHost, target);
  if (input.mongoUri) assertSafeMongoUri(input.mongoUri, target);
  for (const w of input.webUrls ?? []) assertSafeUrl(w, 'web URL');

  const base = backend.origin;
  let version: { status: number; body: unknown };
  try {
    version = await getJson(fetchImpl, `${base}/version`, timeoutMs);
  } catch (err) {
    throw new GuardError(`GET /version failed (${(err as Error).name}); not proven safe`);
  }
  const v = (version.body ?? {}) as Partial<VersionInfo>;
  const want = EXPECTED_VERSION[target];
  if (version.status !== 200 || v.env !== want.env || v.service !== want.service) {
    throw new GuardError(
      `/version must answer env "${want.env}" and service "${want.service}"; got status ${version.status}, ` +
        `env "${String(v.env)}", service "${String(v.service)}"`,
    );
  }

  const warnings: string[] = [];
  let dbName: string | null = null;
  try {
    const health = await getJson(fetchImpl, `${base}/health`, timeoutMs);
    const h = (health.body ?? {}) as Record<string, unknown>;
    const reported = h.dbName ?? h.db_name;
    if (typeof reported === 'string') {
      dbName = reported;
      if (reported !== EXPECTED_DB[target]) {
        throw new GuardError(`/health reports database "${reported}", expected "${EXPECTED_DB[target]}"`);
      }
    } else {
      warnings.push('/health does not report the database name yet (C-007 follow-up); Mongo guard only');
    }
  } catch (err) {
    if (err instanceof GuardError) throw err;
    warnings.push(`GET /health failed (${(err as Error).name})`);
  }

  return { version: { env: v.env!, service: v.service!, commit: String(v.commit ?? 'unknown') }, dbName, warnings };
}
