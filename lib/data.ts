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
  // Synthetic webhooks always carry an x-razorpay-event-id with the run id.
  webhookevents: ['eventId'],
};

/**
 * Collections never cleaned by store id: the tagged ones above, and global
 * reference data the suite only reads (GST rules, plans).
 */
const NOT_STORE_SCOPED = new Set(['stores', 'users', 'webhookevents', 'taxrules', 'subscriptionplans', 'plans']);

/**
 * Everything the backend writes for a store (orders, pending payments,
 * invoices, series counters, audit events, permissions, subscriptions, …)
 * belongs to the run when the store does. Deleted by storeId ∈ the run's
 * tagged stores, in every collection that has documents for them: new
 * collections are covered without a list to maintain.
 */
async function deleteStoreScoped(d: Db, storeIds: ObjectId[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  if (storeIds.length === 0) return out;
  const colls = await d.listCollections({}, { nameOnly: true }).toArray();
  for (const { name } of colls) {
    if (NOT_STORE_SCOPED.has(name) || name.startsWith('system.')) continue;
    const n = (await d.collection(name).deleteMany({ storeId: { $in: storeIds } })).deletedCount;
    if (n) out[`${name}(by store)`] = n;
  }
  return out;
}

async function taggedStoreIds(d: Db, filter: Document): Promise<ObjectId[]> {
  return (await d.collection('stores').find(filter, { projection: { _id: 1 } }).toArray()).map((x) => x._id as ObjectId);
}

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
  const out: Record<string, number> = await deleteStoreScoped(d, await taggedStoreIds(d, tagFilter(TAGGED_FIELDS.stores, re)));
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
  const oldStores = { $and: [tagFilter(TAGGED_FIELDS.stores, RUN_ID_RE), { _id: { $lt: cutoff } }] };
  const out: Record<string, number> = await deleteStoreScoped(d, await taggedStoreIds(d, oldStores));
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

// ── GST seeds (WP-04 profile fields; no admin API sets them yet) ───────────

export type GstScheme = 'regular' | 'composition' | 'unregistered';

export interface GstProfile {
  gstScheme: GstScheme;
  stateCode: string;
  /** Absent for an unregistered store. */
  gstin?: string;
}

/** The store fields invoices snapshot (Store.js WP-04 + be#14 phone). */
export function gstFields(p: GstProfile, legalName: string): Document {
  return {
    legalName,
    tradeName: legalName,
    gstScheme: p.gstScheme,
    stateCode: p.stateCode,
    ...(p.gstin ? { gstin: p.gstin } : {}),
    aatoBand: 'le5cr',
    addressLines: ['E2E test address line 1'],
    city: 'Bengaluru',
    pincode: '560001',
    phone: '+91 80 0000 0000',
    returnPolicyDays: 7,
  };
}

/** Puts a GST profile on an existing tagged store (e.g. one an admin created through the API). */
export async function applyGstProfile(cfg: EnvConfig, storeId: string | ObjectId, p: GstProfile): Promise<void> {
  const d = await db(cfg);
  const _id = new ObjectId(storeId);
  const store = await d.collection('stores').findOne({ _id });
  if (!store || !RUN_ID_RE.test(String(store.name))) throw new Error(`refusing to change store ${String(_id)}: not tagged with a run id`);
  await d.collection('stores').updateOne({ _id }, { $set: gstFields(p, String(store.name)) });
}

/** A tagged store with a GST profile, written straight to Mongo. */
export async function seedGstStore(
  cfg: EnvConfig,
  s: { name: string; storeCode: string; profile: GstProfile },
): Promise<SeededStore & Document> {
  const base = await seedStore(cfg, { name: s.name, storeCode: s.storeCode, address: 'E2E test address, Bengaluru', latitude: 12.9716, longitude: 77.5946 });
  const fields = gstFields(s.profile, s.name);
  await (await db(cfg)).collection('stores').updateOne({ _id: base._id }, { $set: fields });
  return { ...base, ...fields };
}

export interface SeedProduct {
  barcode: string;
  /** Tax-inclusive shelf price and MRP in paise; mrpPaise null = no MRP. */
  pricePaise: number;
  mrpPaise: number | null;
  taxRuleCode: string | null;
  hsn?: string;
  stock?: number;
}

/** HSN per seeded GST rule: plausible codes, used only so invoice lines carry one. */
const HSN_FOR_RULE: Record<string, string> = {
  APPAREL_SLAB_2500: '6109',
  FOOTWEAR_SLAB_2500: '6403',
  GST_0: '0713',
  GST_3: '7113',
  GST_5: '0902',
  GST_18: '3304',
  GST_40: '2202',
  EXEMPT: '0701',
};

/**
 * Products shaped like Product.js after WP-04 (rupee price/mrp plus the
 * paise mirrors the model's hooks keep). name and sku carry the run tag.
 */
export async function seedProducts(cfg: EnvConfig, storeId: ObjectId, runTag: (s: string) => string, items: SeedProduct[]): Promise<Document[]> {
  const now = new Date();
  const docs = items.map((p) => ({
    _id: new ObjectId(),
    storeId,
    barcode: p.barcode,
    sku: runTag(`SKU-${p.barcode}`),
    name: runTag(`Item ${p.barcode}`),
    mrp: p.mrpPaise == null ? 0 : p.mrpPaise / 100,
    price: p.pricePaise / 100,
    pricePaise: p.pricePaise,
    mrpPaise: p.mrpPaise,
    ...(p.taxRuleCode ? { taxRuleCode: p.taxRuleCode, hsn: p.hsn ?? HSN_FOR_RULE[p.taxRuleCode] } : {}),
    priceIsTaxInclusive: true,
    uom: 'PCS',
    stock: p.stock ?? 100,
    reorderLevel: 5,
    isAvailable: true,
    createdAt: now,
    updatedAt: now,
  }));
  if (docs.length) await (await db(cfg)).collection('products').insertMany(docs);
  return docs;
}
