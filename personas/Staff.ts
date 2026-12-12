import type { EnvConfig } from '../lib/config';
import type { Recorder } from '../lib/recorder';
import { Persona } from './Persona';

/**
 * Exit-check staff on dq_staff.
 * Sign-in only in E2E-0: the account must already exist with the right role
 * (UAT: fixed account; local: created by the flow's setup step). Steps are
 * added by the flow WPs (E2E-1a/b/c and each WP's own flow test).
 */
export class Staff extends Persona {
  static async signIn(cfg: EnvConfig, alias: string, rec: Recorder): Promise<Staff> {
    return new Staff(await Persona.open(cfg, alias, rec, 'STAFF'));
  }
}
