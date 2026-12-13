/**
 * Security base (PLAN §7 "Tokens"): a protected query without a valid Firebase
 * token is UNAUTHENTICATED, whatever the token looks like, and no answer
 * leaks a secret. Expired / revoked / other-project tokens and disabled users:
 * token_lifecycle.test.ts.
 */
import { loadConfig } from '../../lib/config';
import { GqlClient } from '../../lib/gql';
import { expectNoLeaks } from '../../lib/hop';
import { Recorder } from '../../lib/recorder';
import { VALIDATE_APP_ACCESS } from '../../personas';

const cfg = loadConfig();
const rec = new Recorder('security.tokens.unauthenticated');
afterAll(() => {
  rec.flush();
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
// A well-formed but forged token (built at runtime; signature is random bytes).
const forged = [
  b64({ alg: 'RS256', kid: 'e2e', typ: 'JWT' }),
  b64({ iss: 'https://securetoken.google.com/demo-dq-e2e', aud: 'demo-dq-e2e', sub: 'e2e-forged', exp: 4102444800 }),
  Buffer.from('not-a-real-signature-e2e').toString('base64url'),
].join('.');
const unsigned = [b64({ alg: 'none', typ: 'JWT' }), b64({ sub: 'e2e-none', aud: 'demo-dq-e2e' }), ''].join('.');

const CASES: [string, string | null, Record<string, string>?][] = [
  ['no Authorization header', null],
  ['empty bearer', '', { authorization: 'Bearer ' }],
  ['garbage token', 'garbage-token-e2e'],
  ['forged RS256 token', forged],
  ['alg:none token', unsigned],
  ['wrong scheme', null, { authorization: 'Basic ZTJlOmUyZQ==' }],
];

describe.each(CASES)('%s', (label, token, headers) => {
  const client = new GqlClient(cfg, rec, `anon:${label}`, token || null, headers ?? {});

  test.each(['CUSTOMER', 'STAFF', 'ADMIN'])('validateAppAccess(%s) → UNAUTHENTICATED', async (appId) => {
    const r = await client.raw(VALIDATE_APP_ACCESS, { appId });
    expect(r.data).toBeNull();
    expect(r.errors.map((e) => e.extensions?.code)).toEqual(['UNAUTHENTICATED']);
  });

  test('me → UNAUTHENTICATED', async () => {
    const r = await client.raw('query Me { me { id email roles } }');
    expect(r.errors.map((e) => e.extensions?.code)).toEqual(['UNAUTHENTICATED']);
  });

  test('myOrders → UNAUTHENTICATED', async () => {
    const r = await client.raw('query MyOrders { myOrders { id } }');
    expect(r.errors.map((e) => e.extensions?.code)).toEqual(['UNAUTHENTICATED']);
  });
});

test('no response leaked a secret-shaped value', () => {
  expect(rec.exchanges.length).toBeGreaterThan(0);
  expectNoLeaks(rec);
});
