import type { EnvConfig } from '../lib/config';
import type { Recorder } from '../lib/recorder';
import { Persona } from './Persona';

export interface StoreView {
  id: string;
  storeCode: string | null;
  name: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  isActive: boolean | null;
}

export const STORE_FIELDS = 'id storeCode name address latitude longitude isActive';

/** One scanned line as the app sends it. */
export interface CartLine {
  barcode: string;
  quantity: number;
  entryMethod?: 'SCAN' | 'MANUAL';
  /** name/price are required by the schema; the server must ignore them (A3). Junk by default. */
  claimedPrice?: number;
  claimedName?: string;
}

export interface RazorpayOrderView {
  id: string;
  amount: number;
  currency: string;
  keyId: string | null;
}

export const ORDER_FIELDS = `id storeId storeName storeCode total tax grandTotal discountAmount status paymentStatus
  createdAt exitQr exitedAt exitMethod hasOpenFlag
  items { id barcode name mrp price quantity sku entryMethod }`;

export interface OrderLineView {
  id: string | null;
  barcode: string;
  name: string;
  mrp: number | null;
  price: number;
  quantity: number;
  sku: string | null;
  entryMethod: string;
}

export interface OrderView {
  id: string;
  storeId: string | null;
  storeName: string | null;
  storeCode: string | null;
  total: number;
  tax: number;
  grandTotal: number;
  discountAmount: number | null;
  status: string;
  paymentStatus: string;
  createdAt: string;
  exitQr: string | null;
  exitedAt: string | null;
  exitMethod: string | null;
  hasOpenFlag: boolean;
  items: OrderLineView[];
}

export interface PaymentProof {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export const CREATE_RAZORPAY_ORDER = /* GraphQL */ `
  mutation CreateRazorpayOrder($storeId: ID!, $items: [OrderItemInput!]!, $discountCode: String) {
    createRazorpayOrder(storeId: $storeId, items: $items, discountCode: $discountCode) { id amount currency keyId }
  }
`;

export const CREATE_ORDER = /* GraphQL */ `
  mutation CreateOrder($o: String!, $p: String!, $s: String!) {
    createOrder(razorpayOrderId: $o, razorpayPaymentId: $p, razorpaySignature: $s) { ${ORDER_FIELDS} }
  }
`;

export function cartInput(lines: CartLine[]) {
  return lines.map((l) => ({
    barcode: l.barcode,
    quantity: l.quantity,
    name: l.claimedName ?? 'client-claimed name',
    price: l.claimedPrice ?? 1,
    ...(l.entryMethod ? { entryMethod: l.entryMethod } : {}),
  }));
}

/** Shopper on the DQ customer app (dq_app). */
export class Customer extends Persona {
  static async signIn(cfg: EnvConfig, alias: string, rec: Recorder): Promise<Customer> {
    return new Customer(await Persona.open(cfg, alias, rec, 'CUSTOMER'));
  }

  /** Another persona's account shopping on dq_app (e.g. a staff member buying for themself). */
  static async as(other: Persona): Promise<Customer> {
    return new Customer(await Persona.reuse(other, 'CUSTOMER'));
  }

  /** Manual store-code entry / store QR scan in dq_app. */
  async storeByCode(code: string): Promise<StoreView | null> {
    const r = await this.gql.request<{ getStoreByCode: StoreView | null }>(
      `query GetStoreByCode($code: String!) { getStoreByCode(code: $code) { ${STORE_FIELDS} } }`,
      { code },
    );
    return r.getStoreByCode;
  }

  /** Pay button: the server prices the cart and opens a Razorpay order (WP-02/04). */
  async createRazorpayOrder(storeId: string, lines: CartLine[], discountCode?: string): Promise<RazorpayOrderView> {
    const r = await this.gql.request<{ createRazorpayOrder: RazorpayOrderView }>(CREATE_RAZORPAY_ORDER, {
      storeId,
      items: cartInput(lines),
      discountCode: discountCode ?? null,
    });
    return r.createRazorpayOrder;
  }

  /** The checkout handler's callback (createOrder with the three Razorpay values). */
  async confirmPayment(p: PaymentProof): Promise<OrderView> {
    const r = await this.gql.request<{ createOrder: OrderView }>(CREATE_ORDER, {
      o: p.razorpayOrderId,
      p: p.razorpayPaymentId,
      s: p.razorpaySignature,
    });
    return r.createOrder;
  }

  /** Orders screen. */
  async myOrders(): Promise<OrderView[]> {
    const r = await this.gql.request<{ myOrders: OrderView[] }>(`query MyOrders { myOrders { ${ORDER_FIELDS} } }`);
    return r.myOrders;
  }
}
