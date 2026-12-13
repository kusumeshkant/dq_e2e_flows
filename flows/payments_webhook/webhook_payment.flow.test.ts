/**
 * Payments + webhook (WP-05) — PLAN §5 flow 5, §6 "Payments", TC-11/12.
 *
 * The customer pays a fixture cart; Razorpay (the System persona, signing with
 * the stack's webhook secret) sends payment.captured. Hops checked:
 *   1. webhook 200 "received" → WebhookEvent stored and processed (outcome)
 *   2. PendingPayment (server-priced) → Order: same store, user, items, totals, payment id
 *   3. Order → scan-and-go invoice for the Razorpay amount
 *   4. Order → myOrders (what the app shows) incl. the exit QR
 *   5. replays and redeliveries change nothing; the client callback and the
 *      webhook in either order make exactly one order
 *   6. amount mismatch / failed payment / foreign currency make no order
 */
import { ObjectId } from 'mongodb';
import { loadConfig, personaAlias } from '../../lib/config';
import { closeDb } from '../../lib/data';
import { expectApiMatchesDb, expectNoLeaks } from '../../lib/hop';
import { captureByWebhook, invoiceOf, openCheckout, processedOutcome } from '../../lib/payFlow';
import { Recorder } from '../../lib/recorder';
import { cartFor, seedCase, taxCase } from '../../lib/taxCases';
import { Customer, System } from '../../personas';
import { rzpId } from '../../personas/System';

const cfg = loadConfig();
const rec = new Recorder('payments.webhook.L1');
const system = new System(cfg, rec);
const local = cfg.target === 'local';
const localIt = local ? test : test.skip;

const CASE = taxCase('S-mixed-bill'); // two lines, 5 % and 18 %
let customer: Customer;
let storeId: string;

beforeAll(async () => {
  const { store } = await seedCase(system, CASE);
  storeId = String(store._id);
  customer = await Customer.signIn(cfg, personaAlias(cfg, 'customer1', 'pay-customer'), rec);
});

afterAll(async () => {
  rec.flush();
  await closeDb();
});

