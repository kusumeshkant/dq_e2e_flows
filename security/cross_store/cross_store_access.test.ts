/**
 * Security: cross-store access (PLAN §7 "Cross-store access", TC-19) and the
 * staff permission workflow, for the operations merged so far (WP-08 will add
 * the POS ones: devices, approvals, counter sales).
 *
 * Two stores, A and B, each with its own admin; A has a staff member and a paid
 * order, B has a paid order. Everyone from one store calls the other store's
 * store-scoped mutations and reads: each must be refused (FORBIDDEN, or the
 * exit check's NOT_FOUND, which reveals nothing) and must change nothing.
 *
 * Local only (creates admins and staff in the Auth Emulator).
 */
import { ObjectId } from 'mongodb';
import { loadConfig } from '../../lib/config';
import { applyGstProfile, closeDb, seedProducts } from '../../lib/data';
import { GqlRequestError } from '../../lib/gql';
import { fakeGstin } from '../../lib/gstin';
import { expectNoLeaks } from '../../lib/hop';
import { captureByWebhook, openCheckout, Paid } from '../../lib/payFlow';
import { Recorder } from '../../lib/recorder';
import { tag, tagCode, tagEmail } from '../../lib/run';
import { cartFor, taxCase } from '../../lib/taxCases';
import { Customer, Staff, StoreAdmin, System } from '../../personas';

const cfg = loadConfig();
const rec = new Recorder('security.cross_store.L1');
const system = new System(cfg, rec);
const describeLocal = cfg.target === 'local' ? describe : describe.skip;
const CASE = taxCase('T1');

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

