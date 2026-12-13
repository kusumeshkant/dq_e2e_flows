import { randomBytes } from 'node:crypto';
/**
 * Run id and tagging (PLAN §3 rule 3): every record the suite creates carries
 * the run id, so cleanup touches only its own data.
 *
 * Format: E2E-<yyyymmdd-hhmm>-<sha7>, time in IST.
 * Global setup creates it once and puts it in E2E_RUN_ID, so every worker
 * (Jest and Playwright) uses the same id.
 */
import { execSync } from 'node:child_process';

export const RUN_ID_RE = /E2E-\d{8}-\d{4}-[0-9a-z]{4,12}/i;

function istStamp(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}${get('month')}${get('day')}-${get('hour')}${get('minute')}`;
}

function shortSha(env: NodeJS.ProcessEnv): string {
  if (env.GITHUB_SHA) return env.GITHUB_SHA.slice(0, 7).toLowerCase();
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
      .toLowerCase();
  } catch {
    return 'nogit00';
  }
}

export function makeRunId(now = new Date(), env: NodeJS.ProcessEnv = process.env): string {
  return `E2E-${istStamp(now)}-${shortSha(env)}`;
}

/** The current run's id; global setup must have set it. */
export function runId(env: NodeJS.ProcessEnv = process.env): string {
  const id = env.E2E_RUN_ID;
  if (!id || !RUN_ID_RE.test(id)) {
    throw new Error('E2E_RUN_ID is not set: run through jest/playwright global setup, not a bare test file');
  }
  return id;
}

/**
 * Unique within a run without shared state: Jest re-loads modules for every
 * test file inside the same worker process, so a module counter (or the pid)
 * repeats across files. 6 random bytes do not.
 */
export function uniqueSuffix(): string {
  return randomBytes(6).toString('hex');
}

/** "DQ Test Fashion" → "DQ Test Fashion [E2E-20261212-0130-abc1234]" */
export function tag(label: string, id = runId()): string {
  return `${label} [${id}]`;
}

/** A unique, upper-case code containing the run id (store codes, SKUs). */
export function tagCode(prefix: string, id = runId()): string {
  return `${id}-${prefix}${uniqueSuffix()}`.toUpperCase();
}

/** A per-run email for the Auth Emulator (local only; UAT uses fixed accounts). */
export function tagEmail(alias: string, id = runId()): string {
  return `${alias}+${id}@e2e.test`.toLowerCase();
}
