/**
 * Security (PLAN §7 "Tokens"), local only: tokens that WERE valid.
 *   expired, other Firebase project (aud/iss), revoked → UNAUTHENTICATED
 *   a disabled user cannot act → UNAUTHENTICATED
 *
 * Emulator ID tokens are unsigned (firebase-admin skips the signature check
 * in emulator mode), so the claims can be edited here to prove the backend
 * still checks expiry, audience and issuer. On a real project the signature
 * check rejects an edited token before any of that; these cases need the
 * emulator. Revoke and disable go through the emulator's admin API.
 */
import { emulatorDisableUser, emulatorRevokeTokens } from '../../lib/auth';
import { EMULATOR_PROJECT_ID, loadConfig } from '../../lib/config';
import { closeDb } from '../../lib/data';
import { GqlClient } from '../../lib/gql';
import { expectNoLeaks } from '../../lib/hop';
import { Recorder } from '../../lib/recorder';
import { Customer } from '../../personas';

const cfg = loadConfig();
const rec = new Recorder('security.tokens.lifecycle');
const describeLocal = cfg.target === 'local' ? describe : describe.skip;

const ME = /* GraphQL */ `query Me { validateAppAccess(appId: "CUSTOMER") { id } }`;

function editClaims(idToken: string, change: (claims: Record<string, unknown>) => void): string {
  const [header, payload] = idToken.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
  change(claims);
  return [header, Buffer.from(JSON.stringify(claims)).toString('base64url'), ''].join('.');
}

async function codesWith(token: string): Promise<string[]> {
  const r = await new GqlClient(cfg, rec, 'token-check', token).raw(ME);
  return r.errors.map((e) => String(e.extensions?.code));
}

afterAll(async () => {
  rec.flush();
  await closeDb();
});

describeLocal('tokens that were valid', () => {
  test('the unedited emulator token is accepted (control: the edits below are what fail)', async () => {
    const c = await Customer.signIn(cfg, 'tok-control', rec);
    expect(await codesWith(c.session.idToken)).toEqual([]);
    expect(await codesWith(editClaims(c.session.idToken, () => {}))).toEqual([]);
  });

  test('expired (exp in the past) → UNAUTHENTICATED', async () => {
    const c = await Customer.signIn(cfg, 'tok-expired', rec);
    const now = Math.floor(Date.now() / 1000);
    const token = editClaims(c.session.idToken, (x) => {
      x.iat = now - 7200;
      x.auth_time = now - 7200;
      x.exp = now - 3600;
    });
    expect(await codesWith(token)).toEqual(['UNAUTHENTICATED']);
  });

  test.each([
    ['audience', (x: Record<string, unknown>) => { x.aud = 'some-other-project'; }],
    ['issuer', (x: Record<string, unknown>) => { x.iss = 'https://securetoken.google.com/some-other-project'; }],
  ])('another Firebase project (%s) → UNAUTHENTICATED', async (_what, change) => {
    const c = await Customer.signIn(cfg, `tok-aud-${_what}`, rec);
    expect(await codesWith(editClaims(c.session.idToken, change))).toEqual(['UNAUTHENTICATED']);
  });

  test('revoked (sign out everywhere) → the old token is UNAUTHENTICATED', async () => {
    const c = await Customer.signIn(cfg, 'tok-revoked', rec);
    expect(await codesWith(c.session.idToken)).toEqual([]);
    await new Promise((r) => setTimeout(r, 1100)); // validSince has 1 s resolution
    await emulatorRevokeTokens(cfg, EMULATOR_PROJECT_ID, c.session.uid);
    expect(await codesWith(c.session.idToken)).toEqual(['UNAUTHENTICATED']);
  });

  test('a disabled user cannot act → UNAUTHENTICATED', async () => {
    const c = await Customer.signIn(cfg, 'tok-disabled', rec);
    expect(await codesWith(c.session.idToken)).toEqual([]);
    await emulatorDisableUser(cfg, EMULATOR_PROJECT_ID, c.session.uid);
    expect(await codesWith(c.session.idToken)).toEqual(['UNAUTHENTICATED']);
  });
});

test('no response leaked a secret-shaped value', () => {
  expectNoLeaks(rec);
});
