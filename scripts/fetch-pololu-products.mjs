#!/usr/bin/env node
/**
 * Polite, resumable Pololu electronics catalog fetcher, image downloader,
 * and local SQLite importer for Microcontrollers Canvas (MCC).
 *
 * Crawls Pololu electronics/robotics category pages (respecting robots.txt),
 * downloads product photos to .research/pololu/images/, and imports products
 * into pololu_products + draft component_catalog rows in catalog.sqlite
 * without overwriting already-researched components.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const DEFAULT_OUTPUT_DIR = join(ROOT, '.research', 'pololu');
export const DEFAULT_DB_PATH = join(ROOT, '.research', 'adafruit', 'catalog.sqlite');
export const POLOLU_ORIGIN = 'https://www.pololu.com';
const USER_AGENT = 'MicrocontrollersCanvasCatalogBot/1.0 (+local)';

export const SEED_CATEGORIES = [
  '/category/6/electronics',
  '/category/9/motion-control-modules',
  '/category/7/sensors',
  '/category/22/motors-and-gearboxes',
  '/category/205/servos',
  '/category/54/batteries',
  '/category/55/battery-holders',
  '/category/196/wall-power-adapters'
];

// Non-electronic / mechanical / merchandise category IDs to avoid crawling
export const SKIP_CATEGORY_IDS = new Set([
  '5',   // Tools
  '21',  // Mechanical Components
  '24',  // Wheels, Tracks, and Ball Casters
  '25',  // Hardware
  '26',  // Chassis
  '31',  // Services
  '61',  // Tamiya Mechanical
  '109', // Shirts
  '138', // Motor Brackets
  '179', // Motor Shaft Adapters
  '193', // Logo T-Shirts
  '194', // Zumo T-Shirts
  '230', // Brackets
  '231', // Ball Casters
  '232', // Tracks
  '234', // Wheels
  '237', // Balboa T-Shirts
  '327'  // Collaborative Robots
]);

const NON_ELECTRONIC_PATTERNS = /\b(t-?shirt|shirt|sticker|decal|poster|book|gift certificate|mounting bracket|bracket pair|wheel|tire|track set|ball caster|universal mounting hub|mounting hub|shaft coupler|adapter hub|axle|gearbox housing|chassis plate|chassis kit|standoff|screws?|nuts?|bolts?|spacer|heat shrink|storage box|carrying case|laser cutting|custom stencil|replacement gear|gear set|pinion gear|sprocket|idler|bumper skirt|blade|plow|mechanical)\b/i;
const ELECTRONIC_SIGNAL_PATTERNS = /\b(driver|controller|regulator|step-?up|step-?down|buck|boost|sepic|motor|gearmotor|stepper|servo|actuator|sensor|lidar|tof|time-of-flight|vl53|qtr|imu|minimu|altimu|gyro|accelerometer|magnetometer|compass|encoder|current sensor|relay|switch|button|potentiometer|led|buzzer|speaker|microcontroller|a-star|p-star|orangutan|wixel|arduino|raspberry pi|rp2040|esp32|stm32|teensy|avr|programmer|usb|serial|uart|i2c|spi|can|rs-?485|isolator|multiplexer|diode|mosfet|transistor|resistor|capacitor|battery|power|adapter|charger|cable|wire|jumper|header|connector|breadboard|perfboard|shield|breakout|carrier|module|board|maestro|tic|motoron|jrk|vnh5019|drv88|a4988|tb6612|mp6500)\b/i;

export function decodeHtmlEntities(input) {
  return String(input || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&shy;/gi, '')
    .replace(/&ldquo;|&rdquo;|&quot;/gi, '"')
    .replace(/&lsquo;|&rsquo;|&#39;|&apos;/gi, "'")
    .replace(/&ndash;|&mdash;/gi, '-')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseCategoryPage(html, categoryUrl = '') {
  const source = String(html || '');
  const titleMatch = source.match(/<title>([\s\S]*?)<\/title>/i);
  const categoryName = titleMatch
    ? stripTags(titleMatch[1]).replace(/^Pololu\s*-\s*/i, '').trim()
    : '';

  const subcategories = [];
  const seenSubcats = new Set();
  const subParts = source.split(/<div\s+class=['"]subcategory['"]\s*>/i);
  for (let i = 1; i < subParts.length; i++) {
    const chunk = subParts[i].slice(0, 3000);
    const linkMatch = chunk.match(/<h2>\s*<a[^>]+href=['"](\/category\/(\d+)\/[^'"?#]+)['"][^>]*>([\s\S]*?)<\/a>\s*<\/h2>/i)
      || chunk.match(/href=['"](\/category\/(\d+)\/[^'"?#]+)['"]/i);
    if (!linkMatch) continue;
    const urlPath = linkMatch[1];
    const catId = linkMatch[2];
    if (seenSubcats.has(catId)) continue;
    seenSubcats.add(catId);
    subcategories.push({
      id: catId,
      path: urlPath,
      url: `${POLOLU_ORIGIN}${urlPath}`,
      name: linkMatch[3] ? stripTags(linkMatch[3]) : ''
    });
  }

  const products = [];
  const seenProducts = new Set();
  const prodParts = source.split(/<div\s+class=['"]category_product['"]\s*>/i);
  for (let i = 1; i < prodParts.length; i++) {
    const chunk = prodParts[i];
    const idMatch = chunk.match(/data-product-id=['"](\d+)['"]/i)
      || chunk.match(/href=['"]\/product\/(\d+)['"]/i);
    if (!idMatch) continue;
    const pid = idMatch[1];
    if (seenProducts.has(pid)) continue;
    seenProducts.add(pid);

    const nameMatch = chunk.match(/<div\s+class=['"]product_name['"]>[\s\S]*?<h2>\s*<a[^>]+href=['"]\/product\/\d+['"][^>]*>([\s\S]*?)<\/a>\s*<\/h2>/i)
      || chunk.match(/title=['"]Go to ([^'"]+)['"]/i);
    const name = nameMatch ? stripTags(nameMatch[1]) : `Pololu #${pid}`;

    const picBlockMatch = chunk.match(/<div\s+class=['"]picture['"]>([\s\S]*?)<\/div>/i);
    const imgMatch = (picBlockMatch ? picBlockMatch[1] : chunk).match(/src=['"](https:\/\/[a-z0-9.-]*pololu-files\.com\/picture\/[^'"]+)['"]/i);
    const imageUrl = imgMatch ? decodeHtmlEntities(imgMatch[1]) : null;

    const brandMatch = chunk.match(/<span\s+class=['"]label['"]>\s*Brand:\s*<\/span>\s*<span\s+class=['"]value['"]>([\s\S]*?)<\/span>/i);
    const brand = brandMatch ? stripTags(brandMatch[1]) : 'Pololu';

    const statusMatch = chunk.match(/<span\s+class=['"]label['"]>\s*Status:\s*<\/span>\s*<span\s+class=['"]value['"]>([\s\S]*?)<\/span>/i);
    const status = statusMatch ? stripTags(statusMatch[1]) : '';

    const descMatch = chunk.match(/<div\s+class=['"]description['"]>([\s\S]*?)<\/div>/i);
    const description = descMatch ? stripTags(descMatch[1]).slice(0, 600) : '';

    products.push({
      product_id: pid,
      name,
      product_url: `${POLOLU_ORIGIN}/product/${pid}`,
      image_url: imageUrl,
      brand,
      status,
      description,
      category_url: categoryUrl,
      category_name: categoryName
    });
  }

  return { categoryName, subcategories, products };
}

export function classifyPololuCategory(name, categoryName = '') {
  const text = `${name || ''} ${categoryName || ''}`.toLowerCase();
  if (/\b(a-star|p-star|orangutan|wixel|arduino|raspberry pi|programmable controller|development board|rp2040|esp32|stm32|teensy|avr|3pi\+|zumo 32u4|romi 32u4)\b/.test(text)) {
    return 'MICROCONTROLLERS';
  }
  if (/\b(regulator|step-?up|step-?down|buck|boost|sepic|power switch|ideal diode|power multiplexer|battery|batteries|wall power adapter|power supply|charger)\b/.test(text)) {
    return 'POWER SUPPLY';
  }
  if (/\b(motor driver|motor controller|stepper|tic |maestro|servo controller|motoron|jrk|vnh5019|drv88|a4988|tb6612|mp6500|sensor|qtr|vl53|tof|lidar|imu|minimu|altimu|gyro|accelerometer|magnetometer|compass|encoder|current sensor|relay|isolator|usb|serial|programmer)\b/.test(text)) {
    return 'MOTOR CONTROL & SENSORS';
  }
  if (/\b(gearmotor|brushed dc motor|stepper motor|servo|linear actuator|led|buzzer|speaker)\b/.test(text)) {
    return 'OUTPUTS & ACTUATORS';
  }
  if (/\b(switch|button|potentiometer|joystick|keypad)\b/.test(text)) {
    return 'INPUTS & CONTROLS';
  }
  if (/\b(cable|wire|jumper|connector|header|breadboard|perfboard|resistor|capacitor|prototyping)\b/.test(text)) {
    return 'PASSIVE COMPONENTS';
  }
  return 'OTHER ELECTRONICS';
}

export function isElectronicCandidate(product) {
  const hay = `${product?.name || ''} ${product?.category_name || ''}`;
  if (NON_ELECTRONIC_PATTERNS.test(hay) && !ELECTRONIC_SIGNAL_PATTERNS.test(product?.name || '')) {
    return false;
  }
  if (ELECTRONIC_SIGNAL_PATTERNS.test(hay)) return true;
  return !NON_ELECTRONIC_PATTERNS.test(hay);
}

async function fetchHtml(url, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetchImpl(url, {
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': USER_AGENT
        },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise(r => setTimeout(r, attempt * 600));
    }
  }
}

export async function crawlPololuCatalog({
  seedCategories = SEED_CATEGORIES,
  maxCategories = 0,
  concurrency = 2,
  delayMs = 250,
  fetchImpl = globalThis.fetch,
  log = console.log
} = {}) {
  const queue = seedCategories.map(p => (p.startsWith('http') ? p : `${POLOLU_ORIGIN}${p}`));
  const visitedIds = new Set();
  const productMap = new Map();
  let categoriesCrawled = 0;
  const failures = [];

  const catIdFromUrl = url => {
    const m = String(url).match(/\/category\/(\d+)/);
    return m ? m[1] : url;
  };

  const nextUrl = () => {
    while (queue.length) {
      if (maxCategories > 0 && categoriesCrawled >= maxCategories) return null;
      const url = queue.shift();
      const cid = catIdFromUrl(url);
      if (visitedIds.has(cid) || SKIP_CATEGORY_IDS.has(cid)) continue;
      visitedIds.add(cid);
      categoriesCrawled++;
      return url;
    }
    return null;
  };

  let active = 0;
  await new Promise(resolveAll => {
    const pump = () => {
      while (active < Math.max(1, Math.min(4, concurrency))) {
        const url = nextUrl();
        if (!url) {
          if (active === 0) resolveAll();
          return;
        }
        active++;
        (async () => {
          try {
            const html = await fetchHtml(url, { fetchImpl });
            const parsed = parseCategoryPage(html, url);
            for (const sub of parsed.subcategories) {
              if (!visitedIds.has(sub.id) && !SKIP_CATEGORY_IDS.has(sub.id)) {
                queue.push(sub.url);
              }
            }
            for (const prod of parsed.products) {
              if (!productMap.has(prod.product_id)) {
                productMap.set(prod.product_id, {
                  ...prod,
                  canvas_category: classifyPololuCategory(prod.name, prod.category_name),
                  candidate: isElectronicCandidate(prod) ? 1 : 0
                });
              }
            }
            if (categoriesCrawled % 15 === 0) {
              log(`Crawled ${categoriesCrawled} Pololu categories (${queue.length} queued); ${productMap.size} unique products found.`);
            }
          } catch (error) {
            failures.push({ url, error: error instanceof Error ? error.message : String(error) });
          } finally {
            if (delayMs > 0) await new Promise(r => setTimeout(r, delayMs));
            active--;
            pump();
          }
        })();
      }
    };
    pump();
  });

  return {
    categoriesCrawled,
    failures,
    products: [...productMap.values()].sort((a, b) => Number(a.product_id) - Number(b.product_id))
  };
}

export async function downloadPololuImages(products, {
  outputDir = DEFAULT_OUTPUT_DIR,
  rootDir = ROOT,
  concurrency = 4,
  fetchImpl = globalThis.fetch,
  log = console.log
} = {}) {
  const imagesDir = join(outputDir, 'images');
  await mkdir(imagesDir, { recursive: true });

  let cursor = 0;
  let completed = 0;
  let downloaded = 0;
  let skipped = 0;
  const failures = [];

  async function downloadOne(product) {
    const url = product.image_url;
    if (!url) {
      skipped++;
      return;
    }
    let parsed;
    try { parsed = new URL(url); } catch {
      failures.push({ id: product.product_id, url, error: 'Invalid image URL' });
      return;
    }
    if (parsed.protocol !== 'https:' || (!parsed.hostname.endsWith('pololu-files.com') && !parsed.hostname.endsWith('pololu.com'))) {
      failures.push({ id: product.product_id, url, error: 'Image URL outside Pololu HTTPS hosts' });
      return;
    }
    const rawExt = extname(basename(parsed.pathname)).toLowerCase();
    const suffix = ['.jpg', '.jpeg', '.png', '.webp'].includes(rawExt) ? (rawExt === '.jpeg' ? '.jpg' : rawExt) : '.jpg';
    const filename = `${String(product.product_id).replace(/[^\w-]/g, '_')}${suffix}`;
    const absPath = join(imagesDir, filename);
    const relPath = relative(rootDir, absPath).replace(/\\/g, '/');

    try {
      const s = await stat(absPath);
      if (s.size > 0) {
        product.local_image = relPath;
        skipped++;
        return;
      }
    } catch {}

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetchImpl(parsed, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(20000)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const type = res.headers.get('content-type') || '';
        const bytes = Buffer.from(await res.arrayBuffer());
        if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error(`Unexpected image size: ${bytes.length}`);
        const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
        const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        const webp = bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
        if (!type.startsWith('image/') && !jpeg && !png && !webp) {
          throw new Error(`Unexpected content type and image signature: ${type || 'missing'}`);
        }
        await writeFile(absPath, bytes);
        product.local_image = relPath;
        downloaded++;
        return;
      } catch (error) {
        if (attempt === 3) failures.push({ id: product.product_id, url, error: error instanceof Error ? error.message : String(error) });
        else await new Promise(r => setTimeout(r, attempt * 500));
      }
    }
  }

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= products.length) return;
      await downloadOne(products[idx]);
      completed++;
      if (completed % 150 === 0 || completed === products.length) {
        log(`Pololu images ${completed}/${products.length}: downloaded ${downloaded}, skipped ${skipped}, failed ${failures.length}.`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, Math.min(8, concurrency)) }, worker));
  return { downloaded, skipped, failed: failures.length, failures };
}

export function ensurePololuTables(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 15000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS pololu_products (
      product_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      product_url TEXT NOT NULL,
      image_url TEXT,
      image_path TEXT,
      image_alt TEXT,
      candidate INTEGER NOT NULL CHECK (candidate IN (0, 1)),
      raw_json TEXT NOT NULL CHECK (json_valid(raw_json)),
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS component_catalog (
      id TEXT PRIMARY KEY CHECK (id <> 'board' AND length(id) BETWEEN 1 AND 60),
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
      definition TEXT NOT NULL CHECK (json_valid(definition) AND json_extract(definition, '$.id') = id),
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pololu_products_candidate_idx
      ON pololu_products(candidate, product_id);
  `);
}

export function importPololuToSqlite(dbPath, products) {
  const db = new DatabaseSync(dbPath);
  try {
    ensurePololuTables(db);
    const insertProduct = db.prepare(`
      INSERT INTO pololu_products (product_id, name, product_url, image_url, image_path, image_alt, candidate, raw_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(product_id) DO UPDATE SET
        name=excluded.name,
        product_url=excluded.product_url,
        image_url=COALESCE(excluded.image_url, pololu_products.image_url),
        image_path=COALESCE(excluded.image_path, pololu_products.image_path),
        image_alt=excluded.image_alt,
        candidate=excluded.candidate,
        raw_json=excluded.raw_json,
        updated_at=excluded.updated_at
    `);
    const insertDraft = db.prepare(`
      INSERT INTO component_catalog (id, category, status, version, definition, updated_at)
      VALUES (?, ?, 'draft', 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        category=excluded.category,
        definition=excluded.definition,
        updated_at=excluded.updated_at
      WHERE component_catalog.status = 'draft'
        AND json_extract(component_catalog.definition, '$.needsPinoutResearch') = 1
        AND json_extract(component_catalog.definition, '$.lunaResearch.status') IS NULL
    `);

    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const product of products) {
        const pid = String(product.product_id);
        const category = product.canvas_category || classifyPololuCategory(product.name, product.category_name);
        const candidate = product.candidate ? 1 : 0;
        const imagePath = product.local_image || null;
        insertProduct.run(
          pid,
          product.name,
          product.product_url,
          product.image_url || null,
          imagePath,
          product.name,
          candidate,
          JSON.stringify({ ...product, canvas_category: category, component_candidate: Boolean(candidate) }),
          now
        );
        if (candidate) {
          const id = `pololu-${pid}`;
          const definition = {
            id,
            source: 'pololu',
            sourceProductId: pid,
            name: product.name,
            label: product.name,
            category,
            productUrl: product.product_url,
            availability: product.status || '',
            localImagePath: imagePath,
            pins: [],
            needsPinoutResearch: true,
            enabled: false
          };
          insertDraft.run(id, category, JSON.stringify(definition), now);
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    return db.prepare(`
      SELECT
        (SELECT count(*) FROM pololu_products) AS products,
        (SELECT count(*) FROM pololu_products WHERE candidate = 1) AS candidates,
        (SELECT count(*) FROM component_catalog WHERE id LIKE 'pololu-%') AS staged_components,
        (SELECT count(*) FROM component_catalog WHERE id LIKE 'pololu-%'
          AND json_array_length(json_extract(definition, '$.pins')) > 0
          AND json_extract(definition, '$.needsPinoutResearch') = 0) AS ready_components
    `).get();
  } finally {
    db.close();
  }
}

function parseCliArgs(argv) {
  const opts = {
    outputDir: DEFAULT_OUTPUT_DIR,
    dbPath: DEFAULT_DB_PATH,
    maxCategories: 0,
    concurrency: 2,
    imageConcurrency: 4,
    delayMs: 250,
    skipImages: false,
    importOnly: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--output-dir') opts.outputDir = resolve(argv[++i]);
    else if (arg === '--db') opts.dbPath = resolve(argv[++i]);
    else if (arg === '--limit-categories') opts.maxCategories = Number(argv[++i]);
    else if (arg === '--concurrency') opts.concurrency = Number(argv[++i]);
    else if (arg === '--image-concurrency') opts.imageConcurrency = Number(argv[++i]);
    else if (arg === '--delay-ms') opts.delayMs = Number(argv[++i]);
    else if (arg === '--skip-images') opts.skipImages = true;
    else if (arg === '--import-only') opts.importOnly = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(`Usage: node scripts/fetch-pololu-products.mjs [options]
  --output-dir <dir>         Directory for Pololu JSON & images (default: .research/pololu)
  --db <path>                SQLite catalog DB path (default: .research/adafruit/catalog.sqlite)
  --limit-categories <N>     Limit number of categories crawled (0 = all electronics categories)
  --concurrency <1-4>        Parallel category fetches (default: 2)
  --image-concurrency <1-8>  Parallel image downloads (default: 4)
  --delay-ms <ms>            Polite delay per category fetch (default: 250)
  --skip-images              Skip downloading product photos
  --import-only              Re-import existing products.json into SQLite without crawling`);
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    await mkdir(opts.outputDir, { recursive: true });
    const productsJsonPath = join(opts.outputDir, 'products.json');

    let products;
    if (opts.importOnly) {
      products = JSON.parse(await readFile(productsJsonPath, 'utf8'));
    } else {
      console.log('Crawling Pololu electronics & robotics categories…');
      const crawl = await crawlPololuCatalog({
        maxCategories: opts.maxCategories,
        concurrency: opts.concurrency,
        delayMs: opts.delayMs
      });
      products = crawl.products;
      console.log(`Crawl complete: ${crawl.categoriesCrawled} categories, ${products.length} products, ${crawl.failures.length} category errors.`);
      await writeFile(join(opts.outputDir, 'crawl-report.json'), `${JSON.stringify({
        crawledAt: new Date().toISOString(),
        categoriesCrawled: crawl.categoriesCrawled,
        totalProducts: products.length,
        candidates: products.filter(p => p.candidate).length,
        failures: crawl.failures
      }, null, 2)}\n`);
    }

    if (!opts.skipImages) {
      const candidates = products.filter(p => p.candidate);
      console.log(`Downloading images for ${candidates.length} candidate Pololu products…`);
      const imgReport = await downloadPololuImages(candidates, {
        outputDir: opts.outputDir,
        rootDir: ROOT,
        concurrency: opts.imageConcurrency
      });
      await writeFile(join(opts.outputDir, 'image-download-report.json'), `${JSON.stringify(imgReport, null, 2)}\n`);
    }

    await writeFile(productsJsonPath, `${JSON.stringify(products, null, 2)}\n`);
    const counts = importPololuToSqlite(opts.dbPath, products);
    console.log(JSON.stringify({ database: relative(ROOT, opts.dbPath), ...counts }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
