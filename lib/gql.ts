/**
 * Minimal GraphQL client. Every call re-checks the backend URL with the guard
 * and goes through the Recorder.
 */
import { assertSafeBackendUrl } from '../env/guard';
import type { EnvConfig } from './config';
import { Recorder } from './recorder';

export interface GqlError {
  message: string;
  extensions?: { code?: string; [k: string]: unknown };
}

export interface GqlResult<T> {
  status: number;
  data: T | null;
  errors: GqlError[];
}

export class GqlRequestError extends Error {
  constructor(
    readonly operation: string,
    readonly errors: GqlError[],
    readonly status: number,
  ) {
    super(`${operation} failed (HTTP ${status}): ${errors.map((e) => `${e.extensions?.code ?? '?'} ${e.message}`).join('; ')}`);
    this.name = 'GqlRequestError';
  }

  get codes(): string[] {
    return this.errors.map((e) => String(e.extensions?.code ?? ''));
  }
}

function operationName(doc: string): string {
  return /\b(?:query|mutation)\s+(\w+)/.exec(doc)?.[1] ?? 'anonymous';
}

export class GqlClient {
  constructor(
    private readonly cfg: EnvConfig,
    private readonly recorder: Recorder,
    private readonly persona: string,
    private readonly idToken: string | null,
    private readonly headers: Record<string, string> = {},
  ) {}

  /** Raw call: returns errors instead of throwing (security tests use this). */
  async raw<T>(doc: string, variables: Record<string, unknown> = {}): Promise<GqlResult<T>> {
    assertSafeBackendUrl(this.cfg.graphqlUrl, this.cfg.target);
    const op = operationName(doc);
    const started = Date.now();
    const res = await fetch(this.cfg.graphqlUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.idToken ? { authorization: `Bearer ${this.idToken}` } : {}),
        ...this.headers,
      },
      body: JSON.stringify({ query: doc, variables, operationName: op === 'anonymous' ? undefined : op }),
    });
    let body: { data?: T; errors?: GqlError[] } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      body = { errors: [{ message: `non-JSON response (HTTP ${res.status})` }] };
    }
    const result: GqlResult<T> = { status: res.status, data: body.data ?? null, errors: body.errors ?? [] };
    this.recorder.add({
      persona: this.persona,
      operation: op,
      variables,
      status: res.status,
      ms: Date.now() - started,
      response: body,
    });
    return result;
  }

  /** Throws GqlRequestError on any GraphQL error. */
  async request<T>(doc: string, variables: Record<string, unknown> = {}): Promise<T> {
    const r = await this.raw<T>(doc, variables);
    if (r.errors.length || r.data === null) throw new GqlRequestError(operationName(doc), r.errors, r.status);
    return r.data;
  }
}
