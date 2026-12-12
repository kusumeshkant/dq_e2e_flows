/**
 * Recorder: keeps every backend call of a flow (request, response, timing)
 * so hop checks can compare what was sent, what came back and what is stored
 * (PLAN §6). Recordings are scrubbed before they are written to reports/,
 * which is never committed.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findLeaks, Leak, scrub } from './scrub';

export interface Exchange {
  step: number;
  persona: string;
  operation: string;
  variables: Record<string, unknown>;
  status: number;
  ms: number;
  response: unknown;
  leaks: Leak[];
}

export class Recorder {
  readonly exchanges: Exchange[] = [];

  constructor(readonly name: string) {}

  add(e: Omit<Exchange, 'step' | 'leaks'>): Exchange {
    const full: Exchange = { ...e, step: this.exchanges.length + 1, leaks: findLeaks(e.response) };
    this.exchanges.push(full);
    return full;
  }

  last(operation?: string): Exchange | undefined {
    const list = operation ? this.exchanges.filter((e) => e.operation === operation) : this.exchanges;
    return list[list.length - 1];
  }

  allLeaks(): (Leak & { step: number; operation: string })[] {
    return this.exchanges.flatMap((e) => e.leaks.map((l) => ({ ...l, step: e.step, operation: e.operation })));
  }

  /** Writes reports/recordings/<name>.json, scrubbed. */
  flush(dir = join(process.cwd(), 'reports', 'recordings')): string {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${this.name.replace(/[^A-Za-z0-9_.-]+/g, '_')}.json`);
    writeFileSync(file, JSON.stringify(scrub({ name: this.name, runId: process.env.E2E_RUN_ID, exchanges: this.exchanges }), null, 2));
    return file;
  }
}
