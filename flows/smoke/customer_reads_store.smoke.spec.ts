/**
 * L2 smoke (E2E-0): the browser path works, and the page shows exactly what
 * the API returned, which is exactly what is stored (PLAN §6 hop 2).
 */
import { expectApiMatchesDb, expectNoLeaks, expectRenderedMatchesApi } from '../../lib/hop';
import { test, expect } from '../../lib/pwFixtures';
import { System } from '../../personas';

test('@smoke store page shows what the API returned and the DB stored', async ({ page, cfg, rec }) => {
  const system = new System(cfg, rec);
  const store = await system.seedStore('DQ Test Web Store');

  const gqlResponse = page.waitForResponse((r) => r.url() === cfg.graphqlUrl && r.request().method() === 'POST');
  await page.goto(`/store.html?api=${encodeURIComponent(cfg.graphqlUrl)}&code=${encodeURIComponent(store.storeCode)}`);
  const resp = await gqlResponse;
  const body = (await resp.json()) as { data?: { getStoreByCode?: Record<string, unknown> } };
  rec.add({ persona: 'browser', operation: 'GetStoreByCode', variables: { code: store.storeCode }, status: resp.status(), ms: 0, response: body });

  await expect(page.getByTestId('status')).toHaveText('loaded');
  const api = body.data?.getStoreByCode;
  expect(api).toBeTruthy();

  expectRenderedMatchesApi(
    'page ↔ API',
    {
      name: (await page.getByTestId('name').textContent()) ?? '',
      storeCode: (await page.getByTestId('storeCode').textContent()) ?? '',
      address: (await page.getByTestId('address').textContent()) ?? '',
    },
    api!,
  );
  expectApiMatchesDb('API ↔ stores', api, await system.storedStore(store._id.toString()), {
    id: '_id',
    name: 'name',
    storeCode: 'storeCode',
    address: 'address',
  });
  expectNoLeaks(rec);
});
