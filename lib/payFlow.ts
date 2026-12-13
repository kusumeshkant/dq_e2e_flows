/**
 * Shared steps for "a customer pays a cart": the Razorpay order the server
 * prices, then the capture reaching the backend either by the webhook (no
 * client callback: the app was killed after paying) or by the client callback.
 */
import type { Document } from 'mongodb';
import type { CartLine, Customer, RazorpayOrderView } from '../personas/Customer';
import { rzpId, System } from '../personas/System';

export interface Paid {
  rzp: RazorpayOrderView;
  paymentId: string;
  eventId: string;
  order: Document;
}

/** The customer opens checkout: returns the Razorpay order the server created. */
export function openCheckout(customer: Customer, storeId: string, lines: CartLine[]): Promise<RazorpayOrderView> {
  return customer.createRazorpayOrder(storeId, lines);
}

/** Razorpay captures and sends payment.captured; resolves when the order exists. */
export async function captureByWebhook(system: System, rzp: RazorpayOrderView, opts: { paymentId?: string; eventId?: string } = {}): Promise<Paid> {
  const paymentId = opts.paymentId ?? rzpId('pay');
  const eventId = opts.eventId ?? system.eventId('captured');
  const res = await system.sendWebhook(
    system.paymentEvent('payment.captured', { razorpayOrderId: rzp.id, razorpayPaymentId: paymentId, amountPaise: rzp.amount }),
    { eventId },
  );
  if (res.status !== 200 || res.body.status !== 'received') {
    throw new Error(`webhook for ${rzp.id} answered ${res.status} ${JSON.stringify(res.body)}`);
  }
  const order = await system.waitFor(`order for ${rzp.id}`, async () => (await system.ordersFor(rzp.id))[0]);
  return { rzp, paymentId, eventId, order };
}

/** Waits until the stored webhook event has been processed; returns its outcome. */
export async function processedOutcome(system: System, eventId: string): Promise<string> {
  const ev = await system.waitFor(`webhook event ${eventId} processed`, async () => {
    const e = await system.webhookEvent(eventId);
    return e && e.processedAt ? e : null;
  });
  return String(ev.outcome);
}

/** Waits for the scan-and-go invoice of an order (issued in the same request path). */
export function invoiceOf(system: System, orderId: unknown): Promise<Document> {
  return system.waitFor(`invoice for order ${String(orderId)}`, async () => (await system.invoicesForOrder(String(orderId)))[0]);
}

/** Current financial year as invoices print it ("2627" for Apr 2026 – Mar 2027), IST. */
export function financialYear(now = new Date()): string {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() + 1 >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, '0')}${String((start + 1) % 100).padStart(2, '0')}`;
}

/** W = scan-and-go prefix; I = tax invoice, B = bill of supply (seriesService). */
export function scanGoNumber(docType: 'INV' | 'BOS', seq: number, fy = financialYear()): string {
  return `W${docType === 'INV' ? 'I' : 'B'}/${fy}/${String(seq).padStart(6, '0')}`;
}
