/**
 * Invoice numbering + audit (WP-06, WP-07 audit) — PLAN §6 "Invoice numbers",
 * "Audit chain", TC-06/07.
 *
 * Scan-and-go orders paid by webhook. Hops checked:
 *   1. numbers are W + I (tax invoice) or B (bill of supply) / FY / 6 digits,
 *      starting at 000001 for a new store, consecutive, no gaps, no duplicates —
 *      also when 5 captures arrive at the same instant, and after a failed capture
 *   2. tax invoices and bills of supply are separate series
 *   3. the invoice equals the server-priced quote (lines sum + round-off = grand total)
 *      and snapshots the store's seller profile at issue time
 *   4. Order ↔ invoice link (invoiceId / invoiceNumber)
 *   5. one invoice.issued audit event per invoice, seq 1..n per store; the chain
 *      verifies with de_backend's jobs/verifyAuditChain.js, and a changed event breaks it (local)
 */
import { Document, ObjectId } from 'mongodb';
import { loadConfig, personaAlias } from '../../lib/config';
import { closeDb } from '../../lib/data';
import { expectNoLeaks } from '../../lib/hop';
import { captureByWebhook, financialYear, invoiceOf, openCheckout, Paid, processedOutcome, scanGoNumber } from '../../lib/payFlow';
import { Recorder } from '../../lib/recorder';
import { cartFor, seedCase, taxCase } from '../../lib/taxCases';
import { Customer, System } from '../../personas';
import { rzpId } from '../../personas/System';

const cfg = loadConfig();
const rec = new Recorder('invoices.series.L1');
const system = new System(cfg, rec);
const localIt = cfg.target === 'local' ? test : test.skip;

const INV_CASE = taxCase('T1'); // regular store → tax invoice
const BOS_CASE = taxCase('T6'); // composition store → bill of supply
let customer: Customer;
let invStore: Document;
let bosStore: Document;
const invPaid: Paid[] = [];
const bosPaid: Paid[] = [];

beforeAll(async () => {
  customer = await Customer.signIn(cfg, personaAlias(cfg, 'customer1', 'series-customer'), rec);
  invStore = (await seedCase(system, INV_CASE)).store;
  bosStore = (await seedCase(system, BOS_CASE)).store;
});

afterAll(async () => {
  rec.flush();
  await closeDb();
});

const seqOf = (number: string) => Number(number.split('/')[2]);

describe('tax invoice series (WI) of a new store', () => {
  test('the first capture is WI/<FY>/000001', async () => {
    invPaid.push(await captureByWebhook(system, await openCheckout(customer, String(invStore._id), cartFor(INV_CASE))));
    const inv = await invoiceOf(system, invPaid[0].order._id);
    expect(inv.number).toBe(scanGoNumber('INV', 1));
    expect(inv.fy).toBe(financialYear());
  });

  test('a failed capture (amount mismatch) does not use a number', async () => {
    const rzp = await openCheckout(customer, String(invStore._id), cartFor(INV_CASE));
    const eventId = system.eventId('short');
    await system.sendWebhook(system.paymentEvent('payment.captured', { razorpayOrderId: rzp.id, razorpayPaymentId: rzpId('pay'), amountPaise: rzp.amount + 1 }), { eventId });
    expect(await processedOutcome(system, eventId)).toBe('amount_mismatch');
    expect(await system.invoicesForStore(invStore._id)).toHaveLength(1);
  });

  test('5 captures at the same instant get 000002…000006: no gap, no duplicate', async () => {
    const checkouts = [];
    for (let i = 0; i < 5; i += 1) checkouts.push(await openCheckout(customer, String(invStore._id), cartFor(INV_CASE)));
    invPaid.push(...(await Promise.all(checkouts.map((rzp) => captureByWebhook(system, rzp)))));
    const invoices = await Promise.all(invPaid.map((p) => invoiceOf(system, p.order._id)));
    expect(invoices.map((i) => i.number).sort()).toEqual([1, 2, 3, 4, 5, 6].map((n) => scanGoNumber('INV', n)));
  });

  test('the store has exactly these invoices and its series counter is at 6', async () => {
    const all = await system.invoicesForStore(invStore._id);
    expect(all.map((i) => seqOf(i.number))).toEqual([1, 2, 3, 4, 5, 6]);
    const series = await (await system.collection('documentseries')).find({ storeId: invStore._id }).toArray();
    expect(series.map((s) => ({ docType: s.docType, fy: s.fy, prefix: s.prefix, next: s.next, deviceId: s.deviceId ?? null }))).toEqual([
      { docType: 'INV', fy: financialYear(), prefix: 'W', next: 6, deviceId: null },
    ]);
  });

  test('each invoice equals its quote, snapshots the seller, and is linked from its order', async () => {
    for (const p of invPaid) {
      const inv = await invoiceOf(system, p.order._id);
      const pending = (await system.pendingPayment(p.rzp.id))!;
      const q = pending.taxQuote;
      expect(inv.totals).toMatchObject({
        grossPaise: q.totals.grossPaise,
        taxablePaise: q.totals.taxablePaise,
        cgstPaise: q.totals.cgstPaise,
        sgstPaise: q.totals.sgstPaise,
        igstPaise: q.totals.igstPaise,
        taxPaise: q.totals.taxPaise,
        roundOffPaise: q.totals.roundOffPaise,
        grandTotalPaise: p.rzp.amount,
        paidPaise: p.rzp.amount,
        balanceDuePaise: 0,
      });
      const lineSum = inv.lines.reduce((a: number, l: { lineTotalPaise: number }) => a + l.lineTotalPaise, 0);
      expect(lineSum + inv.totals.roundOffPaise).toBe(inv.totals.grandTotalPaise);
      expect(inv.taxSummary).toEqual(q.taxSummary);
      expect(inv.taxEngineVersion).toBe(q.version);
      expect(inv.supplyType).toBe('B2C');
      expect(inv.placeOfSupplyStateCode).toBe(invStore.stateCode);
      expect(inv.sellerProfileIncomplete).toBe(false);
      expect(inv.seller).toMatchObject({
        legalName: invStore.legalName,
        gstin: invStore.gstin,
        stateCode: invStore.stateCode,
        gstScheme: 'regular',
        phone: invStore.phone,
      });
      const order = (await system.ordersFor(p.rzp.id))[0];
      expect(String(order.invoiceId)).toBe(String(inv._id));
      expect(order.invoiceNumber).toBe(inv.number);
    }
  });
});

