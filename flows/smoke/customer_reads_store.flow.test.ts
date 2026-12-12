/**
 * Smoke flow (E2E-0): a customer signs in and reads a store.
 *
 * Hops checked:
 *   1. validateAppAccess(CUSTOMER) ↔ the users document the backend stored
 *   2. getStoreByCode ↔ the stores document (sent code → returned store → stored store)
 *   3. the code is case-insensitive, as dq_app relies on
 *   4. every call HTTP 200, no secret-shaped value in any response
 */
import { loadConfig } from '../../lib/config';
import { closeDb } from '../../lib/data';
import { expectAllHttpOk, expectApiMatchesDb, expectNoLeaks } from '../../lib/hop';
import { Recorder } from '../../lib/recorder';
import { Customer, System } from '../../personas';

const cfg = loadConfig();
const rec = new Recorder('smoke.customer_reads_store.L1');

afterAll(async () => {
  rec.flush();
  await closeDb();
});

test('customer signs in and reads a store by its code', async () => {
  const system = new System(cfg, rec);
  const store = await system.seedStore();

  const customer = await Customer.signIn(cfg, 'customer1', rec);
  expect(customer.profile.roles).toContain('customer');
  expectApiMatchesDb('validateAppAccess ↔ users', { ...customer.profile }, await system.storedUser(customer.session.uid), {
    id: '_id',
    email: 'email',
  });

  const view = await customer.storeByCode(store.storeCode);
  expect(view?.storeCode).toBe(store.storeCode);
  expectApiMatchesDb('getStoreByCode ↔ stores', { ...view }, await system.storedStore(store._id.toString()), {
    id: '_id',
    name: 'name',
    storeCode: 'storeCode',
    address: 'address',
    latitude: 'latitude',
    longitude: 'longitude',
    isActive: 'isActive',
  });

  const lower = await customer.storeByCode(`  ${store.storeCode.toLowerCase()} `);
  expect(lower?.id).toBe(view?.id);

  expectAllHttpOk(rec);
  expectNoLeaks(rec);
});
