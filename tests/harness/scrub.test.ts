/**
 * The report scrubber is tested (PLAN §12): nothing secret-shaped reaches reports/.
 * Sample secrets are assembled at runtime so secret scanners don't flag this file.
 */
import { findLeaks, REDACTED, scrub } from '../../lib/scrub';
import { Recorder } from '../../lib/recorder';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const j = (...p: string[]) => p.join('');
const PEM = j('-----BEGIN ', 'PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END ', 'PRIVATE KEY-----\n');
const JWT = j('eyJhbGciOiJSUzI1NiJ9', '.', 'eyJzdWIiOiJlMmUtdXNlciIsImF1ZCI6ImRlbW8ifQ', '.', 'c2lnbmF0dXJlLWJ5dGVzLWUyZQ');
const MONGO = j('mongodb+srv://', 'e2euser:', 'pa55word', '@cluster0.example.mongodb.net/dq_uat');
const RZP_LIVE = j('rzp_', 'live_', 'AbCdEf123456');
const RZP_TEST = j('rzp_', 'test_', 'AbCdEf123456');
const SA_EMAIL = j('svc-e2e@', 'demo-dq-e2e.iam.gserviceaccount.com');

describe('scrub()', () => {
  const sample = {
    headers: { Authorization: `Bearer ${JWT}`, cookie: 'session=abc', 'content-type': 'application/json' },
    body: {
      password: 'hunter2-e2e',
      idToken: JWT,
      nested: [{ note: `uri was ${MONGO}`, key: PEM }],
      email: 'uat+customer1@dqstore.in',
      text: `contact uat+customer1@dqstore.in, key ${RZP_LIVE} / ${RZP_TEST}, sa ${SA_EMAIL}`,
      private_key: PEM,
      api_key: 'AIza-whatever',
    },
    status: 200,
  };
  const out = JSON.stringify(scrub(sample));

  it.each([
    ['JWT', JWT],
    ['private key', 'PRIVATE KEY'],
    ['password', 'hunter2-e2e'],
    ['mongo URI', 'pa55word'],
    ['mongo host', 'cluster0.example.mongodb.net'],
    ['cookie', 'session=abc'],
    ['razorpay live key', RZP_LIVE],
    ['razorpay test key', RZP_TEST],
    ['email', 'customer1@dqstore.in'],
    ['service account', SA_EMAIL],
    ['api key', 'AIza-whatever'],
  ])('removes the %s', (_label, needle) => {
    expect(out).not.toContain(needle);
  });

  it('keeps harmless values and structure', () => {
    const s = scrub(sample);
    expect(s.status).toBe(200);
    expect(s.headers['content-type']).toBe('application/json');
    expect(s.headers.Authorization).toBe(REDACTED);
    expect(s.body.nested).toHaveLength(1);
  });

  it('does not mutate its input and survives cycles', () => {
    const a: Record<string, unknown> = { password: 'x' };
    a.self = a;
    const s = scrub(a) as Record<string, unknown>;
    expect(a.password).toBe('x');
    expect(s.password).toBe(REDACTED);
    expect(s.self).toBe('[CIRCULAR]');
  });
});

describe('findLeaks()', () => {
  it('flags secrets in a response', () => {
    const kinds = findLeaks({
      data: { a: PEM, b: JWT, c: MONGO, d: RZP_LIVE, e: { private_key_id: 'x' }, f: SA_EMAIL },
    }).map((l) => l.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['private_key', 'jwt', 'mongo_uri', 'razorpay_live_key', 'service_account_field', 'service_account_email']),
    );
  });

  it('does not flag emails or Razorpay test key ids (the API returns them on purpose)', () => {
    expect(findLeaks({ data: { me: { email: 'a@b.in' }, checkout: { keyId: RZP_TEST } } })).toEqual([]);
  });

  it('flags stack traces only for a production backend', () => {
    const r = { errors: [{ extensions: { stacktrace: ['Error: x', '    at f (a.js:1:1)'] } }] };
    expect(findLeaks(r)).toEqual([]);
    expect(findLeaks(r, { production: true }).map((l) => l.kind)).toEqual(['stacktrace']);
  });
});

describe('Recorder.flush()', () => {
  it('writes only scrubbed data', () => {
    const rec = new Recorder('unit/scrub test');
    rec.add({ persona: 'p', operation: 'Op', variables: { password: 'pw-e2e' }, status: 200, ms: 1, response: { data: { t: JWT } } });
    const file = rec.flush(mkdtempSync(join(tmpdir(), 'e2e-rec-')));
    const text = readFileSync(file, 'utf8');
    expect(text).not.toContain('pw-e2e');
    expect(text).not.toContain(JWT);
    expect(rec.allLeaks().map((l) => l.kind)).toEqual(['jwt']);
  });
});
