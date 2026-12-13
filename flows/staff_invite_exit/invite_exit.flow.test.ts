/**
 * Staff invite + exit check (existing, Tasks 6/6b) and the WP-07 parts
 * reachable before WP-08: removal ends staff rights, audited — PLAN §5 flows 1/6.
 *
 * Local only: it creates an admin, a staff member and a customer in the Auth
 * Emulator. On UAT the same steps need the fixed accounts (D2) and run once
 * the founder has added them.
 *
 *   admin registers → creates a store (API) → GST profile + products (seed)
 *   admin invites → staff joins with the code → customer pays (webhook)
 *   staff scans the exit QR → ticks every line → customer exits
 * Hops checked: invite ↔ staffinvites, joined user ↔ users, myOrders exit QR ↔
 * verifyExit ↔ completeExit ↔ orders (exitedAt, method, by), invoice unchanged
 * by exit and cancel (TC-24), removal ↔ users / staffpermissions / auditevents.
 */
import type { Document } from 'mongodb';
import { ObjectId } from 'mongodb';
import { loadConfig } from '../../lib/config';
import { applyGstProfile, closeDb, seedProducts } from '../../lib/data';
import { GqlRequestError } from '../../lib/gql';
import { fakeGstin } from '../../lib/gstin';
import { expectApiMatchesDb, expectNoLeaks } from '../../lib/hop';
import { captureByWebhook, invoiceOf, openCheckout, Paid } from '../../lib/payFlow';
import { Recorder } from '../../lib/recorder';
import { tag, tagCode, tagEmail } from '../../lib/run';
import { cartFor, taxCase } from '../../lib/taxCases';
import { Customer, Staff, StoreAdmin, System } from '../../personas';
import type { StaffInviteView } from '../../personas';

const cfg = loadConfig();
const rec = new Recorder('staff.invite_exit.L1');
const system = new System(cfg, rec);
const describeLocal = cfg.target === 'local' ? describe : describe.skip;

const CASE = taxCase('S-mixed-bill'); // two lines: the exit check must tick both

async function codesOf(p: Promise<unknown>): Promise<string[]> {
  try {
    await p;
  } catch (e) {
    if (e instanceof GqlRequestError) return e.codes;
    throw e;
  }
  return ['<no error>'];
}

afterAll(async () => {
  rec.flush();
  await closeDb();
});

