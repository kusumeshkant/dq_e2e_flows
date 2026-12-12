// `npm run guard`: runs env/guard.ts for the current TARGET and prints the result. First step of every nightly.
import { assertSafeTarget } from '../env/guard';
import { guardInput, loadConfig } from '../lib/config';

(async () => {
  const cfg = loadConfig();
  const r = await assertSafeTarget(guardInput(cfg, [cfg.webBaseUrl]));
  console.log(`[guard] OK: ${cfg.target} → ${cfg.backendUrl} ${JSON.stringify(r.version)}`);
  for (const w of r.warnings) console.log(`[guard] warning: ${w}`);
})().catch((e) => {
  console.error(String(e.message ?? e));
  process.exit(1);
});
