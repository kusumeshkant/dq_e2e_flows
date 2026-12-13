/**
 * Totals (WP-02 engine, WP-04 scan-and-go pricing) — PLAN §6 "Totals", TC-01…03.
 *
 * For each selected fixture case: a tagged store with the case's GST scheme and
 * state, one product per line at the case's tax-inclusive price, MRP and rule.
 * The customer sends ONLY barcodes and quantities (plus junk name/price, which
 * the server must ignore). Hops checked:
 *   1. createRazorpayOrder.amount (what Razorpay will charge) == fixture grand total
 *   2. PendingPayment.taxQuote + per-line split == the fixture's engine output, every field
 *   3. negative carts are refused with the engine's codes, and nothing is stored
 *
 * Case list: one per distinct behaviour, kept short on purpose: the backend allows
 * 200 GraphQL requests per IP per 15 min and the whole suite shares that budget.
 */
import { ObjectId } from 'mongodb';
import { loadConfig, personaAlias } from '../../lib/config';
import { closeDb } from '../../lib/data';
import { GqlRequestError } from '../../lib/gql';
import { expectNoLeaks } from '../../lib/hop';
import { Recorder } from '../../lib/recorder';
import { cartFor, expectedQuoteView, scanGoCases, seedCase, storedQuoteView, taxCase } from '../../lib/taxCases';
import { Customer, System } from '../../personas';

const cfg = loadConfig();
const rec = new Recorder('totals.scan_go.L1');
const system = new System(cfg, rec);
let customer: Customer;

/** id → why it is in the list. */
const CASES: Record<string, string> = {
  T1: 'apparel slab, low side → 5 %',
  T2: 'apparel slab, high side → 18 %',
  T4: 'slab boundary: inclusive ₹2,625.00 stays 5 %',
  T4b: 'dead band → 18 % + DEAD_BAND warning',
  T6: 'composition store → bill of supply with heading, no tax',
  'T6-unreg': 'unregistered store → bill of supply, no tax, no rule needed',
  T9: 'price = MRP → grand total = MRP (tax-inclusive, never added on top)',
  T10: '3 × odd paise, no paisa lost',
  'T10-slab': 'quantity on the slab: per piece, not per line',
  'S-qty-per-piece': 'qty 2 at the boundary: slab tested per piece',
  'S-mixed-bill': 'one bill, a 5 % line and an 18 % line',
  'R-summary-groups': 'five rates incl. exempt: tax summary grouped by rate',
  'R-odd-split': 'odd GST → CGST floor, SGST the extra paisa',
  'D-no-mrp': 'no MRP on the product → no MRP check',
  'G-rate-GST_40-123457': 'the 40 % rate',
  'G-random-057': 'three lines, mixed apparel/footwear, quantities 1-2',
};

beforeAll(async () => {
  customer = await Customer.signIn(cfg, personaAlias(cfg, 'customer1', 'totals-customer'), rec);
});

afterAll(async () => {
  rec.flush();
  await closeDb();
});

test('the selected cases are all reproducible by a scan-and-go cart', () => {
  const reproducible = new Set(scanGoCases().map((c) => c.id));
  expect(Object.keys(CASES).filter((id) => !reproducible.has(id))).toEqual([]);
});

describe.each(Object.entries(CASES))('fixture case %s (%s)', (id) => {
  test('Razorpay amount and stored tax quote equal the engine fixture', async () => {
    const c = taxCase(id);
    const { store } = await seedCase(system, c);

    const rzp = await customer.createRazorpayOrder(String(store._id), cartFor(c));
    expect(rzp.currency).toBe('INR');
    expect(rzp.amount).toBe(c.expected.totals.grandTotalPaise);

    const pending = await system.pendingPayment(rzp.id);
    expect(pending).not.toBeNull();
    expect(String(pending!.storeId)).toBe(String(store._id));
    expect(String(pending!.userId)).toBe(customer.profile.id);
    expect(pending!.status).toBe('pending');
    expect(storedQuoteView(pending!)).toEqual(expectedQuoteView(c));
  });
});

describe('carts the engine must refuse', () => {
  const code = async (p: Promise<unknown>): Promise<string[]> => {
    try {
      await p;
    } catch (e) {
      if (e instanceof GqlRequestError) return e.codes;
      throw e;
    }
    return ['<no error>'];
  };

  let storeId: string;
  beforeAll(async () => {
    const { store } = await system.seedGstStore('Tax refusals', { gstScheme: 'regular', stateCode: '29', gstin: '29ETEST0001T1ZZ' }, [
      { barcode: 'NO-RULE', pricePaise: 50000, mrpPaise: 50000, taxRuleCode: null },
      { barcode: 'ABOVE-MRP', pricePaise: 60000, mrpPaise: 50000, taxRuleCode: 'GST_18' },
      { barcode: 'OK', pricePaise: 50000, mrpPaise: 50000, taxRuleCode: 'GST_18', stock: 2 },
    ]);
    storeId = String(store._id);
  });

  test('a product with no tax rule in a registered store → PRODUCT_TAX_MISSING', async () => {
    expect(await code(customer.createRazorpayOrder(storeId, [{ barcode: 'NO-RULE', quantity: 1 }]))).toEqual(['PRODUCT_TAX_MISSING']);
  });

  test('a price above MRP → PRICE_ABOVE_MRP', async () => {
    expect(await code(customer.createRazorpayOrder(storeId, [{ barcode: 'ABOVE-MRP', quantity: 1 }]))).toEqual(['PRICE_ABOVE_MRP']);
  });

  test('more than the stock → OUT_OF_STOCK; an unknown barcode → PRODUCT_UNAVAILABLE', async () => {
    expect(await code(customer.createRazorpayOrder(storeId, [{ barcode: 'OK', quantity: 3 }]))).toEqual(['OUT_OF_STOCK']);
    expect(await code(customer.createRazorpayOrder(storeId, [{ barcode: 'NOT-IN-CATALOGUE', quantity: 1 }]))).toEqual(['PRODUCT_UNAVAILABLE']);
  });

  test('quantity 0 or 100 → BAD_USER_INPUT (it would lower the total)', async () => {
    for (const quantity of [0, 100]) {
      expect(await code(customer.createRazorpayOrder(storeId, [{ barcode: 'OK', quantity }]))).toEqual(['BAD_USER_INPUT']);
    }
  });

  test('no refused cart left a pending payment behind', async () => {
    const left = await (await system.collection('pendingpayments')).countDocuments({ storeId: new ObjectId(storeId) });
    expect(left).toBe(0);
  });
});

test('no response leaked a secret-shaped value', () => {
  expectNoLeaks(rec);
});
