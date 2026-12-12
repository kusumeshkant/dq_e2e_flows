/**
 * Seed, read-back and clean (PLAN §3 rule 3, §8, C-010 D3).
 *
 * The suite talks to Mongo directly only to (1) seed tagged data the product
 * has no API for yet, (2) read back what the backend stored (hop checks), and
 * (3) delete documents tagged with the run id. It never deletes anything
 * that is not tagged.
 */
import { Db, Document, MongoClient, ObjectId } from 'mongodb';
import { assertSafeMongoUri } from '../env/guard';
import type { EnvConfig } from './config';
import { RUN_ID_RE } from './run';

/**
 * Collection → the fields that carry the run tag. A document is the run's
 * only if one of these fields contains the run id. Append here when a flow
 * seeds a new collection.
 */
export const TAGGED_FIELDS: Record<string, string[]> = {
  stores: ['name', 'storeCode'],
  users: ['email', 'name'],
  products: ['sku', 'name', 'barcode'],
  staffinvites: ['email', 'name'],
};

let client: MongoClient | null = null;
let clientUri: string | null = null;

export async function db(cfg: EnvConfig): Promise<Db> {
  if (!cfg.mongoUri) {
    throw new Error(
      cfg.target === 'uat'
        ? 'UAT_MONGO_URI is not set (C-010 D3: the dq_uat-only connection string, GitHub secret)'
        : 'E2E_MONGO_URI is not set',
    );
  }
  const dbName = assertSafeMongoUri(cfg.mongoUri, cfg.target);
  if (!client || clientUri !== cfg.mongoUri) {
    await closeDb();
    client = new MongoClient(cfg.mongoUri, { serverSelectionTimeoutMS: 15_000 });
    await client.connect();
    clientUri = cfg.mongoUri;
  }
  return client.db(dbName);
}

export async function closeDb(): Promise<void> {
  if (client) await client.close();
  client = null;
  clientUri = null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tagFilter(fields: string[], re: RegExp): Document {
  return { $or: fields.map((f) => ({ [f]: { $regex: re.source, $options: 'i' } })) };
}

function runRe(runId: string): RegExp {
  if (!RUN_ID_RE.test(runId)) throw new Error(`not a run id: ${runId}`);
  return new RegExp(escapeRe(runId), 'i');
}

/** Number of documents tagged with this run, per collection. */
export async function countTagged(cfg: EnvConfig, runId: string): Promise<Record<string, number>> {
  const d = await db(cfg);
  const re = runRe(runId);
  const out: Record<string, number> = {};
  for (const [coll, fields] of Object.entries(TAGGED_FIELDS)) {
    out[coll] = await d.collection(coll).countDocuments(tagFilter(fields, re));
  }
  return out;
}

/** Deletes this run's tagged documents. Returns deleted counts. */
export async function cleanRun(cfg: EnvConfig, runId: string): Promise<Record<string, number>> {
  const d = await db(cfg);
  const re = runRe(runId);
  const out: Record<string, number> = {};
  for (const [coll, fields] of Object.entries(TAGGED_FIELDS)) {
    out[coll] = (await d.collection(coll).deleteMany(tagFilter(fields, re))).deletedCount;
  }
  return out;
}

/**
 * The 24 h sweeper (D3): deletes documents of ANY run that are tagged and
 * older than `olderThanHours` (by ObjectId time), e.g. a run that crashed
 * before its teardown.
 */
export async function sweep(cfg: EnvConfig, olderThanHours = 24): Promise<Record<string, number>> {
  const d = await db(cfg);
  const cutoff = ObjectId.createFromTime(Math.floor((Date.now() - olderThanHours * 3600_000) / 1000));
  const out: Record<string, number> = {};
  for (const [coll, fields] of Object.entries(TAGGED_FIELDS)) {
    const filter = { $and: [tagFilter(fields, RUN_ID_RE), { _id: { $lt: cutoff } }] };
    out[coll] = (await d.collection(coll).deleteMany(filter)).deletedCount;
  }
  return out;
}

// ── Seeds ───────────────────────────────────────────────────────────────────

export interface SeededStore {
  _id: ObjectId;
  name: string;
  storeCode: string;
  address: string;
  latitude: number;
  longitude: number;
  isActive: boolean;
}

/**
 * A store written straight to Mongo, shaped like de_backend src/models/Store.js.
 * Used until the store-setup flow (E2E-1b) creates stores through the admin
 * API; name and storeCode carry the run tag.
 */
export async function seedStore(
  cfg: EnvConfig,
  s: { name: string; storeCode: string; address?: string; latitude?: number; longitude?: number },
): Promise<SeededStore> {
  const d = await db(cfg);
  const latitude = s.latitude ?? 19.076;
  const longitude = s.longitude ?? 72.8777;
  const doc = {
    _id: new ObjectId(),
    name: s.name,
    storeCode: s.storeCode,
    address: s.address ?? 'E2E test address, Mumbai',
    latitude,
    longitude,
    location: { type: 'Point', coordinates: [longitude, latitude] },
    isActive: true,
    createdBy: null,
    created_at: new Date(),
  };
  await d.collection('stores').insertOne(doc);
  return doc;
}

export async function findStore(cfg: EnvConfig, id: string | ObjectId): Promise<Document | null> {
  return (await db(cfg)).collection('stores').findOne({ _id: new ObjectId(id) });
}

export async function findUserByUid(cfg: EnvConfig, uid: string): Promise<Document | null> {
  return (await db(cfg)).collection('users').findOne({ firebase_uid: uid });
}
