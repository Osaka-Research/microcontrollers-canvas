#!/usr/bin/env node
// Exports the local SQLite component catalog into dist/game/pinout-data.json
// with lightweight definitions and public HTTPS manufacturer CDN image URLs
// so GitHub Pages / static deployments get every part and real product photos
// without committing hundreds of megabytes of local photo files.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = process.env.LOCAL_COMPONENT_DB || path.join(root, '.research', 'adafruit', 'catalog.sqlite');
const outPath = path.join(root, 'dist', 'game', 'pinout-data.json');

const KEEP_KEYS = [
  'id', 'name', 'label', 'category', 'icon', 'iconClass', 'subtitle',
  'renderer', 'behavior', 'enabled', 'help', 'pins', 'conductors',
  'variants', 'adjustableOutput', 'seriesCapable', 'productUrl', 'sources'
];

function validHttps(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!/^https:\/\/\S+/i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch {
    return '';
  }
}

function compactPin(pin) {
  const out = { id: pin.id, name: pin.name, kind: pin.kind };
  if (pin.gpio != null) out.gpio = pin.gpio;
  if (pin.side) out.side = pin.side;
  if (pin.position != null) out.position = pin.position;
  if (pin.optional) out.optional = true;
  if (pin.note) out.note = pin.note;
  if (pin.voltage) out.voltage = pin.voltage;
  return out;
}

function compactDefinition(raw, cdnMap) {
  const def = {};
  for (const key of KEEP_KEYS) {
    if (raw[key] !== undefined && raw[key] !== null) def[key] = raw[key];
  }
  if (Array.isArray(def.pins)) def.pins = def.pins.map(compactPin);
  if (Array.isArray(def.sources)) {
    def.sources = def.sources.slice(0, 3);
  }
  const cdnUrl = validHttps(raw.visual?.imageSource)
    || validHttps(raw.visual?.assetUrl)
    || validHttps(cdnMap.get(raw.id));
  if (cdnUrl) {
    def.visual = {
      assetUrl: cdnUrl,
      alt: raw.visual?.alt || raw.name || raw.id
    };
  }
  return def;
}

const existing = JSON.parse(await readFile(outPath, 'utf8'));
const db = new DatabaseSync(dbPath, { readOnly: true });

const cdnMap = new Map();
for (const row of db.prepare('SELECT product_id, image_url FROM adafruit_products WHERE image_url IS NOT NULL').all()) {
  const url = validHttps(row.image_url);
  if (url) cdnMap.set(`adafruit-${row.product_id}`, url);
}
for (const row of db.prepare('SELECT product_id, image_url FROM pololu_products WHERE image_url IS NOT NULL').all()) {
  const url = validHttps(row.image_url);
  if (url) cdnMap.set(`pololu-${row.product_id}`, url);
}

const catalogCols = db.prepare('PRAGMA table_info(component_catalog)').all().map(c => c.name);
const jsonCol = catalogCols.find(c => /definition|json|payload/i.test(c)) || 'definition_json';
const enabledClause = catalogCols.includes('enabled') ? 'WHERE enabled = 1' : '';
const rows = db.prepare(`SELECT ${jsonCol} AS raw FROM component_catalog ${enabledClause}`).all();

const byId = new Map();
// Keep minimal built-in simulator definitions needed by demo missions & unit tests (hidden from workbench catalog).
const DEMO_SIM_IDS = new Set(['esp8266', 'led', 'resistor', 'motor', 'motorDriver', 'servo', 'battery', 'ultrasonic']);
for (const starter of existing.definitions || []) {
  if (starter?.id && DEMO_SIM_IDS.has(starter.id)) {
    byId.set(starter.id, starter);
  }
}

let withImages = 0;
let withoutImages = 0;
for (const row of rows) {
  let parsed;
  try { parsed = JSON.parse(row.raw); } catch { continue; }
  if (!parsed?.id || parsed.enabled === false) continue;
  if (!/^(adafruit|pololu)-/.test(parsed.id)) continue;
  if (!Array.isArray(parsed.pins) || parsed.pins.length < 2) continue;
  const compact = compactDefinition(parsed, cdnMap);
  byId.set(compact.id, compact);
}

const definitions = [...byId.values()];
for (const def of definitions) {
  if (def.visual?.assetUrl) withImages++;
  else withoutImages++;
}

const payload = {
  definitions,
  templates: existing.templates || []
};
const serialized = JSON.stringify(payload);
await writeFile(outPath, serialized + '\n', 'utf8');
db.close();

const kb = (Buffer.byteLength(serialized, 'utf8') / 1024).toFixed(1);
console.log(`Exported ${definitions.length} components (${withImages} with HTTPS CDN images, ${withoutImages} vector/no photo) -> ${path.relative(root, outPath)} (${kb} KB)`);
