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

/** Shopper on the DQ customer app (dq_app). */
export class Customer extends Persona {
  static async signIn(cfg: EnvConfig, alias: string, rec: Recorder): Promise<Customer> {
    return new Customer(await Persona.open(cfg, alias, rec, 'CUSTOMER'));
  }

  /** Manual store-code entry / store QR scan in dq_app. */
  async storeByCode(code: string): Promise<StoreView | null> {
    const r = await this.gql.request<{ getStoreByCode: StoreView | null }>(
      `query GetStoreByCode($code: String!) { getStoreByCode(code: $code) { ${STORE_FIELDS} } }`,
      { code },
    );
    return r.getStoreByCode;
  }
}
