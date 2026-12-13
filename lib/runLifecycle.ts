/**
 * Shared by Jest and Playwright global setup/teardown.
 *
 * start(): guard first, then the run id (once, inherited by every worker).
 * finish(): delete the run's tagged data, then COUNT it: any document left
 *           fails the run (PLAN §12 "Seed + clean leave no tagged data behind").
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertSafeTarget } from '../env/guard';
import { clearEmulatorAccounts } from './auth';
import { EMULATOR_PROJECT_ID, guardInput, loadConfig } from './config';
import { cleanRun, closeDb, countTagged } from './data';
import { makeRunId, RUN_ID_RE } from './run';

export async function startRun(opts: { webUrls?: string[]; suite: string }): Promise<void> {
  const cfg = loadConfig();
  const result = await assertSafeTarget(guardInput(cfg, opts.webUrls));
  if (!process.env.E2E_RUN_ID || !RUN_ID_RE.test(process.env.E2E_RUN_ID)) {
    process.env.E2E_RUN_ID = makeRunId();
  }
  if (cfg.target === 'local') await clearEmulatorAccounts(cfg, EMULATOR_PROJECT_ID);
  const info = {
    suite: opts.suite,
    runId: process.env.E2E_RUN_ID,
    target: cfg.target,
    backend: cfg.backendUrl,
    backendVersion: result.version,
    dbName: result.dbName,
    warnings: result.warnings,
    startedAt: new Date().toISOString(),
  };
  mkdirSync(join(process.cwd(), 'reports'), { recursive: true });
  writeFileSync(join(process.cwd(), 'reports', `run-${opts.suite}.json`), JSON.stringify(info, null, 2));
  console.log(`\n[e2e] ${opts.suite}: run ${info.runId} → ${cfg.target} (${cfg.backendUrl}, commit ${result.version.commit})`);
  for (const w of result.warnings) console.log(`[e2e] guard warning: ${w}`);
}

export async function finishRun(opts: { suite: string }): Promise<void> {
  const runId = process.env.E2E_RUN_ID;
  if (!runId) return; // setup refused before a run id existed: nothing was created
  const cfg = loadConfig();
  if (!cfg.mongoUri) {
    console.log(`[e2e] ${opts.suite}: no Mongo configured, cleanup skipped`);
    return;
  }
  try {
    const deleted = await cleanRun(cfg, runId);
    const left = await countTagged(cfg, runId);
    const total = Object.values(left).reduce((a, b) => a + b, 0);
    console.log(`[e2e] ${opts.suite}: cleaned ${JSON.stringify(deleted)}; left ${total}`);
    if (total > 0) throw new Error(`tagged data left behind for ${runId}: ${JSON.stringify(left)}`);
  } finally {
    await closeDb();
  }
}
