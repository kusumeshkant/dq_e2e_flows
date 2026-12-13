import { GuardError } from '../env/guard';
import type { EnvConfig } from '../lib/config';
import type { Recorder } from '../lib/recorder';
import { ORDER_FIELDS, OrderView } from './Customer';
import { Persona, Profile } from './Persona';

export interface StaffInviteView {
  id: string;
  email: string;
  name: string;
  storeId: string;
  storeName: string | null;
  token: string;
  expiresAt: string;
  used: boolean;
}

export interface AdminStoreView {
  id: string;
  name: string;
  storeCode: string | null;
  isActive: boolean | null;
}

export interface PermissionRequestView {
  id: string;
  staffId: string;
  storeId: string;
  requestType: string;
  status: string;
  grantedProductPerms: string[] | null;
}

export const PERMISSION_REQUEST_FIELDS = 'id staffId storeId requestType status grantedProductPerms';

/** Store owner / admin on dq_admin. */
export class StoreAdmin extends Persona {
  static async signIn(cfg: EnvConfig, alias: string, rec: Recorder): Promise<StoreAdmin> {
    return new StoreAdmin(await Persona.open(cfg, alias, rec, 'ADMIN'));
  }

  /** Local only: a brand-new admin, registered the way dq_admin's sign-up does (registerAdmin). */
  static async register(cfg: EnvConfig, alias: string, rec: Recorder): Promise<StoreAdmin> {
    if (cfg.target !== 'local') throw new GuardError('new admin accounts are created only on the local stack (UAT: fixed accounts, D2)');
    return new StoreAdmin(
      await Persona.open(cfg, alias, rec, 'ADMIN', async (gql) => {
        await gql.request(`mutation RegisterAdmin { registerAdmin { id roles } }`);
      }),
    );
  }

  /** Re-reads the admin's own profile (storeId changes when the first store is created). */
  async refreshProfile(): Promise<Profile> {
    const r = await this.gql.request<{ validateAppAccess: Profile }>(
      `query ValidateAppAccess($appId: String!) { validateAppAccess(appId: $appId) { id name email roles storeId } }`,
      { appId: 'ADMIN' },
    );
    Object.assign(this.profile, r.validateAppAccess);
    return this.profile;
  }

  async createStore(s: { name: string; storeCode: string; address?: string; lat?: number; lon?: number }): Promise<AdminStoreView> {
    const r = await this.gql.request<{ createStore: AdminStoreView }>(
      `mutation CreateStore($name: String!, $address: String!, $lat: Float!, $lon: Float!, $code: String) {
         createStore(name: $name, address: $address, lat: $lat, lon: $lon, storeCode: $code) { id name storeCode isActive }
       }`,
      { name: s.name, address: s.address ?? 'E2E test address, Bengaluru', lat: s.lat ?? 12.9716, lon: s.lon ?? 77.5946, code: s.storeCode },
    );
    // dq_admin onboarding links the admin to the new store right after creating it.
    await this.linkStore(r.createStore.id);
    await this.refreshProfile();
    return r.createStore;
  }

  /** Onboarding step 2 (upgradeToAdmin): link this admin to a store it created. */
  async linkStore(storeId: string) {
    const r = await this.gql.request<{ upgradeToAdmin: Profile }>(
      `mutation UpgradeToAdmin($s: ID!) { upgradeToAdmin(storeId: $s) { id roles storeId } }`,
      { s: storeId },
    );
    return r.upgradeToAdmin;
  }

  async inviteStaff(storeId: string, email: string, name: string): Promise<StaffInviteView> {
    const r = await this.gql.request<{ inviteStaff: StaffInviteView }>(
      `mutation InviteStaff($email: String!, $name: String!, $storeId: ID!) {
         inviteStaff(email: $email, name: $name, storeId: $storeId) { id email name storeId storeName token expiresAt used }
       }`,
      { email, name, storeId },
    );
    return r.inviteStaff;
  }

  async removeStaff(userId: string): Promise<boolean> {
    const r = await this.gql.request<{ removeStaff: boolean }>(`mutation RemoveStaff($u: ID!) { removeStaff(userId: $u) }`, { u: userId });
    return r.removeStaff;
  }

  async approvePermissionRequest(requestId: string, grantedProductPerms?: string[]): Promise<PermissionRequestView> {
    const r = await this.gql.request<{ approvePermissionRequest: PermissionRequestView }>(
      `mutation ApprovePermissionRequest($id: ID!, $perms: [String!]) {
         approvePermissionRequest(requestId: $id, grantedProductPerms: $perms) { ${PERMISSION_REQUEST_FIELDS} }
       }`,
      { id: requestId, perms: grantedProductPerms ?? null },
    );
    return r.approvePermissionRequest;
  }

  async rejectPermissionRequest(requestId: string, reviewNote = 'E2E: not now'): Promise<PermissionRequestView> {
    const r = await this.gql.request<{ rejectPermissionRequest: PermissionRequestView }>(
      `mutation RejectPermissionRequest($id: ID!, $n: String) { rejectPermissionRequest(requestId: $id, reviewNote: $n) { ${PERMISSION_REQUEST_FIELDS} } }`,
      { id: requestId, n: reviewNote },
    );
    return r.rejectPermissionRequest;
  }

  async revokeStaffPermission(staffId: string, storeId: string, permissionType: 'discount' | 'product_edit' | 'bulk_upload') {
    const r = await this.gql.request<{ revokeStaffPermission: { canEditProductInfo: boolean } | null }>(
      `mutation RevokeStaffPermission($s: ID!, $st: ID!, $t: String!) {
         revokeStaffPermission(staffId: $s, storeId: $st, permissionType: $t) { canEditProductInfo }
       }`,
      { s: staffId, st: storeId, t: permissionType },
    );
    return r.revokeStaffPermission;
  }

  async openPaidOrders(storeId: string): Promise<OrderView[]> {
    const r = await this.gql.request<{ openPaidOrders: OrderView[] }>(
      `query OpenPaidOrders($s: ID) { openPaidOrders(storeId: $s) { ${ORDER_FIELDS} } }`,
      { s: storeId },
    );
    return r.openPaidOrders;
  }
}
