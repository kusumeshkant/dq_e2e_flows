/**
 * The system persona: things no human does through an app. Seeds and reads
 * back data, sends signed Razorpay webhooks (WP-05) and runs backend jobs.
 */
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { Document, ObjectId } from 'mongodb';
import { assertSafeBackendUrl, GuardError } from '../env/guard';
import type { EnvConfig } from '../lib/config';
import {
  db,
  findStore,
  findUserByUid,
  GstProfile,
  seedGstStore,
  SeedProduct,
  seedProducts,
  seedStore,
} from '../lib/data';
import { GqlClient } from '../lib/gql';
import type { Recorder } from '../lib/recorder';
import { runId, tag, tagCode, uniqueSuffix } from '../lib/run';

export type SignatureMode = 'valid' | 'bad' | 'none';

export interface WebhookResult {
  status: number;
  body: { status?: string; error?: string };
}

/** Razorpay-shaped ids that also carry the run (so webhook events can be cleaned). */
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const rzpId = (prefix: string): string =>
  `${prefix}_E2E${Array.from(randomBytes(11), (b) => ALNUM[b % ALNUM.length]).join('')}`;

export class System {
  /** An unauthenticated client (public queries, and security checks). */
  readonly anonymous: GqlClient;

  constructor(
    readonly cfg: EnvConfig,
    readonly rec: Recorder,
  ) {
    this.anonymous = new GqlClient(cfg, rec, 'anonymous', null);
  }

  // ── Seeds and read-backs ─────────────────────────────────────────────────

  /** A tagged, active store, written to the target's own database. */
  seedStore(label = 'DQ Test Fashion') {
    return seedStore(this.cfg, { name: tag(label), storeCode: tagCode('S') });
  }

  /** A tagged store with a GST profile (WP-04), plus its tagged products. */
  async seedGstStore(label: string, profile: GstProfile, products: SeedProduct[] = []) {
    const store = await seedGstStore(this.cfg, { name: tag(label), storeCode: tagCode('G'), profile });
    const docs = await seedProducts(this.cfg, store._id, tag, products);
    return { store, products: docs };
  }

  storedStore(id: string) {
    return findStore(this.cfg, id);
  }

  storedUser(firebaseUid: string) {
    return findUserByUid(this.cfg, firebaseUid);
  }

  async collection(name: string) {
    return (await db(this.cfg)).collection(name);
  }

  async pendingPayment(razorpayOrderId: string): Promise<Document | null> {
    return (await this.collection('pendingpayments')).findOne({ razorpayOrderId });
  }

  async ordersFor(razorpayOrderId: string): Promise<Document[]> {
    return (await this.collection('orders')).find({ razorpayOrderId }).toArray();
  }

  async invoicesForOrder(orderId: ObjectId | string): Promise<Document[]> {
    return (await this.collection('invoices')).find({ orderId: new ObjectId(orderId) }).toArray();
  }

  async invoicesForStore(storeId: ObjectId | string): Promise<Document[]> {
    return (await this.collection('invoices')).find({ storeId: new ObjectId(storeId) }).sort({ number: 1 }).toArray();
  }

  async webhookEvent(eventId: string): Promise<Document | null> {
    return (await this.collection('webhookevents')).findOne({ eventId });
  }

  async auditEvents(storeId: ObjectId | string): Promise<Document[]> {
    return (await this.collection('auditevents')).find({ storeId: new ObjectId(storeId) }).sort({ seq: 1 }).toArray();
  }

  /** Polls until `probe` returns a truthy value (the webhook is processed after the 200). */
  async waitFor<T>(what: string, probe: () => Promise<T | null | undefined | false>, timeoutMs = 20_000): Promise<T> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const v = await probe();
      if (v) return v;
      if (Date.now() > until) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  // ── Razorpay (WP-05) ─────────────────────────────────────────────────────

  /** A webhook event id tagged with the run: TAGGED_FIELDS.webhookevents cleans it. */
  eventId(label = 'evt'): string {
    return `${label}_${runId()}_${uniqueSuffix()}`;
  }

  /** The signature Razorpay's checkout hands the client: HMAC(key secret, "order|payment"). Local only. */
  checkoutSignature(razorpayOrderId: string, razorpayPaymentId: string): string {
    const secret = this.cfg.razorpay.keySecret;
    if (!secret) throw new Error('no Razorpay key secret for this target (client-callback signing is local only)');
    return createHmac('sha256', secret).update(`${razorpayOrderId}|${razorpayPaymentId}`).digest('hex');
  }

