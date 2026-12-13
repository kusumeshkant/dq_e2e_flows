import { randomUUID } from 'node:crypto';
import { GuardError } from '../env/guard';
import type { EnvConfig } from '../lib/config';
import type { Recorder } from '../lib/recorder';
import { ORDER_FIELDS, OrderView } from './Customer';
import { Persona } from './Persona';
import { PERMISSION_REQUEST_FIELDS, PermissionRequestView } from './StoreAdmin';

export type ExitOutcome =
  | 'OK_TO_EXIT'
  | 'EXITED'
  | 'ALREADY_EXITED'
  | 'CANCELLED'
  | 'NOT_PAID'
  | 'OWN_ORDER'
  | 'FLAGGED'
  | 'LINES_NOT_VERIFIED'
  | 'NOT_FOUND';

export interface ExitResultView {
  outcome: ExitOutcome;
  message: string;
  order: OrderView | null;
  exitedAt: string | null;
  exitedByName: string | null;
}

const EXIT_RESULT = `outcome message exitedAt exitedByName order { ${ORDER_FIELDS} }`;

/** Exit-check staff on dq_staff. */
export class Staff extends Persona {
  static async signIn(cfg: EnvConfig, alias: string, rec: Recorder): Promise<Staff> {
    return new Staff(await Persona.open(cfg, alias, rec, 'STAFF'));
  }

  /**
   * Local only: a brand-new staff member joining with an invite code, the way
   * dq_staff does it (registerAsCustomer creates the user, then acceptInvite).
   * The account's email must be the invited one: tagEmail(alias).
   */
  static async joinWithInvite(cfg: EnvConfig, alias: string, rec: Recorder, inviteToken: string): Promise<Staff> {
    if (cfg.target !== 'local') throw new GuardError('new staff accounts are created only on the local stack (UAT: fixed accounts, D2)');
    return new Staff(
      await Persona.open(cfg, alias, rec, 'STAFF', async (gql) => {
        await gql.request(`mutation RegisterAsCustomer { registerAsCustomer { id } }`);
        await gql.request(`mutation AcceptInvite($t: String!) { acceptInvite(token: $t) { id roles storeId } }`, { t: inviteToken });
      }),
    );
  }

  /** Scans the customer's exit QR. */
  async verifyExit(code: string): Promise<ExitResultView> {
    const r = await this.gql.request<{ verifyExit: ExitResultView }>(`query VerifyExit($c: String!) { verifyExit(code: $c) { ${EXIT_RESULT} } }`, { c: code });
    return r.verifyExit;
  }

  /** Ticks every line and lets the customer out. requestId makes a retry safe. */
  async completeExit(code: string, verifiedLineIds: string[], requestId = randomUUID()): Promise<ExitResultView> {
    const r = await this.gql.request<{ completeExit: ExitResultView }>(
      `mutation CompleteExit($c: String!, $l: [ID!]!, $r: String!) { completeExit(code: $c, verifiedLineIds: $l, requestId: $r) { ${EXIT_RESULT} } }`,
      { c: code, l: verifiedLineIds, r: requestId },
    );
    return r.completeExit;
  }

  async updateOrderStatus(orderId: string, status: string): Promise<OrderView> {
    const r = await this.gql.request<{ updateOrderStatus: OrderView }>(
      `mutation UpdateOrderStatus($o: ID!, $s: String!) { updateOrderStatus(orderId: $o, status: $s) { ${ORDER_FIELDS} } }`,
      { o: orderId, s: status },
    );
    return r.updateOrderStatus;
  }

  /** Asks the store admin for a permission (dq_staff "Request access"). */
  async requestPermission(
    storeId: string,
    requestType: 'product_edit' | 'discount' | 'bulk_upload',
    reason = 'E2E: needed for the shift',
  ): Promise<PermissionRequestView> {
    const r = await this.gql.request<{ requestPermission: PermissionRequestView }>(
      `mutation RequestPermission($s: ID!, $t: String!, $r: String!, $d: Float, $p: [String!]) {
         requestPermission(storeId: $s, requestType: $t, reason: $r, requestedMaxDiscountPercent: $d, requestedProductPerms: $p) { ${PERMISSION_REQUEST_FIELDS} }
       }`,
      {
        s: storeId,
        t: requestType,
        r: reason,
        d: requestType === 'discount' ? 10 : null,
        p: requestType === 'product_edit' ? ['canEditProductInfo'] : null,
      },
    );
    return r.requestPermission;
  }

  requestProductEdit(storeId: string): Promise<PermissionRequestView> {
    return this.requestPermission(storeId, 'product_edit');
  }

  /** Product edit screen: rename a product (needs canEditProductInfo). */
  renameProduct(productId: string, name: string) {
    return this.gql.raw<{ updateProduct: { id: string; name: string } | null }>(
      `mutation UpdateProduct($id: ID!, $n: String) { updateProduct(id: $id, name: $n) { id name } }`,
      { id: productId, n: name },
    );
  }
}