describe('bill of supply series (WB) is separate', () => {
  test('a composition store issues WB/<FY>/000001, 000002 and no tax', async () => {
    for (let i = 0; i < 2; i += 1) bosPaid.push(await captureByWebhook(system, await openCheckout(customer, String(bosStore._id), cartFor(BOS_CASE))));
    const invoices = await Promise.all(bosPaid.map((p) => invoiceOf(system, p.order._id)));
    expect(invoices.map((i) => i.number).sort()).toEqual([scanGoNumber('BOS', 1), scanGoNumber('BOS', 2)]);
    for (const inv of invoices) {
      expect(inv.docType).toBe('BOS');
      expect(inv.heading).toBe(BOS_CASE.expected.heading);
      expect(inv.totals.taxPaise).toBe(0);
      expect(inv.seller.gstScheme).toBe('composition');
    }
  });
});

describe('audit (WP-07 chain, WP-06 events)', () => {
  test('one invoice.issued event per invoice, seq 1..n with no gap', async () => {
    for (const [store, count] of [[invStore, 6], [bosStore, 2]] as const) {
      const events = await system.auditEvents(store._id);
      expect(events.map((e) => e.seq)).toEqual(Array.from({ length: events.length }, (_, i) => i + 1));
      const issued = events.filter((e) => e.action === 'invoice.issued');
      expect(issued).toHaveLength(count);
      const invoices = await system.invoicesForStore(store._id);
      expect(issued.map((e) => String(e.refId)).sort()).toEqual(invoices.map((i) => String(i._id)).sort());
      expect(issued.map((e) => e.data.number).sort()).toEqual(invoices.map((i) => i.number).sort());
    }
  });

  localIt('the chains verify with jobs/verifyAuditChain.js', () => {
    const r = system.verifyAuditChain([String(invStore._id), String(bosStore._id)]);
    expect({ ok: r.ok, output: r.ok ? '' : r.output }).toEqual({ ok: true, output: '' });
  });

  localIt('changing a stored audit event breaks the chain at that event (POS-SEC-010)', async () => {
    // A throwaway store of its own: the chains above stay intact.
    const { store } = await seedCase(system, INV_CASE);
    await captureByWebhook(system, await openCheckout(customer, String(store._id), cartFor(INV_CASE)));
    expect(system.verifyAuditChain([String(store._id)]).ok).toBe(true);

    // Straight to Mongo (Mongoose refuses the update): what an attacker with DB access would do.
    const events = await system.auditEvents(store._id);
    const first = events[0];
    await (await system.collection('auditevents')).updateOne({ _id: first._id as ObjectId }, { $set: { 'data.grandTotalPaise': 1 } });
    const r = system.verifyAuditChain([String(store._id)]);
    expect(r.ok).toBe(false);
    expect(r.output).toMatch(new RegExp(`${String(store._id)}.*broken at seq ${first.seq}`));
  });
});

test('no response leaked a secret-shaped value', () => {
  expectNoLeaks(rec);
});