describeLocal('invite → join → pay → exit → remove', () => {
  let admin: StoreAdmin;
  let storeId: string;
  let invite: StaffInviteView;
  let staff: Staff;
  let customer: Customer;
  let paid: Paid;
  let exitQr: string;
  let invoiceBefore: Document;

  beforeAll(async () => {
    admin = await StoreAdmin.register(cfg, 'ix-admin', rec);
    const store = await admin.createStore({ name: tag('Invite Exit Store'), storeCode: tagCode('IX') });
    storeId = store.id;
    await applyGstProfile(cfg, storeId, { gstScheme: 'regular', stateCode: '29', gstin: fakeGstin('29', 7001) });
    await seedProducts(cfg, new ObjectId(storeId), tag, CASE.input.lines.map((l) => ({ barcode: l.key, pricePaise: l.unitPricePaise, mrpPaise: l.mrpPaise ?? null, taxRuleCode: l.rule })));
    customer = await Customer.signIn(cfg, 'ix-customer', rec);
  });

  test('the admin owns the store it created', () => {
    expect(admin.profile.roles).toContain('admin');
    expect(admin.profile.storeId).toBe(storeId);
  });

  test('the admin invites a staff member: a 48 h, unused invite for that email and store', async () => {
    invite = await admin.inviteStaff(storeId, tagEmail('ix-staff'), tag('Exit Staff'));
    expect(invite).toMatchObject({ email: tagEmail('ix-staff'), storeId, used: false });
    // A Date field without a resolver reaches the client as epoch milliseconds in a string.
    const expires = /^\d+$/.test(invite.expiresAt) ? Number(invite.expiresAt) : Date.parse(invite.expiresAt);
    const hours = (expires - Date.now()) / 3600_000;
    expect(hours).toBeGreaterThan(47);
    expect(hours).toBeLessThanOrEqual(48);
    const stored = await (await system.collection('staffinvites')).findOne({ _id: new ObjectId(invite.id) });
    expectApiMatchesDb('inviteStaff ↔ staffinvites', { ...invite }, stored, { id: '_id', email: 'email', name: 'name', token: 'token', used: 'used' });
    expect(String(stored!.storeId)).toBe(storeId);
  });

  test('a second active invite for the same email is refused', async () => {
    await expect(admin.inviteStaff(storeId, tagEmail('ix-staff'), tag('Exit Staff'))).rejects.toThrow(/active invite already exists/);
  });

  test('the invited person joins with the code: staff of this store, invite used', async () => {
    staff = await Staff.joinWithInvite(cfg, 'ix-staff', rec, invite.token);
    expect(staff.profile.roles).toContain('staff');
    expect(staff.profile.storeId).toBe(storeId);
    const stored = await (await system.collection('staffinvites')).findOne({ _id: new ObjectId(invite.id) });
    expect(stored!.used).toBe(true);
  });

  test('the same code cannot be used again by someone else', async () => {
    await expect(Staff.joinWithInvite(cfg, 'ix-intruder', rec, invite.token)).rejects.toThrow(/already been used/);
    const intruder = await (await system.collection('users')).findOne({ email: tagEmail('ix-intruder') });
    expect(intruder?.roles ?? []).not.toContain('staff');
    expect(intruder?.storeId ?? null).toBeNull();
  });

  test('the customer pays (webhook) and gets an exit QR', async () => {
    paid = await captureByWebhook(system, await openCheckout(customer, storeId, cartFor(CASE)));
    const mine = (await customer.myOrders()).find((o) => o.id === String(paid.order._id))!;
    expect(mine.exitQr).toMatch(/^DQX1:[0-9A-Z]+$/);
    exitQr = mine.exitQr!;
    invoiceBefore = await invoiceOf(system, paid.order._id);
  });

  test('staff scan: OK_TO_EXIT, the right order, and no exit QR shown to staff', async () => {
    const r = await staff.verifyExit(exitQr);
    expect(r.outcome).toBe('OK_TO_EXIT');
    expect(r.order?.id).toBe(String(paid.order._id));
    expect(r.order?.exitQr).toBeNull();
    expect(r.order?.items).toHaveLength(CASE.input.lines.length);
    expect(Math.round(r.order!.grandTotal * 100)).toBe(paid.rzp.amount);
  });

  test('the code works typed by hand: lower case, spaces, no prefix', async () => {
    const code = exitQr.slice('DQX1:'.length).toLowerCase();
    const spaced = code.replace(/(.{4})/g, '$1 ').trim();
    expect((await staff.verifyExit(spaced)).outcome).toBe('OK_TO_EXIT');
  });

  test('ticking only some lines → LINES_NOT_VERIFIED, the customer is not let out', async () => {
    const lines = (await staff.verifyExit(exitQr)).order!.items.map((i) => i.id!);
    const r = await staff.completeExit(exitQr, lines.slice(0, 1));
    expect(r.outcome).toBe('LINES_NOT_VERIFIED');
    expect((await system.ordersFor(paid.rzp.id))[0].exitedAt ?? null).toBeNull();
  });

  test('ticking every line → EXITED; stored on the order; the QR is spent', async () => {
    const lines = (await staff.verifyExit(exitQr)).order!.items.map((i) => i.id!);
    const r = await staff.completeExit(exitQr, lines);
    expect(r.outcome).toBe('EXITED');
    const o = (await system.ordersFor(paid.rzp.id))[0];
    expect(o.exitedAt).toBeTruthy();
    expect(o.exitMethod).toBe('qr');
    expect((await staff.verifyExit(exitQr)).outcome).toBe('ALREADY_EXITED');
    const mine = (await customer.myOrders()).find((x) => x.id === String(paid.order._id))!;
    expect(mine.exitQr).toBeNull();
    expect(mine.exitedAt).toBeTruthy();
  });

  test('the exit did not change the issued invoice (TC-24)', async () => {
    expect(await invoiceOf(system, paid.order._id)).toEqual(invoiceBefore);
  });

  test('staff cannot let themself out with their own order → OWN_ORDER', async () => {
    const shopper = await Customer.as(staff);
    const own = await captureByWebhook(system, await openCheckout(shopper, storeId, cartFor(CASE)));
    const qr = (await shopper.myOrders()).find((o) => o.id === String(own.order._id))!.exitQr!;
    expect((await staff.verifyExit(qr)).outcome).toBe('OWN_ORDER');

    // ... and cancelling that order leaves its issued invoice exactly as it was (TC-24).
    const before = await invoiceOf(system, own.order._id);
    await staff.updateOrderStatus(String(own.order._id), 'cancelled');
    expect((await staff.verifyExit(qr)).outcome).toBe('CANCELLED');
    expect(await invoiceOf(system, own.order._id)).toEqual(before);
  });

  test('the admin removes the staff member: roles, store and permissions gone, audited', async () => {
    expect(await admin.removeStaff(staff.profile.id)).toBe(true);
    const u = (await system.storedUser(staff.session.uid))!;
    expect(u.roles).not.toContain('staff');
    expect(u.storeId ?? null).toBeNull();
    const perms = await (await system.collection('staffpermissions')).find({ staffId: new ObjectId(staff.profile.id) }).toArray();
    for (const p of perms) {
      expect(p).toMatchObject({ canEditProductInfo: false, canAddProduct: false, canDeleteProduct: false, canBulkUploadProducts: false, canDiscount: false });
    }
    const removed = (await system.auditEvents(storeId)).filter((e) => e.action === 'staff.removed');
    expect(removed.map((e) => [String(e.refId), e.data.removedRoles])).toEqual([[staff.profile.id, ['staff']]]);
  });

  test('after removal the staff app refuses them and an exit scan is FORBIDDEN', async () => {
    const gate = await staff.gql.raw(`query ValidateAppAccess($a: String!) { validateAppAccess(appId: $a) { id } }`, { a: 'STAFF' });
    expect(gate.errors.map((e) => e.extensions?.code)).toEqual(['FORBIDDEN']);
    expect(await codesOf(staff.verifyExit(exitQr))).toEqual(['FORBIDDEN']);
  });

  test("the store's audit chain verifies (invoice.issued + staff.removed)", async () => {
    const actions = (await system.auditEvents(storeId)).map((e) => e.action);
    expect(actions.filter((a) => a === 'invoice.issued')).toHaveLength(2);
    const r = system.verifyAuditChain([storeId]);
    expect({ ok: r.ok, output: r.ok ? '' : r.output }).toEqual({ ok: true, output: '' });
  });
});

test('no response leaked a secret-shaped value', () => {
  expectNoLeaks(rec);
});
