/**
 * Report scrubber and leak scanner (PLAN §3 rule 2, §7 "Leaks").
 *
 * scrub():     applied to EVERYTHING before it is written to reports/ (recordings,
 *              summaries). Removes tokens, cookies, Authorization headers,
 *              passwords, keys, Mongo URIs and email addresses.
 * findLeaks(): used by the security suite and the recorder on every backend
 *              response: a response must never carry secret-shaped values.
 */

export const REDACTED = '[REDACTED]';

/** Keys whose values are always removed, whatever they hold. */
const SECRET_KEY_RE =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|password|passwd|secret|client_secret|key_secret|webhook_secret|private_key|private_key_id|idtoken|id_token|refreshtoken|refresh_token|accesstoken|access_token|token|apikey|api_key|mongo_uri|mongouri|firebase_service_account)$/i;

interface Pattern {
  kind: string;
  re: RegExp;
  /** true: always a leak when found in a backend response. */
  secret: boolean;
}

// Built from pieces so that secret scanners do not flag this file itself.
const PEM = '-----BEGIN ' + '[A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END ' + '[A-Z ]*PRIVATE KEY-----';

export const PATTERNS: readonly Pattern[] = [
  { kind: 'private_key', re: new RegExp(PEM, 'g'), secret: true },
  { kind: 'private_key_header', re: new RegExp('-----BEGIN ' + '[A-Z ]*PRIVATE KEY-----', 'g'), secret: true },
  { kind: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, secret: true },
  { kind: 'bearer', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g, secret: true },
  { kind: 'mongo_uri', re: /mongodb(?:\+srv)?:\/\/[^\s"'<>]+/g, secret: true },
  { kind: 'razorpay_live_key', re: /\brzp_live_[A-Za-z0-9]{8,}\b/g, secret: true },
  { kind: 'razorpay_test_key', re: /\brzp_test_[A-Za-z0-9]{8,}\b/g, secret: false },
  { kind: 'service_account_email', re: /\b[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com\b/g, secret: true },
  { kind: 'google_api_key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, secret: false },
  { kind: 'email', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, secret: false },
];

/** Keys that a service-account JSON has, and no API response ever should. */
const SERVICE_ACCOUNT_KEYS = ['private_key', 'private_key_id', 'client_x509_cert_url', 'auth_provider_x509_cert_url'];

function scrubString(s: string): string {
  let out = s;
  for (const p of PATTERNS) out = out.replace(p.re, p.kind === 'email' ? '[EMAIL]' : REDACTED);
  return out;
}

/** Deep copy with every secret-shaped key and value removed. Never mutates. */
export function scrub<T>(value: T): T {
  const seen = new WeakMap<object, unknown>();
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return scrubString(v);
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v as object)) return '[CIRCULAR]';
    if (Array.isArray(v)) {
      const arr: unknown[] = [];
      seen.set(v, arr);
      for (const item of v) arr.push(walk(item));
      return arr;
    }
    const obj: Record<string, unknown> = {};
    seen.set(v as object, obj);
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      obj[k] = SECRET_KEY_RE.test(k) ? REDACTED : walk(val);
    }
    return obj;
  };
  return walk(value) as T;
}

export interface Leak {
  kind: string;
  path: string;
}

/**
 * Secret-shaped values in a backend response. Emails and Razorpay TEST key ids
 * are not leaks (the API legitimately returns them); a stack trace is reported
 * only when the backend claims to be production.
 */
export function findLeaks(value: unknown, opts: { production?: boolean } = {}): Leak[] {
  const leaks: Leak[] = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === 'string') {
      for (const p of PATTERNS) {
        if (!p.secret) continue;
        p.re.lastIndex = 0;
        if (p.re.test(v)) leaks.push({ kind: p.kind, path });
      }
      return;
    }
    if (v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      v.forEach((item, i) => walk(item, `${path}[${i}]`));
      return;
    }
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      const p = path ? `${path}.${k}` : k;
      if (SERVICE_ACCOUNT_KEYS.includes(k)) leaks.push({ kind: 'service_account_field', path: p });
      if (opts.production && k === 'stacktrace') leaks.push({ kind: 'stacktrace', path: p });
      walk(val, p);
    }
  };
  walk(value, '');
  return leaks;
}
