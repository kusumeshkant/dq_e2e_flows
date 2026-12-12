/**
 * The guard is the first thing built and the last thing to weaken (PLAN §3, §12).
 * No network: /version and /health are answered by a fake fetch.
 */
import {
  GuardError,
  assertSafeBackendUrl,
  assertSafeMongoUri,
  assertSafeTarget,
  assertSafeUrl,
  GuardInput,
} from '../../env/guard';

type Answer = { status: number; body: unknown } | Error;

function fakeFetch(answers: Record<string, Answer>) {
  const calls: string[] = [];
  const impl = async (url: string) => {
    calls.push(url);
    const path = new URL(url).pathname;
    const a = answers[path];
    if (!a) return { ok: false, status: 404, json: async () => ({}) };
    if (a instanceof Error) throw a;
    return { ok: a.status < 400, status: a.status, json: async () => a.body };
  };
  return { impl, calls };
}

const LOCAL_OK = {
  '/version': { status: 200, body: { env: 'staging', service: 'local', commit: 'local' } },
  '/health': { status: 200, body: { status: 'ok', db: 'connected' } },
};
const UAT_OK = {
  '/version': { status: 200, body: { env: 'staging', service: 'dq-backend-uat', commit: 'c026d8f' } },
  '/health': { status: 200, body: { status: 'ok', db: 'connected' } },
};

const local = (over: Partial<GuardInput> = {}): GuardInput => ({
  target: 'local',
  backendUrl: 'http://127.0.0.1:4000',
  mongoUri: 'mongodb://127.0.0.1:27017/dq_e2e?directConnection=true',
  authEmulatorHost: '127.0.0.1:9099',
  ...over,
});
const uat = (over: Partial<GuardInput> = {}): GuardInput => ({
  target: 'uat',
  backendUrl: 'https://dq-backend-uat.onrender.com',
  mongoUri: 'mongodb+srv://cluster0.example.mongodb.net/dq_uat?retryWrites=true',
  ...over,
});

describe('guard refuses production (static, before any network call)', () => {
  const PROD_URLS = [
    'https://api.dqstore.in',
    'https://api.dqstore.in/graphql',
    'https://dqstore.in',
    'https://app.dqstore.in',
    'https://API.DQSTORE.IN.',
    'https://dq-backend-prod.onrender.com',
    'https://prod-anything.example.com',
    'https://staff.dqstore.in',
    'https://de-backend-iota.vercel.app',
  ];

  it.each(PROD_URLS)('assertSafeUrl refuses %s', (url) => {
    expect(() => assertSafeUrl(url)).toThrow(GuardError);
  });

  it.each(PROD_URLS)('assertSafeTarget(uat) refuses backend %s without calling it', async (url) => {
    const f = fakeFetch(UAT_OK);
    await expect(assertSafeTarget(uat({ backendUrl: url }), { fetchImpl: f.impl })).rejects.toThrow(GuardError);
    expect(f.calls).toEqual([]);
  });

  it.each(PROD_URLS)('assertSafeTarget(local) refuses backend %s without calling it', async (url) => {
    const f = fakeFetch(LOCAL_OK);
    await expect(assertSafeTarget(local({ backendUrl: url }), { fetchImpl: f.impl })).rejects.toThrow(GuardError);
    expect(f.calls).toEqual([]);
  });

  it('refuses a production web URL in the L2 list', async () => {
    const f = fakeFetch(UAT_OK);
    await expect(
      assertSafeTarget(uat({ webUrls: ['http://localhost:8080', 'https://app.dqstore.in'] }), { fetchImpl: f.impl }),
    ).rejects.toThrow(/app\.dqstore\.in/);
    expect(f.calls).toEqual([]);
  });

  it('refuses the production database and any other database', () => {
    expect(() => assertSafeMongoUri('mongodb+srv://cluster0.example.mongodb.net/dq_production', 'uat')).toThrow(
      /dq_uat/,
    );
    expect(() => assertSafeMongoUri('mongodb+srv://cluster0.example.mongodb.net/dq_dev', 'uat')).toThrow(GuardError);
    expect(() => assertSafeMongoUri('mongodb+srv://cluster0.example.mongodb.net/', 'uat')).toThrow(GuardError);
    expect(() => assertSafeMongoUri('mongodb+srv://prod-cluster.example.mongodb.net/dq_uat', 'uat')).toThrow(
      /prod/,
    );
    expect(() => assertSafeMongoUri('mongodb://127.0.0.1:27017/dq_uat', 'local')).toThrow(/dq_e2e/);
    expect(() => assertSafeMongoUri('mongodb+srv://cluster0.example.mongodb.net/dq_e2e', 'local')).toThrow(
      /loopback/,
    );
  });

  it('never echoes credentials from a refused Mongo URI', () => {
    const secretish = 'mongodb+srv://someone:' + 'hunter2' + '@cluster0.example.mongodb.net/dq_production';
    try {
      assertSafeMongoUri(secretish, 'uat');
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as Error).message).not.toContain('hunter2');
      expect((e as Error).message).not.toContain('someone');
    }
  });
});

