const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

test('pololu fetcher parses category HTML, subcategories, product cards, and classifies electronics', async () => {
  const fetcher = await import('../scripts/fetch-pololu-products.mjs');
  const html = `
    <html>
      <head><title>Pololu - Brushed DC Motor Drivers</title></head>
      <body>
        <div class='subcategory'>
          <h2><a href="/category/82/pololu-high-power-motor-drivers">Pololu High-Power Motor Drivers</a></h2>
        </div>
        <div class='category_product'>
          <div class='catalog_header'>
            <div class='picture'>
              <a title="Go to DRV8835 Dual Motor Driver Carrier" href="/product/2135">
                <img alt="" src="https://a.pololu-files.com/picture/0J4052.440x480.jpg?abc123" />
              </a>
            </div>
            <div class='order_form' data-product-id='2135'>
              <table>
                <tr><td><span class='label'>Brand:</span> <span class='value'><a href="/brands/pololu">Pololu</a></span></td></tr>
                <tr><td><span class='label'>Status:</span> <span class='value'>Active and Preferred</span></td></tr>
              </table>
            </div>
          </div>
          <div class='product_name_and_description'>
            <div class='product_name'>
              <h2><a href="/product/2135">DRV8835 Dual Motor Driver Carrier</a></h2>
            </div>
            <div class='description'><p>Dual H-bridge motor driver for 0&ndash;11&nbsp;V DC motors.</p></div>
          </div>
        </div>
        <div class='category_product'>
          <div class='catalog_header'>
            <div class='picture'>
              <a title="Go to Pololu Plastic Mounting Bracket Pair" href="/product/989">
                <img alt="" src="https://a.pololu-files.com/picture/0J1111.440x480.jpg" />
              </a>
            </div>
            <div class='order_form' data-product-id='989'></div>
          </div>
          <div class='product_name_and_description'>
            <div class='product_name'>
              <h2><a href="/product/989">Pololu Plastic Mounting Bracket Pair</a></h2>
            </div>
            <div class='description'><p>Plastic bracket pair for motors.</p></div>
          </div>
        </div>
      </body>
    </html>
  `;

  const parsed = fetcher.parseCategoryPage(html, 'https://www.pololu.com/category/11/brushed-dc-motor-drivers');
  assert.equal(parsed.categoryName, 'Brushed DC Motor Drivers');
  assert.equal(parsed.subcategories.length, 1);
  assert.equal(parsed.subcategories[0].id, '82');
  assert.equal(parsed.products.length, 2);

  const drv = parsed.products[0];
  assert.equal(drv.product_id, '2135');
  assert.equal(drv.name, 'DRV8835 Dual Motor Driver Carrier');
  assert.equal(drv.brand, 'Pololu');
  assert.equal(drv.status, 'Active and Preferred');
  assert.match(drv.description, /0-11 V DC motors/);
  assert.equal(fetcher.classifyPololuCategory(drv.name, parsed.categoryName), 'MOTOR CONTROL & SENSORS');
  assert.equal(fetcher.isElectronicCandidate(drv), true);

  const bracket = parsed.products[1];
  assert.equal(fetcher.isElectronicCandidate(bracket), false);
});

