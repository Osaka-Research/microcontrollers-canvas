import { DatabaseSync } from 'node:sqlite';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as adafruit from './adafruit-catalog-worker.mjs';
import * as pololu from './pololu-catalog-worker.mjs';
import { classifyPololuCategory, decodeHtmlEntities, importPololuToSqlite } from './fetch-pololu-products.mjs';

const suppliers = { adafruit, pololu };

export function supplierProduct(input) {
  if (typeof input !== 'string' || input.length > 700) return null;
  let url;
  try { url = new URL(input.trim()); }
  catch { return null; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  const vendor = /^(?:www\.)?(adafruit|pololu)\.com$/.exec(url.hostname)?.[1];
  const productId = /^\/product\/([1-9]\d{0,7})\/?$/.exec(url.pathname)?.[1];
  return vendor && productId ? { id: vendor + '-' + productId, vendor, productId, url: `https://www.${vendor}.com/product/${productId}` } : null;
}

export function missingPartName(value) {
  if (typeof value !== 'string') return '';
  const name = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  return name.length >= 2 && name.length <= 120 && /[\p{L}\p{N}]/u.test(name) ? name : '';
}

function productMeta(html) {
  const meta = new Map();
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const property = /\bproperty\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    const value = /\bcontent\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (property && value && !meta.has(property)) meta.set(property, decodeHtmlEntities(value));
  }
  return { name: meta.get('og:title')?.trim(), imageUrl: meta.get('og:image') };
}

async function supplierFetch(url, fetchImpl) {
  const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw Error('Supplier returned HTTP ' + response.status + '.');
  return response;
}

async function readPhoto(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body || []) {
    size += chunk.length;
    if (size > 10 * 1024 * 1024) throw Error('Supplier photo exceeded the image size limit.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, ext: 'jpg' };
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { bytes, ext: 'png' };
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return { bytes, ext: 'webp' };
  throw Error('The supplier did not return a usable product photo.');
}

async function stageProduct(product, { databasePath, rootDir, fetchImpl }) {
  const { vendor, productId, url } = product;
  const archiveDir = path.join(rootDir, '.research', vendor);
  let archived;
  const db = new DatabaseSync(databasePath);
  try {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(vendor + '_products')) {
      // vendor comes from the two known product routes.
      archived = db.prepare(`SELECT * FROM ${vendor}_products WHERE product_id=?`).get(productId);
    }
  } finally { db.close(); }
  if (archived && suppliers[vendor].resolvePhotoPath(archived, { rootDir, archiveDir })) return archiveDir;

  let metadata = { name: archived?.name, imageUrl: archived?.image_url };
  if (!metadata.name || !metadata.imageUrl) {
    metadata = productMeta(await (await supplierFetch(url, fetchImpl)).text());
  }
  if (!metadata.name || !metadata.imageUrl) throw Error('The product page did not provide a name and photo.');
  const imageUrl = new URL(metadata.imageUrl, url);
  const mediaDomain = vendor === 'pololu' ? /(^|\.)pololu(-files)?\.com$/ : /(^|\.)adafruit\.com$/;
  if (imageUrl.protocol !== 'https:' || imageUrl.port || imageUrl.username || imageUrl.password || !mediaDomain.test(imageUrl.hostname)) {
    throw Error('The product photo is outside the supplier’s image hosts.');
  }
  const { bytes, ext } = await readPhoto(await supplierFetch(imageUrl, fetchImpl));
  const imageDir = path.join(archiveDir, 'images');
  await mkdir(imageDir, { recursive: true });
  const imagePath = path.join(imageDir, productId + '.' + ext);
  await writeFile(imagePath, bytes);
  const relativeImage = path.relative(rootDir, imagePath);
  if (vendor === 'pololu') {
    importPololuToSqlite(databasePath, [{
      product_id: productId, name: metadata.name, product_url: url, image_url: imageUrl.href, local_image: relativeImage,
      candidate: true, canvas_category: classifyPololuCategory(metadata.name)
    }]);
  } else {
    const db = new DatabaseSync(databasePath);
    try {
      db.exec('PRAGMA busy_timeout=5000');
      db.prepare(`INSERT INTO adafruit_products
        (product_id,name,product_url,image_url,image_path,image_alt,candidate,raw_json,updated_at)
        VALUES (?,?,?,?,?,?,1,?,?) ON CONFLICT(product_id) DO UPDATE SET
        image_url=excluded.image_url, image_path=excluded.image_path, updated_at=excluded.updated_at`)
        .run(productId, metadata.name, url, imageUrl.href, relativeImage, metadata.name,
          JSON.stringify({ product_id: productId, product_name: metadata.name, product_url: url, product_image: imageUrl.href }),
          new Date().toISOString());
    } finally { db.close(); }
  }
  return archiveDir;
}

