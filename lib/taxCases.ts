/**
 * The GST oracle (PLAN §6 Totals): de_backend's own fixture
 * (fixtures/tax/tax_cases.json, a byte copy checked by tests/harness/tax_fixture.test.ts).
 *
 * A scan-and-go cart can reproduce a fixture case when it has no line, offer
 * or bill discounts, no buyer state, round-off "none" (scan-and-go never
 * rounds, cartQuoteService SCAN_GO_ROUND_OFF), whole quantities 1..99,
 * distinct barcodes and only rules the stack has seeded and in force today.
 */
import type { Document } from 'mongodb';
import type { CartLine } from '../personas/Customer';
import type { System } from '../personas/System';
import type { GstScheme } from './data';
import { fakeGstin } from './gstin';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const FIXTURE = require('../fixtures/tax/tax_cases.json') as TaxFixture;

export interface FixtureLine {
  key: string;
  qty: number;
  unitPricePaise: number;
  mrpPaise?: number | null;
  rule: string | null;
  lineDiscountPaise?: number;
}

export interface ExpectedLine {
  key: string;
  qty: number;
  ratePercent: number;
  cessPercent: number;
  billDiscountSharePaise: number;
  lineTotalPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  taxPaise: number;
  [k: string]: unknown;
}

export interface TaxCase {
  id: string;
  title: string;
  input: { scheme: GstScheme; storeStateCode: string; buyerStateCode: string | null; roundOff: string; lines: FixtureLine[]; offers?: unknown; billDiscount?: unknown };
  expected: {
    version: string;
    docType: string;
    heading: string | null;
    interState: boolean;
    placeOfSupplyStateCode: string;
    lines: ExpectedLine[];
    totals: Record<string, number>;
    taxSummary: unknown[];
    warnings: unknown[];
  };
}

interface TaxFixture {
  engineVersion: string;
  cases: TaxCase[];
}

/** Rules in force on the stack today (de_backend migration 003; the *_1000, 12 % and 28 % rules ended 21 Sep 2025, TEST_* are fixture-only). */
export const LIVE_RULES = new Set(['GST_0', 'GST_3', 'GST_5', 'GST_18', 'GST_40', 'EXEMPT', 'APPAREL_SLAB_2500', 'FOOTWEAR_SLAB_2500']);

export function isScanGoCase(c: TaxCase): boolean {
  const i = c.input;
  return (
    !!c.expected &&
    i.roundOff === 'none' &&
    i.buyerStateCode == null &&
    !i.billDiscount &&
    !i.offers &&
    new Set(i.lines.map((l) => l.key)).size === i.lines.length &&
    i.lines.every((l) => !l.lineDiscountPaise && Number.isInteger(l.qty) && l.qty >= 1 && l.qty <= 99 && l.unitPricePaise > 0 && (l.rule == null || LIVE_RULES.has(l.rule))) &&
    c.expected.totals.grandTotalPaise >= 100
  );
}

export function taxCase(id: string): TaxCase {
  const c = FIXTURE.cases.find((x) => x.id === id);
  if (!c) throw new Error(`tax fixture has no case ${id}`);
  if (!isScanGoCase(c)) throw new Error(`tax case ${id} cannot be reproduced by a scan-and-go cart`);
  return c;
}

export function scanGoCases(): TaxCase[] {
  return FIXTURE.cases.filter(isScanGoCase);
}

export function cartFor(c: TaxCase): CartLine[] {
  return c.input.lines.map((l) => ({ barcode: l.key, quantity: l.qty }));
}

let gstinSeq = 0;

/** A tagged store with this case's scheme and state, and one product per line. */
export async function seedCase(system: System, c: TaxCase) {
  const i = c.input;
  gstinSeq += 1;
  return system.seedGstStore(
    `Tax ${c.id}`,
    { gstScheme: i.scheme, stateCode: i.storeStateCode, ...(i.scheme === 'unregistered' ? {} : { gstin: fakeGstin(i.storeStateCode, (process.pid * 10 + gstinSeq) % 10000) }) },
    i.lines.map((l) => ({ barcode: l.key, pricePaise: l.unitPricePaise, mrpPaise: l.mrpPaise ?? null, taxRuleCode: l.rule })),
  );
}

const LINE_FIELDS = ['ratePercent', 'cessPercent', 'lineTotalPaise', 'taxablePaise', 'cgstPaise', 'sgstPaise', 'igstPaise', 'cessPaise', 'taxPaise'] as const;
const QUOTE_FIELDS = ['version', 'docType', 'heading', 'interState', 'placeOfSupplyStateCode', 'totals', 'taxSummary', 'warnings'] as const;

/** What the backend stored for the cart, in the fixture's shape, for one toEqual. */
export function storedQuoteView(pending: Document): Record<string, unknown> {
  const q = pending.taxQuote ?? {};
  return {
    amountPaise: pending.amountPaise,
    ...Object.fromEntries(QUOTE_FIELDS.map((k) => [k, q[k]])),
    lines: (pending.items as Document[]).map((it) => ({
      key: it.barcode,
      qty: it.quantity,
      billDiscountSharePaise: it.discountPaise ?? 0,
      ...Object.fromEntries(LINE_FIELDS.map((k) => [k, it[k]])),
    })),
  };
}

/** The fixture's expected output in the same shape. */
export function expectedQuoteView(c: TaxCase): Record<string, unknown> {
  const e = c.expected;
  return {
    amountPaise: e.totals.grandTotalPaise,
    ...Object.fromEntries(QUOTE_FIELDS.map((k) => [k, e[k]])),
    lines: e.lines.map((l) => ({
      key: l.key,
      qty: l.qty,
      billDiscountSharePaise: l.billDiscountSharePaise ?? 0,
      ...Object.fromEntries(LINE_FIELDS.map((k) => [k, l[k]])),
    })),
  };
}