test('pololu worker prioritizes drivers/MCUs, auto-skips mechanicals, validates pins, commits to SQLite, and loads via publishedCatalog', async t => {
  const fetcher = await import('../scripts/fetch-pololu-products.mjs');
  const worker = await import('../scripts/pololu-catalog-worker.mjs');
  const { publishedCatalog, invalidateLocalCache } = require('../api/lib/catalog.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcc-pololu-'));
  t.after(() => {
    delete process.env.LOCAL_COMPONENT_DB;
    invalidateLocalCache();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const pololuArchive = path.join(dir, '.research', 'pololu');
  const imagesDir = path.join(pololuArchive, 'images');
  fs.mkdirSync(imagesDir, { recursive: true });
  const dbPath = path.join(dir, 'catalog.sqlite');

  // Seed empty adafruit_products table so catalog.js LEFT JOIN works identically to prod DB
  const initDb = new DatabaseSync(dbPath);
  initDb.exec(`
    CREATE TABLE adafruit_products (
      product_id TEXT PRIMARY KEY, name TEXT NOT NULL, product_url TEXT NOT NULL,
      image_url TEXT, image_path TEXT, image_alt TEXT, candidate INTEGER NOT NULL,
      raw_json TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);
  initDb.close();

  const items = [
    {
      product_id: '100',
      name: 'Pololu Universal Mounting Hub for 3mm Shaft',
      product_url: 'https://www.pololu.com/product/100',
      image_url: 'https://a.pololu-files.com/picture/0J100.440x480.jpg',
      local_image: '.research/pololu/images/100.jpg',
      brand: 'Pololu',
      status: 'Active and Preferred',
      description: 'Aluminum mounting hub.',
      canvas_category: 'OTHER ELECTRONICS',
      candidate: 1
    },
    {
      product_id: '2135',
      name: 'DRV8835 Dual Motor Driver Carrier',
      product_url: 'https://www.pololu.com/product/2135',
      image_url: 'https://a.pololu-files.com/picture/0J4052.440x480.jpg',
      local_image: '.research/pololu/images/2135.jpg',
      brand: 'Pololu',
      status: 'Active and Preferred',
      description: 'Dual H-bridge motor driver.',
      canvas_category: 'MOTOR CONTROL & SENSORS',
      candidate: 1
    },
    {
      product_id: '2843',
      name: 'Pololu 5V 600mA Step-Down Voltage Regulator D24V6F5',
      product_url: 'https://www.pololu.com/product/2843',
      image_url: 'https://a.pololu-files.com/picture/0J5800.440x480.jpg',
      local_image: '.research/pololu/images/2843.jpg',
      brand: 'Pololu',
      status: 'Active and Preferred',
      description: '5V buck regulator.',
      canvas_category: 'POWER SUPPLY',
      candidate: 1
    }
  ];

  for (const item of items) {
    fs.writeFileSync(path.join(dir, item.local_image), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  }

  const imported = fetcher.importPololuToSqlite(dbPath, items);
  assert.equal(imported.products, 3);
  assert.equal(imported.staged_components, 3);

  const inspectedOrder = [];
  const fakeResearcher = async row => {
    inspectedOrder.push(String(row.product_id));
    if (row.product_id === '2135') {
      return {
        status: 'compatible',
        reason: 'Verified DRV8835 carrier pinout from Pololu product page.',
        help: 'Supply 0–11 V to VIN (motor) and 2–7 V to VCC (logic). Share GND with controller.',
        pins: [
          { id: 'GND', name: 'GND', kind: 'ground-input' },
          { id: 'VCC', name: 'VCC', kind: 'power-input' },
          { id: 'MODE', name: 'MODE', kind: 'input' },
          { id: 'AIN1', name: 'AIN1/APHASE', kind: 'input' },
          { id: 'AIN2', name: 'AIN2/AENABLE', kind: 'input' },
          { id: 'VIN', name: 'VIN', kind: 'power-input' },
          { id: 'AOUT1', name: 'AOUT1', kind: 'output' },
          { id: 'AOUT2', name: 'AOUT2', kind: 'output' }
        ],
        conductors: [],
        sources: [{ label: 'Pololu DRV8835 Product Page', url: 'https://www.pololu.com/product/2135' }]
      };
    }
    if (row.product_id === '2843') {
      // Missing sources -> must downgrade to manual_review
      return {
        status: 'compatible',
        reason: 'Missing URL',
        help: 'Connect VIN, GND, VOUT.',
        pins: [{ id: 'VIN', name: 'VIN', kind: 'power-input' }],
        conductors: [],
        sources: []
      };
    }
    return { status: 'skip', reason: 'Mechanical', help: '', pins: [], conductors: [], sources: [] };
  };

  const result = await worker.runWorker({
    dbPath,
    archiveDir: pololuArchive,
    rootDir: dir,
    delayMs: 0,
    concurrency: 1,
    researcher: fakeResearcher,
    log: () => {}
  });

  // DRV8835 (priority 0) before D24V6F5 regulator (priority 1); Mounting Hub auto-skips without AI call
  assert.deepEqual(inspectedOrder, ['2135', '2843']);
  assert.equal(result.compatible, 1);
  assert.equal(result.manualReview, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.errors, 0);

  // Re-importing Pololu products must NOT overwrite the already-researched DRV8835 component
  fetcher.importPololuToSqlite(dbPath, items);

  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const stats = worker.getCatalogStats(db);
    assert.equal(stats.ready, 1);
    assert.equal(stats.compatible, 1);
    assert.equal(stats.manual_review, 1);
    assert.equal(stats.skip, 1);
    assert.equal(stats.pending, 0);

    const drv = JSON.parse(db.prepare("SELECT definition FROM component_catalog WHERE id = 'pololu-2135'").get().definition);
    assert.equal(drv.enabled, true);
    assert.equal(drv.needsPinoutResearch, false);
    assert.equal(drv.visual.assetUrl, '/local-assets/pololu-2135.jpg');
  } finally {
    db.close();
  }

  // Verify publishedCatalog() exposes the ready Pololu component with Pololu metadata & asset URL
  process.env.LOCAL_COMPONENT_DB = dbPath;
  invalidateLocalCache();
  const catalog = await publishedCatalog();
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].id, 'pololu-2135');
  assert.equal(catalog[0].visual.assetUrl, '/local-assets/pololu-2135.jpg');
  assert.equal(catalog[0].productDetails.manufacturer, 'Pololu');
  assert.equal(catalog[0].productDetails.url, 'https://www.pololu.com/product/2135');
});

test('pololu worker extracts pinout tables and specs from official Pololu product pages', async () => {
  const worker = await import('../scripts/pololu-catalog-worker.mjs');
  const html = `
    <html><body>
      <div class='tab_page'>
        <h3>Pinout</h3>
        <table class="specifications center">
          <tr><th>PIN</th><th>Default State</th><th>Description</th></tr>
          <tr><td>VIN</td><td></td><td>Motor power input 0&ndash;11&nbsp;V.</td></tr>
          <tr><td>GND</td><td></td><td>Common ground.</td></tr>
        </table>
      </div>
      <div id='footer'>Footer text ignored</div>
    </body></html>
  `;
  const extracted = worker.extractPololuPageContext(html);
  assert.match(extracted, /## Pinout/);
  assert.match(extracted, /\| PIN \| Default State \| Description \|/);
  assert.match(extracted, /\| VIN \| Motor power input 0-11 V\. \|/);
  assert.doesNotMatch(extracted, /Footer text ignored/);

  const prompt = worker.buildPrompt({
    product_id: '2135',
    name: 'DRV8835 Dual Motor Driver Carrier',
    product_url: 'https://www.pololu.com/product/2135',
    raw_json: JSON.stringify({ description: 'Dual H-bridge carrier.' })
  }, extracted);
  assert.match(prompt, /Official Pololu product page & specs excerpt/);
  assert.match(prompt, /Motor power input 0-11 V\./);
});
