// `npm run clean:sweep [hours]`: deletes tagged data of ANY run older than <hours> (default 24), C-010 D3.
import { assertSafeTarget } from '../env/guard';
import { guardInput, loadConfig } from '../lib/config';
import { closeDb, sweep } from '../lib/data';

(async () => {
  const cfg = loadConfig();
  await assertSafeTarget(guardInput(cfg));
  const hours = Number(process.argv[2] ?? 24);
  const deleted = await sweep(cfg, hours);
  console.log(`[sweep] ${cfg.target}: deleted tagged data older than ${hours} h: ${JSON.stringify(deleted)}`);
  await closeDb();
})().catch(async (e) => {
  console.error(String(e.message ?? e));
  await closeDb();
  process.exit(1);
});
