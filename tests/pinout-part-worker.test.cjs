const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');

test('supplier submission accepts canonical product IDs and rejects untrusted URLs', async () => {
  const { supplierProduct } = await import('../scripts/pinout-part-worker.mjs');
  assert.deepEqual(supplierProduct('https://adafruit.com/product/757?tracking=1'), {
    id: 'adafruit-757', vendor: 'adafruit', productId: '757', url: 'https://www.adafruit.com/product/757'
  });
  assert.equal(supplierProduct('https://www.pololu.com/product/1101/').vendor, 'pololu');
  for (const url of ['https://adafruit.com.example.com/product/757', 'http://www.pololu.com/product/1101',
    'https://www.pololu.com/category/6', 'https://someone@www.adafruit.com/product/757', 'https://www.pololu.com:444/product/1101']) {
    assert.equal(supplierProduct(url), null);
  }
});

test('duplicate submissions share one vendor job and expose the finished part', async t => {
  const { createPartScraper, supplierProduct } = await import('../scripts/pinout-part-worker.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'mcc-scraper-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0;
  let updated = false;
  const worker = createPartScraper({
    databasePath: join(dir, 'catalog.sqlite'), rootDir: dir,
    getCatalog: async () => updated ? [{ id: 'pololu-1101' }] : [],
    onCatalogChanged: () => { updated = true; },
    runProduct: async product => {
      calls++;
      assert.equal(product.vendor, 'pololu');
      assert.equal(product.productId, '1101');
      await delay(35);
      return { compatible: 1 };
    }
  });
  const first = worker.enqueue(supplierProduct('https://www.pololu.com/product/1101'));
  const second = worker.enqueue(supplierProduct('https://pololu.com/product/1101/?tracking=1'));
  assert.equal(first.id, second.id);
  for (let i = 0; i < 60 && worker.get(first.id).status !== 'found'; i++) await delay(20);
  assert.equal(worker.get(first.id).partId, 'pololu-1101');
  assert.equal(calls, 1);
});

test('missing-part history survives restart and follows the selected supplier job', async t => {
  const { createPartScraper, supplierProduct } = await import('../scripts/pinout-part-worker.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'mcc-missing-parts-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = {
    databasePath: join(dir, 'catalog.sqlite'), rootDir: dir,
    getCatalog: async () => [{ id: 'pololu-12009' }],
    onCatalogChanged: () => {}
  };
  const worker = createPartScraper(options);
  assert.equal(worker.recordMissing(' 3.3 V   logic level shifter '), true);
  worker.recordMissing('3.3 v Logic Level Shifter', {
    source: 'pinout', target: 'Sensor', reason: 'The sensor needs level shifting. Keep longer details in the inspector.'
  });
  const job = worker.enqueue(supplierProduct('https://www.pololu.com/product/12009'), '3.3 V logic level shifter');
  for (let i = 0; i < 60 && worker.get(job.id).status !== 'found'; i++) await delay(20);
  const recorded = createPartScraper(options).missingParts();
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].name, '3.3 V logic level shifter');
  assert.equal(recorded[0].source, 'pinout');
  assert.equal(recorded[0].target, 'Sensor');
  assert.equal(recorded[0].reason, 'The sensor needs level shifting.');
  assert.equal(recorded[0].sightings, 2);
  assert.equal(recorded[0].scraperStatus, 'found');
  assert.equal(recorded[0].partId, 'pololu-12009');
});

test('Codex lookup claims a catalog miss once and hands a supplier match to the scraper', async t => {
  const { createPartScraper } = await import('../scripts/pinout-part-worker.mjs');
  const { runMissingParts } = await import('../scripts/find-missing-catalog-parts.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'mcc-codex-parts-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0;
  const scraper = createPartScraper({
    databasePath: join(dir, 'catalog.sqlite'), rootDir: dir,
    getCatalog: async () => [{ id: 'pololu-12009' }], onCatalogChanged: () => {}
  });
  scraper.recordMissing('3.3 V level shifter', { source: 'pinout', target: 'Pressure sensor' });
  const lookup = async entry => {
    calls++;
    assert.equal(entry.target, 'Pressure sensor');
    return { url: 'https://www.pololu.com/product/12009' };
  };
  await runMissingParts({ scraper, lookup, log() {} });
  await runMissingParts({ scraper, lookup, log() {} });
  assert.equal(calls, 1);
  assert.equal(scraper.missingParts()[0].lookupStatus, 'submitted');
  assert.equal(scraper.missingParts()[0].scraperStatus, 'found');
});

test('Gemini missing-part search parses agy JSON output, submits supplier match, and supports retry/status', async t => {
  const { writeFileSync, chmodSync } = require('node:fs');
  const { createPartScraper } = await import('../scripts/pinout-part-worker.mjs');
  const { searchWithGemini, parseAgySearchOutput, runMissingParts } = await import('../scripts/find-missing-catalog-parts.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'mcc-gemini-missing-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  assert.deepEqual(
    parseAgySearchOutput('log line\n{"structured_output":{"url":"https://www.adafruit.com/product/4007","reason":"RCWL-1601 3V/5V ultrasonic sensor"}}\n'),
    { url: 'https://www.adafruit.com/product/4007', reason: 'RCWL-1601 3V/5V ultrasonic sensor' }
  );

  const mockAgy = join(dir, 'mock-agy.mjs');
  writeFileSync(mockAgy, `#!/usr/bin/env node
console.log(JSON.stringify({ structured_output: { url: 'https://www.adafruit.com/product/4007', reason: 'Adafruit RCWL-1601 verified via search_web' } }));
`);
  chmodSync(mockAgy, 0o755);

  let updated = false;
  const scraper = createPartScraper({
    databasePath: join(dir, 'catalog.sqlite'), rootDir: dir,
    getCatalog: async () => updated ? [{ id: 'adafruit-4007', productUrl: 'https://www.adafruit.com/product/4007' }] : [],
    onCatalogChanged: () => { updated = true; },
    runProduct: async product => {
      assert.equal(product.vendor, 'adafruit');
      assert.equal(product.productId, '4007');
      return { compatible: 1 };
    }
  });
  scraper.recordMissing('Adafruit RCWL-1601 3V ultrasonic sensor', { source: 'pinout', target: 'HC-SR04' });
  const beforeStats = scraper.queueStats();
  assert.equal(beforeStats.totalMissing, 1);
  assert.equal(beforeStats.pendingLookup, 1);

  await runMissingParts({
    scraper,
    lookup: entry => searchWithGemini(entry, { agyBin: mockAgy, rootDir: dir }),
    log() {}
  });
  assert.equal(scraper.missingParts()[0].lookupStatus, 'submitted');
  assert.equal(scraper.missingParts()[0].scraperStatus, 'found');
  assert.equal(scraper.missingParts()[0].partId, 'adafruit-4007');

  // Verify resetLookups clears failed lookups for retry.
  scraper.recordMissing('Unmatched part XYZ', { source: 'search' });
  await runMissingParts({ scraper, lookup: async () => ({ url: '', reason: 'None found' }), log() {} });
  assert.equal(scraper.queueStats().lookups.no_match, 1);
  assert.equal(scraper.resetLookups({ retryNoMatch: true }), 1);
  assert.equal(scraper.queueStats().pendingLookup, 1);
});
