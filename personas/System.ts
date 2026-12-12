/**
 * The system persona: things no human does through an app. In E2E-0 it seeds
 * and reads back data; signed Razorpay webhooks and jobs are added in E2E-1a.
 */
import type { EnvConfig } from '../lib/config';
import { findStore, findUserByUid, seedStore } from '../lib/data';
import { GqlClient } from '../lib/gql';
import type { Recorder } from '../lib/recorder';
import { tag, tagCode } from '../lib/run';

export class System {
  /** An unauthenticated client (public queries, and security checks). */
  readonly anonymous: GqlClient;

  constructor(
    readonly cfg: EnvConfig,
    readonly rec: Recorder,
  ) {
    this.anonymous = new GqlClient(cfg, rec, 'anonymous', null);
  }

  /** A tagged, active store, written to the target's own database. */
  seedStore(label = 'DQ Test Fashion') {
    return seedStore(this.cfg, { name: tag(label), storeCode: tagCode('S') });
  }

  storedStore(id: string) {
    return findStore(this.cfg, id);
  }

  storedUser(firebaseUid: string) {
    return findUserByUid(this.cfg, firebaseUid);
  }
}
