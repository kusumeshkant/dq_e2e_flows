/**
 * Base for every persona (PLAN §5). A persona owns its login, its GraphQL
 * client and the steps it can take, so a flow reads like a script.
 *
 * Base classes are lock-required (T4-E2E). Flow authors add STEPS to the
 * role classes through a PR; they do not change sign-in.
 */
import { AuthSession, signIn } from '../lib/auth';
import type { EnvConfig } from '../lib/config';
import { GqlClient } from '../lib/gql';
import { Recorder } from '../lib/recorder';

export type AppId = 'CUSTOMER' | 'STAFF' | 'ADMIN';

export interface Profile {
  id: string;
  name: string | null;
  email: string | null;
  roles: string[];
  storeId: string | null;
}

export const VALIDATE_APP_ACCESS = /* GraphQL */ `
  query ValidateAppAccess($appId: String!) {
    validateAppAccess(appId: $appId) { id name email roles storeId }
  }
`;

export interface PersonaParts {
  cfg: EnvConfig;
  session: AuthSession;
  gql: GqlClient;
  rec: Recorder;
  profile: Profile;
}

export abstract class Persona {
  readonly cfg: EnvConfig;
  readonly session: AuthSession;
  readonly gql: GqlClient;
  readonly rec: Recorder;
  readonly profile: Profile;

  protected constructor(parts: PersonaParts) {
    this.cfg = parts.cfg;
    this.session = parts.session;
    this.gql = parts.gql;
    this.rec = parts.rec;
    this.profile = parts.profile;
  }

  get alias(): string {
    return this.session.alias;
  }

  /** Signs in (emulator locally, fixed account on UAT) and passes the app's login gate. */
  protected static async open(cfg: EnvConfig, alias: string, rec: Recorder, appId: AppId): Promise<PersonaParts> {
    const session = await signIn(cfg, alias);
    const gql = new GqlClient(cfg, rec, alias, session.idToken);
    const { validateAppAccess } = await gql.request<{ validateAppAccess: Profile }>(VALIDATE_APP_ACCESS, { appId });
    return { cfg, session, gql, rec, profile: validateAppAccess };
  }
}
