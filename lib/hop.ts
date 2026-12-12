/**
 * Hop checks (PLAN §6): after each step, what was sent, what came back and
 * what is stored must agree. Flows call these instead of ad-hoc expects so
 * every flow checks the same things the same way.
 *
 * Totals, invoice series, stock, audit chain and payment checks are added
 * here as their WPs land (E2E-1a onward); E2E-0 ships the generic ones.
 */
import type { Document } from 'mongodb';
import type { Recorder } from './recorder';

export class HopError extends Error {
  constructor(hop: string, details: string[]) {
    super(`hop check "${hop}" failed:\n  - ${details.join('\n  - ')}`);
    this.name = 'HopError';
  }
}

/** API object field ↔ stored document field. `id` maps to `_id` as a string. */
export function expectApiMatchesDb(
  hop: string,
  api: Record<string, unknown> | null | undefined,
  stored: Document | null | undefined,
  fields: Record<string, string>,
): void {
  const problems: string[] = [];
  if (!api) problems.push('API returned nothing');
  if (!stored) problems.push('nothing stored');
  if (api && stored) {
    for (const [apiField, dbField] of Object.entries(fields)) {
      const a = api[apiField];
      let s: unknown = stored[dbField];
      if (dbField === '_id' && s != null) s = String(s);
      if (a !== s && !(a == null && s == null)) {
        problems.push(`${apiField}: API ${JSON.stringify(a)} ≠ stored ${dbField} ${JSON.stringify(s)}`);
      }
    }
  }
  if (problems.length) throw new HopError(hop, problems);
}

/** Every value the API returned equals what the UI rendered (L2). */
export function expectRenderedMatchesApi(hop: string, rendered: Record<string, string>, api: Record<string, unknown>): void {
  const problems: string[] = [];
  for (const [k, shown] of Object.entries(rendered)) {
    const want = api[k] == null ? '' : String(api[k]);
    if (shown.trim() !== want.trim()) problems.push(`${k}: shown ${JSON.stringify(shown)} ≠ API ${JSON.stringify(want)}`);
  }
  if (problems.length) throw new HopError(hop, problems);
}

/** No recorded response carried a secret-shaped value (PLAN §7 Leaks). */
export function expectNoLeaks(rec: Recorder): void {
  const leaks = rec.allLeaks();
  if (leaks.length) {
    throw new HopError(
      'no leaks',
      leaks.map((l) => `step ${l.step} ${l.operation}: ${l.kind} at ${l.path}`),
    );
  }
}

/** Every recorded call answered HTTP 200 (GraphQL errors are checked per step). */
export function expectAllHttpOk(rec: Recorder): void {
  const bad = rec.exchanges.filter((e) => e.status !== 200);
  if (bad.length) throw new HopError('http ok', bad.map((e) => `step ${e.step} ${e.operation}: HTTP ${e.status}`));
}
