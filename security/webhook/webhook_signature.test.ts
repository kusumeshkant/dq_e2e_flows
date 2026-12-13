/**
 * Security: Razorpay webhook (PLAN §7 "Webhook", TC-11).
 *   bad / missing / non-hex signature, a body changed after signing → 400, nothing stored
 *   signed but not JSON, or JSON with no event type → 400, nothing stored
 *   no secret configured on the backend → 503 (local: the secret-less backend on :4001)
 *   replay ×5 → one effect is covered in flows/payments_webhook (it needs a real order)
 */
import { assertSafeBackendUrl } from '../../env/guard';
import { loadConfig } from '../../lib/config';
import { closeDb } from '../../lib/data';
import { expectNoLeaks } from '../../lib/hop';
import { Recorder } from '../../lib/recorder';
import { System } from '../../personas';
import { rzpId } from '../../personas/System';

const cfg = loadConfig();
const rec = new Recorder('security.webhook.L1');
const system = new System(cfg, rec);

afterAll(async () => {
  rec.flush();
  await closeDb();
});

const captured = () =>
  system.paymentEvent('payment.captured', { razorpayOrderId: rzpId('order'), razorpayPaymentId: rzpId('pay'), amountPaise: 10000 });

async function storedCount(eventId: string): Promise<number> {
  return (await system.collection('webhookevents')).countDocuments({ eventId });
}

test.each([
  ['signed with the wrong secret', { signature: 'bad' as const }],
  ['no x-razorpay-signature header', { signature: 'none' as const }],
])('%s → 400 invalid signature, nothing stored', async (_label, opts) => {
  const eventId = system.eventId('forged');
  const res = await system.sendWebhook(captured(), { ...opts, eventId });
  expect(res).toEqual({ status: 400, body: { error: 'invalid signature' } });
  expect(await storedCount(eventId)).toBe(0);
});

test('a body changed after it was signed → 400, nothing stored', async () => {
  const eventId = system.eventId('tampered');
  const original = captured();
  const changed = JSON.parse(JSON.stringify(original));
  changed.payload.payment.entity.amount = 1; // pay ₹0.01, keep the ₹100 signature
  const res = await system.sendWebhook(changed, { eventId, signBody: JSON.stringify(original) });
  expect(res).toEqual({ status: 400, body: { error: 'invalid signature' } });
  expect(await storedCount(eventId)).toBe(0);
});

test('a signature that is not 64 hex characters → 400', async () => {
  const eventId = system.eventId('nothex');
  const raw = JSON.stringify(captured());
  // Send through the raw path with a hand-made header: valid signing is not attempted.
  const url = `${cfg.backendUrl}/webhooks/razorpay`;
  assertSafeBackendUrl(url, cfg.target);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'z'.repeat(64), 'x-razorpay-event-id': eventId },
    body: raw,
  });
  expect(res.status).toBe(400);
  expect(await storedCount(eventId)).toBe(0);
});

test('correctly signed bytes that are not JSON → 400 invalid JSON, nothing stored', async () => {
  const eventId = system.eventId('notjson');
  const res = await system.sendWebhook('{"event": "payment.captured", ', { eventId });
  expect(res).toEqual({ status: 400, body: { error: 'invalid JSON' } });
  expect(await storedCount(eventId)).toBe(0);
});

test('correctly signed JSON with no event type → 400, nothing stored', async () => {
  const eventId = system.eventId('noevent');
  const res = await system.sendWebhook({ payload: {} }, { eventId });
  expect(res).toEqual({ status: 400, body: { error: 'missing event type' } });
  expect(await storedCount(eventId)).toBe(0);
});

test('an unknown event type is stored and marked unhandled (Razorpay must get 200 or it retries)', async () => {
  const eventId = system.eventId('refund');
  const res = await system.sendWebhook({ event: 'refund.processed', payload: {} }, { eventId });
  expect(res).toEqual({ status: 200, body: { status: 'received' } });
  const ev = await system.waitFor('event processed', async () => {
    const e = await (await system.collection('webhookevents')).findOne({ eventId });
    return e && e.processedAt ? e : null;
  });
  expect(ev.outcome).toBe('unhandled');
});

(cfg.target === 'local' ? test : test.skip)('a backend without a webhook secret refuses every webhook with 503', async () => {
  const res = await system.sendWebhook(captured(), { eventId: system.eventId('nosecret'), noSecretBackend: true });
  expect(res).toEqual({ status: 503, body: { error: 'webhook not configured' } });
});

test('no response leaked a secret-shaped value', () => {
  expectNoLeaks(rec);
});