describeLocal('store A vs store B', () => {
  let adminA: StoreAdmin;
  let adminB: StoreAdmin;
  let staffA: Staff;
  let storeA: string;
  let storeB: string;
  let productA: string;
  let productB: string;
  let paidA: Paid;
  let paidB: Paid;
  let qrB: string;

  async function setupStore(admin: StoreAdmin, label: string, seq: number) {
    const s = await admin.createStore({ name: tag(label), storeCode: tagCode(`X${seq}`) });
    await applyGstProfile(cfg, s.id, { gstScheme: 'regular', stateCode: '29', gstin: fakeGstin('29', 7100 + seq) });
    const [p] = await seedProducts(cfg, new ObjectId(s.id), tag, CASE.input.lines.map((l) => ({ barcode: l.key, pricePaise: l.unitPricePaise, mrpPaise: l.mrpPaise ?? null, taxRuleCode: l.rule })));
    return { storeId: s.id, productId: String(p._id) };
  }

  beforeAll(async () => {
    adminA = await StoreAdmin.register(cfg, 'xs-admin-a', rec);
    adminB = await StoreAdmin.register(cfg, 'xs-admin-b', rec);
    ({ storeId: storeA, productId: productA } = await setupStore(adminA, 'Cross Store A', 1));
    ({ storeId: storeB, productId: productB } = await setupStore(adminB, 'Cross Store B', 2));
    const invite = await adminA.inviteStaff(storeA, tagEmail('xs-staff-a'), tag('Staff A'));
    staffA = await Staff.joinWithInvite(cfg, 'xs-staff-a', rec, invite.token);
    const customer = await Customer.signIn(cfg, 'xs-customer', rec);
    paidA = await captureByWebhook(system, await openCheckout(customer, storeA, cartFor(CASE)));
    paidB = await captureByWebhook(system, await openCheckout(customer, storeB, cartFor(CASE)));
    qrB = (await customer.myOrders()).find((o) => o.id === String(paidB.order._id))!.exitQr!;
  });

  describe('admin of B on store A', () => {
    test('inviteStaff to A → FORBIDDEN, no invite stored', async () => {
      expect(await codesOf(adminB.inviteStaff(storeA, tagEmail('xs-planted'), tag('Planted')))).toEqual(['FORBIDDEN']);
      expect(await (await system.collection('staffinvites')).countDocuments({ email: tagEmail('xs-planted') })).toBe(0);
    });

    test("removeStaff of A's staff → FORBIDDEN, they stay staff of A", async () => {
      expect(await codesOf(adminB.removeStaff(staffA.profile.id))).toEqual(['FORBIDDEN']);
      const u = (await system.storedUser(staffA.session.uid))!;
      expect(u.roles).toContain('staff');
      expect(String(u.storeId)).toBe(storeA);
    });

    test('linking itself to store A (upgradeToAdmin) → FORBIDDEN', async () => {
      expect(await codesOf(adminB.linkStore(storeA))).toEqual(['FORBIDDEN']);
    });

    test('a new admin with no store cannot claim store A either → FORBIDDEN', async () => {
      const adminC = await StoreAdmin.register(cfg, 'xs-admin-c', rec);
      expect(await codesOf(adminC.linkStore(storeA))).toEqual(['FORBIDDEN']);
      expect((await system.storedUser(adminC.session.uid))!.storeId ?? null).toBeNull();
    });

    test("reads of A's staff, invites and open orders → FORBIDDEN", async () => {
      for (const [doc, vars] of [
        [`query StoreStaff($s: ID!) { storeStaff(storeId: $s) { id } }`, { s: storeA }],
        [`query PendingInvites($s: ID!) { pendingInvites(storeId: $s) { id } }`, { s: storeA }],
        [`query OpenPaidOrders($s: ID) { openPaidOrders(storeId: $s) { id } }`, { s: storeA }],
      ] as const) {
        const r = await adminB.gql.raw(doc, vars);
        expect({ doc, codes: r.errors.map((e) => e.extensions?.code) }).toEqual({ doc, codes: ['FORBIDDEN'] });
      }
    });

    test("an exit scan of A's order → NOT_FOUND (nothing revealed)", async () => {
      const r = await adminB.gql.raw<{ verifyExit: { outcome: string; order: unknown } }>(
        `query VerifyExit($c: String!) { verifyExit(code: $c) { outcome order { id } } }`,
        { c: `DQX1:${paidA.order.exitCode}` },
      );
      expect(r.data?.verifyExit).toEqual({ outcome: 'NOT_FOUND', order: null });
    });
  });

  describe('staff of A on store B', () => {
    test("exit scan of B's order → NOT_FOUND; completing it → NOT_FOUND and B's order is not exited", async () => {
      expect((await staffA.verifyExit(qrB)).outcome).toBe('NOT_FOUND');
      const lineIds = paidB.order.items.map((i: { _id: ObjectId }) => String(i._id));
      expect((await staffA.completeExit(qrB, lineIds)).outcome).toBe('NOT_FOUND');
      expect((await system.ordersFor(paidB.rzp.id))[0].exitedAt ?? null).toBeNull();
    });

    test("changing B's order status → FORBIDDEN, B's order unchanged", async () => {
      expect(await codesOf(staffA.updateOrderStatus(String(paidB.order._id), 'cancelled'))).toEqual(['FORBIDDEN']);
      expect((await system.ordersFor(paidB.rzp.id))[0].status).toBe('pending');
    });

    test('asking store B for a permission → FORBIDDEN', async () => {
      expect(await codesOf(staffA.requestProductEdit(storeB))).toEqual(['FORBIDDEN']);
    });
  });

  describe('permission workflow (product edit)', () => {
    let requestId: string;
    const rename = async (who: Staff, productId: string, label: string) => {
      const r = await who.renameProduct(productId, tag(label));
      return r.errors.length ? r.errors.map((e) => String(e.extensions?.code)) : ['OK'];
    };

    test('without the permission staff cannot edit a product → FORBIDDEN', async () => {
      expect(await rename(staffA, productA, 'Renamed early')).toEqual(['FORBIDDEN']);
    });

    test('staff asks; the request is pending for store A', async () => {
      const req = await staffA.requestProductEdit(storeA);
      expect(req).toMatchObject({ storeId: storeA, staffId: staffA.profile.id, requestType: 'product_edit', status: 'pending' });
      requestId = req.id;
    });

    /*
     * KNOWN BUG E2E-BUG-01 (found by this suite, handed to T1 on the board):
     * approvePermissionRequest and rejectPermissionRequest check only that the
     * caller is an admin, not that the request belongs to the caller's store
     * (resolvers.js: no requireStoreOwnership; permissionService.approveRequest
     * loads the request by id alone). An admin of store B can grant or refuse
     * permissions for store A's staff on store A.
     * test.failing passes while the bug is there and goes red once it is fixed:
     * then turn these two back into plain tests.
     * Each uses its own request type, so the product-edit workflow below is unaffected.
     */
    test.failing("[E2E-BUG-01] admin of B cannot approve A's request → FORBIDDEN, nothing granted", async () => {
      const req = await staffA.requestPermission(storeA, 'bulk_upload');
      const codes = await codesOf(adminB.approvePermissionRequest(req.id));
      const stored = await (await system.collection('permissionrequests')).findOne({ _id: new ObjectId(req.id) });
      const perm = await (await system.collection('staffpermissions')).findOne({ staffId: new ObjectId(staffA.profile.id), storeId: new ObjectId(storeA) });
      expect({ codes, status: stored!.status, canBulkUpload: !!perm?.canBulkUploadProducts }).toEqual({ codes: ['FORBIDDEN'], status: 'pending', canBulkUpload: false });
    });

    test.failing("[E2E-BUG-01] admin of B cannot reject A's request → FORBIDDEN, still pending", async () => {
      const req = await staffA.requestPermission(storeA, 'discount');
      const codes = await codesOf(adminB.rejectPermissionRequest(req.id));
      const stored = await (await system.collection('permissionrequests')).findOne({ _id: new ObjectId(req.id) });
      expect({ codes, status: stored!.status }).toEqual({ codes: ['FORBIDDEN'], status: 'pending' });
    });

    test('admin of A approves → staff can edit A products, and only A products', async () => {
      const req = await adminA.approvePermissionRequest(requestId, ['canEditProductInfo']);
      expect(req.status).toBe('approved');
      expect(await rename(staffA, productA, 'Renamed by staff')).toEqual(['OK']);
      expect((await (await system.collection('products')).findOne({ _id: new ObjectId(productA) }))!.name).toBe(tag('Renamed by staff'));
      expect(await rename(staffA, productB, 'Renamed across stores')).toEqual(['FORBIDDEN']);
      expect((await (await system.collection('products')).findOne({ _id: new ObjectId(productB) }))!.name).not.toBe(tag('Renamed across stores'));
    });

    test("admin of B cannot revoke A's staff permission → FORBIDDEN", async () => {
      expect(await codesOf(adminB.revokeStaffPermission(staffA.profile.id, storeA, 'product_edit'))).toEqual(['FORBIDDEN']);
    });

    test('admin of A revokes → editing is FORBIDDEN again', async () => {
      await adminA.revokeStaffPermission(staffA.profile.id, storeA, 'product_edit');
      expect(await rename(staffA, productA, 'Renamed after revoke')).toEqual(['FORBIDDEN']);
    });
  });
});

test('no response leaked a secret-shaped value', () => {
  expectNoLeaks(rec);
});