export function createPartScraper({ databasePath, rootDir, getCatalog, onCatalogChanged, fetchImpl = globalThis.fetch, runProduct = null }) {
  let active = false;
  function withDb(fn) {
    const db = new DatabaseSync(databasePath);
    try {
      db.exec(`PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS pinout_scraper_jobs (
          id TEXT PRIMARY KEY, url TEXT NOT NULL, status TEXT NOT NULL, part_id TEXT,
          message TEXT, changed INTEGER NOT NULL, lease INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS pinout_missing_parts (
          key TEXT PRIMARY KEY, name TEXT NOT NULL, source TEXT NOT NULL,
          target TEXT, reason TEXT, job_id TEXT,
          first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, sightings INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS pinout_part_lookups (
          key TEXT PRIMARY KEY, status TEXT NOT NULL, message TEXT, changed INTEGER NOT NULL
        )`);
      return fn(db);
    } finally { db.close(); }
  }

  function get(id) {
    return withDb(db => db.prepare('SELECT id, url, status, part_id AS partId, message FROM pinout_scraper_jobs WHERE id=?').get(id) || null);
  }

  function writeMissing(db, name, source, target, reason, now) {
    db.prepare(`INSERT INTO pinout_missing_parts (key,name,source,target,reason,first_seen,last_seen)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET
      source=CASE WHEN excluded.source='pinout' THEN excluded.source ELSE pinout_missing_parts.source END,
      target=COALESCE(excluded.target,pinout_missing_parts.target),
      reason=COALESCE(excluded.reason,pinout_missing_parts.reason),
      last_seen=excluded.last_seen, sightings=pinout_missing_parts.sightings+1`)
      .run(name.toLowerCase(), name, source, target, reason, now, now);
  }

  function recordMissing(input, { source = 'search', target = null, reason = null } = {}) {
    const name = missingPartName(input);
    if (!name) return false;
    const note = typeof reason === 'string' ? reason.trim().split(/\r?\n|(?<=[.!?])\s+/)[0].slice(0, 160) || null : null;
    withDb(db => writeMissing(db, name, source === 'pinout' ? source : 'search', target, note, Date.now()));
    return true;
  }

  function missingParts() {
    return withDb(db => db.prepare(`SELECT missing.name, missing.source, missing.target, missing.reason,
      missing.first_seen AS firstSeen, missing.last_seen AS lastSeen, missing.sightings,
      job.status AS scraperStatus, job.part_id AS partId,
      lookup.status AS lookupStatus, lookup.message AS lookupMessage
      FROM pinout_missing_parts missing LEFT JOIN pinout_scraper_jobs job ON job.id=missing.job_id
      LEFT JOIN pinout_part_lookups lookup ON lookup.key=missing.key
      ORDER BY missing.last_seen DESC, missing.key LIMIT 50`).all());
  }

  function claimLookup() {
    return withDb(db => {
      const now = Date.now();
      return db.prepare(`INSERT INTO pinout_part_lookups (key,status,changed)
        SELECT missing.key,'searching',? FROM pinout_missing_parts missing
        LEFT JOIN pinout_part_lookups lookup ON lookup.key=missing.key
        WHERE missing.job_id IS NULL AND
          (lookup.status IS NULL OR (lookup.status='searching' AND lookup.changed<?))
        ORDER BY (missing.source='pinout') DESC, missing.first_seen LIMIT 1
        ON CONFLICT(key) DO UPDATE SET status=excluded.status, changed=excluded.changed
        RETURNING key,changed,
          (SELECT name FROM pinout_missing_parts WHERE key=pinout_part_lookups.key) AS name,
          (SELECT target FROM pinout_missing_parts WHERE key=pinout_part_lookups.key) AS target,
          (SELECT reason FROM pinout_missing_parts WHERE key=pinout_part_lookups.key) AS reason`)
        .get(now, now - 300000) || null;
    });
  }

  function finishLookup(entry, status, message = null) {
    withDb(db => db.prepare('UPDATE pinout_part_lookups SET status=?,message=?,changed=? WHERE key=? AND changed=?')
      .run(status, message, Date.now(), entry.key, entry.changed));
  }

  function enqueue(product, input) {
    const now = Date.now();
    const name = missingPartName(input);
    withDb(db => {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(`INSERT INTO pinout_scraper_jobs (id,url,status,changed)
          VALUES (?,?,'queued',?) ON CONFLICT(id) DO UPDATE SET status='queued', message=NULL, changed=excluded.changed
          WHERE pinout_scraper_jobs.status='error' OR pinout_scraper_jobs.status='review'`).run(product.id, product.url, now);
        if (name) {
          const key = name.toLowerCase();
          if (!db.prepare('SELECT 1 FROM pinout_missing_parts WHERE key=?').get(key)) {
            writeMissing(db, name, 'search', null, null, now);
          }
          db.prepare('UPDATE pinout_missing_parts SET job_id=? WHERE key=?').run(product.id, key);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    });
    queueMicrotask(drain);
    return get(product.id);
  }

  async function drain() {
    if (active) return;
    active = true;
    try {
      for (;;) {
        const now = Date.now();
        const lease = now + 300_000;
        const job = withDb(db => db.prepare(`UPDATE pinout_scraper_jobs SET status='scraping', changed=?, lease=?
          WHERE id=(SELECT id FROM pinout_scraper_jobs
            WHERE (status='queued' OR (status='scraping' AND lease<=?))
              AND NOT EXISTS(SELECT 1 FROM pinout_scraper_jobs WHERE status='scraping' AND lease>?)
            ORDER BY changed, id LIMIT 1) RETURNING id,url`).get(now, lease, now, now));
        if (!job) return;
        const finish = (status, message, partId = null) => withDb(db => db.prepare(`UPDATE pinout_scraper_jobs
          SET status=?,message=?,part_id=?,changed=?,lease=0 WHERE id=? AND lease=?`).run(status, message, partId, Date.now(), job.id, lease));
        try {
          const product = supplierProduct(job.url);
          if (!product || product.id !== job.id) throw Error('Invalid supplier product.');
          const match = def => def.id === product.id || def.productUrl?.replace(/\/$/, '') === product.url;
          const existing = (await getCatalog()).find(match);
          if (existing) { finish('found', null, existing.id); continue; }
          const result = runProduct ? await runProduct(product) :
            await suppliers[product.vendor].runWorker({
              dbPath: databasePath, rootDir, archiveDir: await stageProduct(product, { databasePath, rootDir, fetchImpl }),
              productId: product.productId, limit: 1, delayMs: 0,
              provider: 'codex', model: process.env.MCC_PINOUT_CODEX_MODEL || suppliers[product.vendor].DEFAULT_CODEX_MODEL,
              codexBin: process.env.CODEX_BIN || 'codex'
            });
          onCatalogChanged();
          const ready = (await getCatalog()).find(match);
          if (ready) finish('found', null, ready.id);
          else if (result.errors) finish('error', 'The supplier worker failed. Try submitting the link again.');
          else finish('review', 'The supplier worker saved the product for pinout review.');
        } catch (error) {
          finish('error', String(error.message || 'Supplier lookup failed.').slice(0, 240));
        }
      }
    } catch (error) {
      console.error('[pinout-scraper]', error.message);
    } finally { active = false; }
  }

  function resume() {
    try {
      const db = new DatabaseSync(databasePath, { readOnly: true });
      let pending;
      try {
        pending = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pinout_scraper_jobs'").get() &&
          db.prepare("SELECT 1 FROM pinout_scraper_jobs WHERE status IN ('queued','scraping') LIMIT 1").get();
      } finally { db.close(); }
      if (pending) void drain();
    } catch { /* The catalog may not have been imported yet. */ }
  }

  return { enqueue, get, recordMissing, missingParts, claimLookup, finishLookup, resume };
}
