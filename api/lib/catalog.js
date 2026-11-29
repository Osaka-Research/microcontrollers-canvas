// @ts-check
'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');

/** @type {{ key: string, definitions: any[] } | null} */
let localCatalogCache = null;
/** @type {{ key: string, templates: any[] } | null} */
let localTemplatesCache = null;

const base = () => {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('Component catalog database is not configured.');
  return { url: url.replace(/\/$/, ''), key };
};

/**
 * Compute a cheap filesystem fingerprint for a SQLite DB + its WAL file.
 * @param {string} dbPath
 */
function sqliteStamp(dbPath) {
  const parts = [dbPath];
  for (const suffix of ['', '-wal']) {
    try {
      const s = fs.statSync(dbPath + suffix);
      parts.push(`${s.size}:${s.mtimeMs}`);
    } catch {
      parts.push('missing');
    }
  }
  return parts.join('|');
}

function invalidateLocalCache() {
  localCatalogCache = null;
  localTemplatesCache = null;
}

function localDefinitions() {
  const dbPath = process.env.LOCAL_COMPONENT_DB;
  if (!dbPath) return null;

  const stamp = sqliteStamp(dbPath);
  if (localCatalogCache && localCatalogCache.key === stamp) {
    return localCatalogCache.definitions;
  }

  const { DatabaseSync } = require('node:sqlite');
  const definitions = new Map();

  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    let pololuById = null;
    try {
      const hasPololu = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pololu_products'`).get();
      if (hasPololu) {
        pololuById = new Map(
          db.prepare(`SELECT product_id, product_url, raw_json FROM pololu_products`).all()
            .map(r => [String(r.product_id), r])
        );
      }
    } catch { /* pololu_products table is optional */ }

    const rows = db.prepare(`SELECT c.definition, p.raw_json FROM component_catalog c
      LEFT JOIN adafruit_products p ON p.product_id = json_extract(c.definition, '$.sourceProductId')
        AND c.id LIKE 'adafruit-%'
      WHERE c.status IN ('draft', 'published')
      AND json_array_length(json_extract(c.definition, '$.pins')) > 0
      AND json_extract(c.definition, '$.needsPinoutResearch') = 0`).all();
    for (const row of rows) {
      const definition = JSON.parse(String(row.definition));
      if (definition.enabled === false) continue;
      if (row.raw_json) {
        const product = JSON.parse(String(row.raw_json));
        definition.productDetails = {
          price: product.product_price || '',
          stock: product.product_stock || '',
          model: product.product_model || '',
          mpn: product.product_mpn || '',
          manufacturer: product.product_manufacturer || '',
          url: product.product_url || definition.productUrl || ''
        };
      } else if (pololuById && String(definition.id || '').startsWith('pololu-')) {
        const pRow = pololuById.get(String(definition.sourceProductId || definition.id.slice('pololu-'.length)));
        if (pRow) {
          const product = pRow.raw_json ? JSON.parse(String(pRow.raw_json)) : {};
          definition.productDetails = {
            price: product.price || '',
            stock: product.status || '',
            model: product.product_id ? `Pololu #${product.product_id}` : '',
            mpn: product.product_id ? String(product.product_id) : '',
            manufacturer: product.brand || 'Pololu',
            url: pRow.product_url || definition.productUrl || ''
          };
        }
      }
      definition.enabled = true;
      definitions.set(definition.id, definition);
    }
  } finally {
    db.close();
  }

  const ready = [...definitions.values()].filter(definition =>
    definition && typeof definition.id === 'string' && definition.enabled !== false &&
    Array.isArray(definition.pins) && definition.pins.length > 0
  );
  for (const definition of ready) {
    if (definition.visual?.assetUrl?.startsWith('/local-assets/')) continue;
    const localPath = definition.localImagePath || definition.visual?.assetUrl || '';
    if (String(definition.id).startsWith('pololu-')) {
      const pololuMatch = String(localPath).match(/(?:images(?:-cropped)?\/)?(\d+)\.(jpg|jpeg|png|webp)$/i);
      if (pololuMatch) {
        definition.visual = { ...(definition.visual || {}), assetUrl: `/local-assets/pololu-${pololuMatch[1]}.${pololuMatch[2].toLowerCase()}` };
      }
      continue;
    }
    const match = String(localPath).match(/(?:images(?:-cropped)?\/)?(\d+)\.(jpg|png|webp)$/i);
    if (match) definition.visual = { ...(definition.visual || {}), assetUrl: `/local-assets/${match[1]}.${match[2].toLowerCase()}` };
  }
  localCatalogCache = { key: stamp, definitions: ready };
  return ready;
}

function localTemplates() {
  const dbPath = process.env.LOCAL_COMPONENT_DB;
  if (!dbPath) return null;

  const stamp = sqliteStamp(dbPath);
  if (localTemplatesCache && localTemplatesCache.key === stamp) {
    return localTemplatesCache.templates;
  }

  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db.prepare(`
      SELECT id, name, category, difficulty, description, real_world_notes AS realWorldNotes, project, updated_at AS updatedAt
      FROM project_templates WHERE status = 'ready' ORDER BY category, name
    `).all();
    const templates = rows.map(row => ({ ...row, project: JSON.parse(String(row.project)) }));
    localTemplatesCache = { key: stamp, templates };
    return templates;
  } catch {
    return [];
  } finally {
    db.close();
  }
}