describe('payment captured, no client callback (app killed after paying)', () => {
  let paid: Awaited<ReturnType<typeof captureByWebhook>>;

  beforeAll(async () => {
    const rzp = await openCheckout(customer, storeId, cartFor(CASE));
    paid = await captureByWebhook(system, rzp);
  });

  test('the webhook event is stored once and processed as order_created', async () => {
    expect(await processedOutcome(system, paid.eventId)).toBe('order_created');
  });

  test('the order is built from the server-priced pending payment only', async () => {
    const pending = (await system.pendingPayment(paid.rzp.id))!;
    const o = paid.order;
    expect(String(o.storeId)).toBe(storeId);
    expect(String(o.user)).toBe(customer.profile.id);
    expect(o.razorpayPaymentId).toBe(paid.paymentId);
    expect(o.paymentStatus).toBe('success');
    expect(o.status).toBe('pending');
    expect(Math.round(o.grandTotal * 100)).toBe(paid.rzp.amount);
    expect(Math.round(o.grandTotal * 100)).toBe(CASE.expected.totals.grandTotalPaise);
    expect(o.items.map((i: { barcode: string; quantity: number; price: number }) => [i.barcode, i.quantity, i.price])).toEqual(
      pending.items.map((i: { barcode: string; quantity: number; price: number }) => [i.barcode, i.quantity, i.price]),
    );
    // The client sent junk names and ₹1 prices; none of it reached the order.
    expect(o.items.every((i: { name: string; price: number }) => i.name !== 'client-claimed name' && i.price > 1)).toBe(true);
    expect(pending.razorpayPaymentId).toBe(paid.paymentId);
    expect(['captured', 'consumed']).toContain(pending.status);
  });

  test('a scan-and-go tax invoice exists for exactly the captured amount', async () => {
    const inv = await invoiceOf(system, paid.order._id);
    expect(inv.channel).toBe('scan_go');
    expect(inv.docType).toBe('INV');
    expect(inv.status).toBe('issued');
    expect(inv.totals.grandTotalPaise).toBe(paid.rzp.amount);
    expect(inv.totals).toMatchObject({ cgstPaise: CASE.expected.totals.cgstPaise, sgstPaise: CASE.expected.totals.sgstPaise, taxablePaise: CASE.expected.totals.taxablePaise });
    expect(inv.paymentSummary).toEqual([{ method: 'razorpay', amountPaise: paid.rzp.amount, ref: paid.paymentId }]);
  });

  test('myOrders shows the order as stored, with a single-use exit QR', async () => {
    const view = (await customer.myOrders()).find((o) => o.id === String(paid.order._id));
    expect(view).toBeDefined();
    expectApiMatchesDb('myOrders ↔ orders', { ...view! }, paid.order, {
      id: '_id',
      grandTotal: 'grandTotal',
      tax: 'tax',
      total: 'total',
      status: 'status',
      paymentStatus: 'paymentStatus',
    });
    expect(view!.exitQr).toBe(`DQX1:${paid.order.exitCode}`);
  });

  test('replaying the same event ×5 (in parallel) changes nothing', async () => {
    const body = system.paymentEvent('payment.captured', { razorpayOrderId: paid.rzp.id, razorpayPaymentId: paid.paymentId, amountPaise: paid.rzp.amount });
    const results = await Promise.all(Array.from({ length: 5 }, () => system.sendWebhook(body, { eventId: paid.eventId })));
    expect(results.map((r) => [r.status, r.body.status])).toEqual(Array(5).fill([200, 'duplicate']));
    expect(await (await system.collection('webhookevents')).countDocuments({ eventId: paid.eventId })).toBe(1);
    expect(await system.ordersFor(paid.rzp.id)).toHaveLength(1);
    expect(await system.invoicesForOrder(paid.order._id)).toHaveLength(1);
  });

  test('a redelivery under a new event id (order.paid) finds the order: order_exists, still one order and one invoice', async () => {
    const eventId = system.eventId('orderpaid');
    const res = await system.sendWebhook(
      system.paymentEvent('order.paid', { razorpayOrderId: paid.rzp.id, razorpayPaymentId: paid.paymentId, amountPaise: paid.rzp.amount }),
      { eventId },
    );
    expect(res).toEqual({ status: 200, body: { status: 'received' } });
    expect(await processedOutcome(system, eventId)).toBe('order_exists');
    expect(await system.ordersFor(paid.rzp.id)).toHaveLength(1);
    expect(await system.invoicesForOrder(paid.order._id)).toHaveLength(1);
  });

  localIt('the late client callback returns the same order (no second order)', async () => {
    const o = await customer.confirmPayment({
      razorpayOrderId: paid.rzp.id,
      razorpayPaymentId: paid.paymentId,
      razorpaySignature: system.checkoutSignature(paid.rzp.id, paid.paymentId),
    });
    expect(o.id).toBe(String(paid.order._id));
    expect(await system.ordersFor(paid.rzp.id)).toHaveLength(1);
  });
});

localIt('client callback first, webhook second: one order, one invoice', async () => {
  const rzp = await openCheckout(customer, storeId, cartFor(CASE));
  const paymentId = rzpId('pay');
  const order = await customer.confirmPayment({ razorpayOrderId: rzp.id, razorpayPaymentId: paymentId, razorpaySignature: system.checkoutSignature(rzp.id, paymentId) });
  expect(Math.round(order.grandTotal * 100)).toBe(rzp.amount);

  const eventId = system.eventId('captured-after-callback');
  await system.sendWebhook(system.paymentEvent('payment.captured', { razorpayOrderId: rzp.id, razorpayPaymentId: paymentId, amountPaise: rzp.amount }), { eventId });
  expect(await processedOutcome(system, eventId)).toBe('order_exists');
  expect(await system.ordersFor(rzp.id)).toHaveLength(1);
  expect(await system.invoicesForOrder(order.id)).toHaveLength(1);
});