  /** Builds a payment.captured / order.paid / payment.failed body like Razorpay's. */
  paymentEvent(
    event: 'payment.captured' | 'order.paid' | 'payment.failed',
    p: { razorpayOrderId: string; razorpayPaymentId: string; amountPaise: number; currency?: string; errorDescription?: string },
  ): Record<string, unknown> {
    const payment = {
      id: p.razorpayPaymentId,
      entity: 'payment',
      amount: p.amountPaise,
      currency: p.currency ?? 'INR',
      status: event === 'payment.failed' ? 'failed' : 'captured',
      order_id: p.razorpayOrderId,
      method: 'upi',
      captured: event !== 'payment.failed',
      ...(event === 'payment.failed' ? { error_code: 'BAD_REQUEST_ERROR', error_description: p.errorDescription ?? 'Payment failed (E2E)' } : {}),
      created_at: Math.floor(Date.now() / 1000),
    };
    return {
      entity: 'event',
      account_id: 'acc_E2ELOCAL',
      event,
      contains: event === 'order.paid' ? ['payment', 'order'] : ['payment'],
      payload: {
        payment: { entity: payment },
        ...(event === 'order.paid' ? { order: { entity: { id: p.razorpayOrderId, entity: 'order', amount: p.amountPaise, status: 'paid' } } } : {}),
      },
      created_at: Math.floor(Date.now() / 1000),
    };
  }

  /**
   * POSTs to /webhooks/razorpay exactly as Razorpay does: raw JSON body,
   * x-razorpay-signature = HMAC-SHA256(webhook secret, raw body),
   * x-razorpay-event-id. `rawBody` lets a test send bytes that differ from what was signed.
   */
  async sendWebhook(
    payload: Record<string, unknown> | string,
    opts: { eventId?: string | null; signature?: SignatureMode; signBody?: string; noSecretBackend?: boolean } = {},
  ): Promise<WebhookResult> {
    if (opts.noSecretBackend && !this.cfg.noSecretBackendUrl) throw new GuardError('the no-secret backend exists only on the local stack');
    const url = `${opts.noSecretBackend ? this.cfg.noSecretBackendUrl : this.cfg.backendUrl}/webhooks/razorpay`;
    assertSafeBackendUrl(url, this.cfg.target);
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const mode = opts.signature ?? 'valid';
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (mode !== 'none') {
      const secret = this.cfg.razorpay.webhookSecret;
      if (!secret) throw new GuardError('no Razorpay webhook secret for this target (UAT: UAT_RAZORPAY_WEBHOOK_SECRET)');
      const key = mode === 'valid' ? secret : `${secret}-wrong`;
      headers['x-razorpay-signature'] = createHmac('sha256', key).update(opts.signBody ?? raw).digest('hex');
    }
    if (opts.eventId !== null) headers['x-razorpay-event-id'] = opts.eventId ?? this.eventId();
    const started = Date.now();
    const res = await fetch(url, { method: 'POST', headers, body: raw });
    let body: WebhookResult['body'] = {};
    try {
      body = (await res.json()) as WebhookResult['body'];
    } catch {
      body = { error: `non-JSON response (HTTP ${res.status})` };
    }
    this.rec.add({
      persona: 'system',
      operation: `webhook ${typeof payload === 'string' ? 'raw' : String(payload.event)} [${mode}]`,
      variables: { eventId: headers['x-razorpay-event-id'] ?? null },
      status: res.status,
      ms: Date.now() - started,
      response: body,
    });
    return { status: res.status, body };
  }

  // ── Backend jobs (local stack only) ──────────────────────────────────────

  /**
   * Runs de_backend's jobs/verifyAuditChain.js inside the local backend
   * container for the given stores. true = every chain verifies (exit 0).
   * UAT has no shell: there the check waits for WP-08's admin read (PLAN §6).
   */
  verifyAuditChain(storeIds: string[]): { ok: boolean; output: string } {
    if (this.cfg.target !== 'local') throw new GuardError('verifyAuditChain runs only against the local stack');
    const compose = join(__dirname, '..', 'env', 'docker-compose.yml');
    const results = storeIds.map((id) => {
      if (!/^[0-9a-f]{24}$/.test(id)) throw new Error(`not an ObjectId: ${id}`);
      try {
        const out = execFileSync('docker', ['compose', '-f', compose, 'exec', '-T', 'backend', 'node', 'src/jobs/verifyAuditChain.js', id], {
          stdio: ['ignore', 'pipe', 'pipe'],
        }).toString();
        return { ok: true, out };
      } catch (e) {
        const err = e as { stdout?: Buffer; stderr?: Buffer };
        return { ok: false, out: `${err.stdout?.toString() ?? ''}${err.stderr?.toString() ?? ''}` };
      }
    });
    return { ok: results.every((r) => r.ok), output: results.map((r) => r.out.trim()).join('\n') };
  }
}
