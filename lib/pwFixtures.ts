/**
 * Playwright fixtures for L2 flows. Every browser request goes through the
 * guard: a request to a host that is not allowed is aborted AND fails the test.
 */
import { test as base, expect } from '@playwright/test';
import { assertSafeUrl } from '../env/guard';
import { EnvConfig, loadConfig } from './config';
import { closeDb } from './data';
import { Recorder } from './recorder';

export const test = base.extend<{ cfg: EnvConfig; rec: Recorder; guardedContext: void }>({
  cfg: async ({}, use) => {
    await use(loadConfig());
  },
  rec: async ({}, use, info) => {
    const rec = new Recorder(`${info.titlePath.slice(1).join('.')}.L2`);
    await use(rec);
    rec.flush();
    await closeDb();
  },
  guardedContext: [
    async ({ context }, use) => {
      const refused: string[] = [];
      await context.route('**/*', async (route) => {
        const url = route.request().url();
        try {
          assertSafeUrl(url, 'browser request');
          await route.continue();
        } catch {
          refused.push(new URL(url).host);
          await route.abort('blockedbyclient');
        }
      });
      await use();
      expect(refused, 'browser tried to reach hosts outside the allow-list').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
