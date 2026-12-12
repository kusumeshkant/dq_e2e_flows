import type { EnvConfig } from '../lib/config';
import type { Recorder } from '../lib/recorder';
import { Persona } from './Persona';

/**
 * Store owner / admin on dq_admin.
 * Sign-in only in E2E-0: the account must already exist with the right role
 * (UAT: fixed account; local: created by the flow's setup step). Steps are
 * added by the flow WPs (E2E-1a/b/c and each WP's own flow test).
 */
export class StoreAdmin extends Persona {
  static async signIn(cfg: EnvConfig, alias: string, rec: Recorder): Promise<StoreAdmin> {
    return new StoreAdmin(await Persona.open(cfg, alias, rec, 'ADMIN'));
  }
}
