import type { EnvConfig } from '../lib/config';
import type { Recorder } from '../lib/recorder';
import { Persona } from './Persona';

/**
 * Store manager on the dq_staff POS (posRole manager: approvals, PIN, day-end).
 * Sign-in only in E2E-0: the account must already exist with the right role
 * (UAT: fixed account; local: created by the flow's setup step). Steps are
 * added by the flow WPs (E2E-1a/b/c and each WP's own flow test).
 */
export class Manager extends Persona {
  static async signIn(cfg: EnvConfig, alias: string, rec: Recorder): Promise<Manager> {
    return new Manager(await Persona.open(cfg, alias, rec, 'STAFF'));
  }
}