async function publishedTemplates() {
  const local = localTemplates();
  if (local !== null) return local;
  const { url, key } = base();
  const response = await fetch(`${url}/rest/v1/project_templates?select=id,name,description,project,updated_at&visibility=eq.public&order=updated_at.desc`, {
    headers: { apikey: key, Accept: 'application/json' }
  });
  if (!response.ok) throw new Error(`Templates database request failed (${response.status}).`);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('Templates database returned invalid data.');
  return rows.filter(row => row && typeof row.name === 'string' && row.project && typeof row.project === 'object')
    .map(row => ({ id: row.id, name: row.name, category: 'TEMPLATES', description: row.description || '', project: row.project, updatedAt: row.updated_at }));
}

async function publishedCatalog() {
  const local = localDefinitions();
  if (local) {
    if (!local.length) throw new Error('No researched local components are available yet.');
    return local;
  }
  const { url, key } = base();
  const response = await fetch(`${url}/rest/v1/component_catalog?select=definition&status=eq.published&order=category.asc,id.asc`, {
    headers: { apikey: key, Accept: 'application/json' }
  });
  if (!response.ok) throw new Error(`Catalog database request failed (${response.status}).`);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('Catalog database returned invalid data.');
  const definitions = rows.map(row => row.definition).filter(def => def && typeof def.id === 'string' && typeof def.name === 'string' && Array.isArray(def.pins));
  if (!definitions.length) throw new Error('No published components are available.');
  const storageBase = `${url}/storage/v1/object/public/component-images/`;
  for (const def of definitions) if (def.assetPath && /^[a-zA-Z0-9/_-]+\.(png|jpe?g|webp|svg)$/i.test(def.assetPath)) {
    def.visual = { ...(def.visual || {}), assetUrl: storageBase + def.assetPath };
  }
  return definitions;
}

/**
 * Persist AI-discovered candidate parts as unreviewed drafts so visitors
 * cannot inject unverified pinouts into the shared public catalog.
 * @param {any[]} definitions
 */
async function savePublishedCatalog(definitions) {
  if (process.env.LOCAL_COMPONENT_DB) {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.env.LOCAL_COMPONENT_DB);
    const upsert = db.prepare(`INSERT INTO component_catalog (id, category, status, version, definition, updated_at)
      VALUES (?, ?, 'draft', 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET category=excluded.category, definition=excluded.definition, updated_at=excluded.updated_at`);
    const now = new Date().toISOString();
    try {
      db.exec('BEGIN IMMEDIATE');
      for (const source of definitions) {
        const definition = { ...source, enabled: false, needsPinoutResearch: true, aiDiscovered: true };
        upsert.run(definition.id, definition.category || 'OTHER ELECTRONICS', JSON.stringify(definition), now);
      }
      db.exec('COMMIT');
      invalidateLocalCache();
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    } finally {
      db.close();
    }
    return;
  }
  const { url, key } = base();
  for (const definition of definitions) {
    const imageUrl = definition.visual?.imageUrl;
    if (typeof imageUrl !== 'string' || !imageUrl) continue;
    try {
      const parsed = new URL(imageUrl);
      // Operators opt in origins whose images they have permission to redistribute.
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
          parsed.origin !== process.env.COMPONENT_IMAGE_ORIGIN) continue;
      const image = await fetch(parsed, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      const mime = image.headers.get('content-type')?.split(';')[0].toLowerCase() || '';
      /** @type {Record<string, string>} */
      const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
      const extension = extensions[mime];
      if (!image.ok || !extension || !image.body) continue;
      const chunks = [];
      let size = 0;
      for await (const chunk of image.body) {
        size += chunk.length;
        if (size > 5 * 1024 * 1024) { size = 0; break; }
        chunks.push(chunk);
      }
      if (!size) continue;
      const assetPath = `${definition.id}/${randomUUID()}.${extension}`;
      const upload = await fetch(`${url}/storage/v1/object/component-images/${assetPath}`, {
        method: 'POST', headers: { apikey: key, 'Content-Type': mime, 'Cache-Control': 'public, max-age=31536000, immutable' }, body: Buffer.concat(chunks)
      });
      if (upload.ok) {
        definition.assetPath = assetPath;
        definition.visual = { ...definition.visual, imageUrl: '' };
      }
    } catch { /* Keep the verified source link and generic symbol when an image cannot be safely copied. */ }
  }
  const now = new Date().toISOString();
  const rows = definitions.map(source => {
    const definition = { ...source, enabled: false, needsPinoutResearch: true, aiDiscovered: true };
    return {
      id: definition.id,
      category: definition.category || 'OTHER ELECTRONICS',
      status: 'draft',
      version: 1,
      definition,
      updated_at: now
    };
  });
  const response = await fetch(`${url}/rest/v1/component_catalog?on_conflict=id`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify(rows)
  });
  if (!response.ok) throw new Error(`Could not save researched components (${response.status}).`);
}

module.exports = { publishedCatalog, publishedTemplates, savePublishedCatalog, invalidateLocalCache };