describe('guard refuses UAT unless /version says staging', () => {
  it('refuses when /version says production', async () => {
    const f = fakeFetch({ ...UAT_OK, '/version': { status: 200, body: { env: 'production', service: 'dq-backend-uat' } } });
    await expect(assertSafeTarget(uat(), { fetchImpl: f.impl })).rejects.toThrow(/staging/);
  });

  it('refuses when /version names another service', async () => {
    const f = fakeFetch({ ...UAT_OK, '/version': { status: 200, body: { env: 'staging', service: 'dq-backend-prod' } } });
    await expect(assertSafeTarget(uat(), { fetchImpl: f.impl })).rejects.toThrow(/dq-backend-uat/);
  });

  it('refuses when /version is missing, not JSON, or the call fails', async () => {
    for (const answers of [
      { '/health': UAT_OK['/health'] },
      { '/version': { status: 200, body: null } },
      { '/version': { status: 503, body: { env: 'staging', service: 'dq-backend-uat' } } },
      { '/version': new Error('network down') },
    ] as Record<string, Answer>[]) {
      const f = fakeFetch(answers);
      await expect(assertSafeTarget(uat(), { fetchImpl: f.impl })).rejects.toThrow(GuardError);
    }
  });

  it('refuses when /health reports a database other than dq_uat', async () => {
    const f = fakeFetch({ ...UAT_OK, '/health': { status: 200, body: { status: 'ok', dbName: 'dq_production' } } });
    await expect(assertSafeTarget(uat(), { fetchImpl: f.impl })).rejects.toThrow(/dq_production/);
  });

  it('refuses plain http to the UAT host', () => {
    expect(() => assertSafeBackendUrl('http://dq-backend-uat.onrender.com', 'uat')).toThrow(/https/);
  });

  it('refuses a UAT backend for target local, and a local backend for target uat', () => {
    expect(() => assertSafeBackendUrl('https://dq-backend-uat.onrender.com', 'local')).toThrow(/loopback/);
    expect(() => assertSafeBackendUrl('http://127.0.0.1:4000', 'uat')).toThrow(GuardError);
  });

  it('refuses target local without a loopback Auth Emulator (no real Firebase users)', async () => {
    const f = fakeFetch(LOCAL_OK);
    await expect(assertSafeTarget(local({ authEmulatorHost: undefined }), { fetchImpl: f.impl })).rejects.toThrow(
      /Emulator/,
    );
    await expect(
      assertSafeTarget(local({ authEmulatorHost: 'emulator.example.com:9099' }), { fetchImpl: f.impl }),
    ).rejects.toThrow(/loopback/);
  });

  it('refuses an unknown target name', async () => {
    const f = fakeFetch(UAT_OK);
    await expect(
      assertSafeTarget({ ...uat(), target: 'prod' as unknown as 'uat' }, { fetchImpl: f.impl }),
    ).rejects.toThrow(/unknown target/);
  });

  it('refuses a local backend that reports production', async () => {
    const f = fakeFetch({ ...LOCAL_OK, '/version': { status: 200, body: { env: 'production', service: 'local' } } });
    await expect(assertSafeTarget(local(), { fetchImpl: f.impl })).rejects.toThrow(GuardError);
  });
});

describe('guard accepts the two real targets', () => {
  it('accepts UAT that answers staging / dq-backend-uat', async () => {
    const f = fakeFetch(UAT_OK);
    const r = await assertSafeTarget(uat({ webUrls: ['http://localhost:8080', 'https://uat-app.dqstore.in'] }), {
      fetchImpl: f.impl,
    });
    expect(r.version).toEqual({ env: 'staging', service: 'dq-backend-uat', commit: 'c026d8f' });
    expect(r.warnings.join()).toMatch(/database name/);
  });

  it('accepts UAT whose /health names dq_uat', async () => {
    const f = fakeFetch({ ...UAT_OK, '/health': { status: 200, body: { dbName: 'dq_uat' } } });
    const r = await assertSafeTarget(uat(), { fetchImpl: f.impl });
    expect(r.dbName).toBe('dq_uat');
  });

  it('accepts the local stack', async () => {
    const f = fakeFetch(LOCAL_OK);
    const r = await assertSafeTarget(local(), { fetchImpl: f.impl });
    expect(r.version.service).toBe('local');
  });
});