localIt('a client callback with a forged signature is refused and makes no order', async () => {
  const rzp = await openCheckout(customer, storeId, cartFor(CASE));
  const paymentId = rzpId('pay');
  const r = await customer.gql.raw<{ createOrder: { id: string } | null }>(
    `mutation CreateOrder($o: String!, $p: String!, $s: String!) { createOrder(razorpayOrderId: $o, razorpayPaymentId: $p, razorpaySignature: $s) { id } }`,
    { o: rzp.id, p: paymentId, s: 'f'.repeat(64) },
  );
  expect(r.errors.map((e) => e.extensions?.code)).not.toHaveLength(0);
  expect(r.data?.createOrder ?? null).toBeNull();
  expect(await system.ordersFor(rzp.id)).toHaveLength(0);
});

describe('captures that must not make an order', () => {
  test('captured amount ≠ the server price → amount_mismatch, no order, pending stays open', async () => {
    const rzp = await openCheckout(customer, storeId, cartFor(CASE));
    const eventId = system.eventId('short');
    await system.sendWebhook(system.paymentEvent('payment.captured', { razorpayOrderId: rzp.id, razorpayPaymentId: rzpId('pay'), amountPaise: rzp.amount - 100 }), { eventId });
    expect(await processedOutcome(system, eventId)).toBe('amount_mismatch');
    expect(await system.ordersFor(rzp.id)).toHaveLength(0);
    expect((await system.pendingPayment(rzp.id))!.status).toBe('pending');
  });

  test('payment.failed marks the pending payment failed, no order', async () => {
    const rzp = await openCheckout(customer, storeId, cartFor(CASE));
    const eventId = system.eventId('failed');
    const paymentId = rzpId('pay');
    await system.sendWebhook(system.paymentEvent('payment.failed', { razorpayOrderId: rzp.id, razorpayPaymentId: paymentId, amountPaise: rzp.amount }), { eventId });
    expect(await processedOutcome(system, eventId)).toBe('marked_failed');
    const pending = (await system.pendingPayment(rzp.id))!;
    expect(pending.status).toBe('failed');
    expect(pending.lastFailedPaymentId).toBe(paymentId);
    expect(await system.ordersFor(rzp.id)).toHaveLength(0);
  });

  test('a capture in another currency is ignored', async () => {
    const rzp = await openCheckout(customer, storeId, cartFor(CASE));
    const eventId = system.eventId('usd');
    await system.sendWebhook(
      system.paymentEvent('payment.captured', { razorpayOrderId: rzp.id, razorpayPaymentId: rzpId('pay'), amountPaise: rzp.amount, currency: 'USD' }),
      { eventId },
    );
    expect(await processedOutcome(system, eventId)).toBe('ignored_currency');
    expect(await system.ordersFor(rzp.id)).toHaveLength(0);
  });

  test('a capture for an unknown Razorpay order → no_pending_payment', async () => {
    const eventId = system.eventId('unknown');
    await system.sendWebhook(system.paymentEvent('payment.captured', { razorpayOrderId: rzpId('order'), razorpayPaymentId: rzpId('pay'), amountPaise: 10000 }), { eventId });
    expect(await processedOutcome(system, eventId)).toBe('no_pending_payment');
  });
});

test('no order of this store was created without a matching pending payment', async () => {
  const orders = await (await system.collection('orders')).find({ storeId: new ObjectId(storeId) }).toArray();
  for (const o of orders) {
    const p = await system.pendingPayment(o.razorpayOrderId);
    expect(p && p.razorpayPaymentId).toBe(o.razorpayPaymentId);
  }
});

test('no response leaked a secret-shaped value', () => {
  expectNoLeaks(rec);
});
