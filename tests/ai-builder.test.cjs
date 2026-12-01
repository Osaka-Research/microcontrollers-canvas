const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = (() => { try { return require('jsdom'); } catch { return require('../.qa/node_modules/jsdom'); } })();

function boot(url = 'http://127.0.0.1:4173', fetchImpl) {
  const dom = new JSDOM(fs.readFileSync('dist/canvas.html', 'utf8'), { url, runScripts: 'outside-only' });
  const w = dom.window;
  w.requestAnimationFrame = () => 0;
  w.structuredClone = structuredClone;
  w.TextDecoder = TextDecoder;
  w.confirm = () => true;
  w.Worker = class { postMessage() {} terminate() {} };
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.fetch = fetchImpl || (async () => Response.json({ session: { sharing: false } }));
  const ctx = dom.getInternalVMContext();
  const run = code => vm.runInContext(code, ctx);
  for (const file of ['firmware-engine.js', 'component-registry.js', 'model.js', 'app.js', 'developer.js', 'firmware.js', 'wiring.js', 'ai-config.js', 'ai-builder.js']) {
    vm.runInContext(fs.readFileSync('dist/' + file, 'utf8'), ctx, { filename: file });
  }
  w.refreshComponentRegistry(require('../scripts/initial-component-catalog.cjs'));
  return { dom, w, run, $: s => w.document.querySelector(s) };
}

test('ai-builder initializes cleanly, switches providers, and preserves status after build', async () => {
  const requests = [];
  const fetchMock = async (url, options = {}) => {
    requests.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    if (url === '/api/chatgpt/session') {
      return Response.json({ session: { status: 'connected', sharing: true, profileLabel: 'dev@example.com' } });
    }
    if (url === '/api/chatgpt/models') {
      return Response.json({ models: [{ slug: 'gpt-6-luna' }] });
    }
    if (url === '/api/build') {
      const payload = JSON.parse(options.body);
      if (payload.action === 'check') return Response.json({ valid: true });
      return Response.json({
        plan: { summary: 'Added an LED.', components: [{ type: 'led', pack: '', pinDirections: [] }], wires: [] },
        definitions: [],
        sources: []
      });
    }
    return new Response(null, { status: 404 });
  };

  const b = boot('http://127.0.0.1:4173', fetchMock);
  try {
    const { $, w, run } = b;
    assert.ok($('#aiBuilder'));
    // Wait for async refreshChatGPT() on local 127.0.0.1
    await new Promise(r => setTimeout(r, 20));
    assert.match($('#aiState').textContent, /Using ChatGPT plan · dev@example\.com/);

    // Run a build under ChatGPT plan and verify status label is preserved
    $('#aiPrompt').value = 'Add an LED';
    $('#aiForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 20));
    assert.equal(run('state.nodes.length'), 1);
    assert.match($('#aiState').textContent, /Using ChatGPT plan · dev@example\.com/);

    // Switch to API key mode, connect a key, and build
    $('#apiKeyMode').click();
    assert.match($('#aiState').textContent, /OpenAI API key/);
    $('#aiPrompt').value = 'sk-test-valid-key-1234567890';
    $('#aiForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 20));
    assert.match($('#aiState').textContent, /API key connected · MCC AI ready/);

    $('#aiPrompt').value = 'Add another LED';
    $('#aiForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 20));
    assert.equal(run('state.nodes.length'), 2);
    assert.match($('#aiState').textContent, /API key connected · MCC AI ready/);
  } finally {
    b.dom.window.close();
  }
});

test('ai-builder auto-activates local Gemini when available and supports Gemini API key mode', async () => {
  const requests = [];
  const fetchMock = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, method: options.method || 'GET', body });
    if (url === '/api/chatgpt/session') return Response.json({ session: { sharing: false } });
    if (url === '/api/gemini/status') return Response.json({ available: true, model: 'gemini-4-neon-medium', provider: 'gemini', localOnly: true });
    if (url === '/api/build') {
      return Response.json({
        plan: { summary: 'Built with Gemini.', components: [{ type: 'led', pack: '', pinDirections: [] }], wires: [] },
        definitions: [],
        sources: [{ title: 'Adafruit LED Guide', url: 'https://learn.adafruit.com/all-about-leds' }]
      });
    }
    return new Response(null, { status: 404 });
  };

  const b = boot('http://127.0.0.1:4173', fetchMock);
  try {
    const { $, w, run } = b;
    await new Promise(r => setTimeout(r, 25));
    assert.ok($('#geminiMode').classList.contains('active'));
    assert.match($('#aiState').textContent, /Using local Gemini · gemini-4-neon-medium/);
    assert.equal($('#aiPrompt').type, 'text');

    $('#aiPrompt').value = 'Add an LED';
    $('#aiForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 25));
    assert.equal(run('state.nodes.length'), 1);
    assert.equal(requests.find(r => r.url === '/api/build').body.provider, 'gemini');
    assert.match($('#aiState').textContent, /Using local Gemini · gemini-4-neon-medium/);
    assert.match($('#aiMessages').textContent, /Adafruit LED Guide/);
  } finally {
    b.dom.window.close();
  }
});

test('api/build supports local Gemini runner, Gemini API key check/build, and catalog compaction', async t => {
  const os = require('node:os');
  const path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const build = require('../api/build.js');
  const { resetRateLimits } = require('../api/lib/rate-limit.js');
  const { invalidateLocalCache } = require('../api/lib/catalog.js');
  const initialCatalog = require('../scripts/initial-component-catalog.cjs');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcc-gem-'));
  const dbPath = path.join(tmpDir, 'catalog.sqlite');
  const prevLocalDb = process.env.LOCAL_COMPONENT_DB;

  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE component_catalog (id TEXT PRIMARY KEY, category TEXT, status TEXT, version INTEGER, definition TEXT, updated_at TEXT);
    CREATE TABLE adafruit_products (product_id TEXT PRIMARY KEY, raw_json TEXT);
  `);
  const insert = db.prepare(`INSERT INTO component_catalog VALUES (?, ?, 'published', 1, ?, ?)`);
  for (const def of initialCatalog.filter(d => d.enabled !== false)) {
    insert.run(def.id, def.category, JSON.stringify({ ...def, needsPinoutResearch: 0 }), new Date().toISOString());
  }
  db.close();

  process.env.LOCAL_COMPONENT_DB = dbPath;
  resetRateLimits();
  invalidateLocalCache();
  t.after(() => {
    resetRateLimits();
    invalidateLocalCache();
    if (prevLocalDb === undefined) delete process.env.LOCAL_COMPONENT_DB; else process.env.LOCAL_COMPONENT_DB = prevLocalDb;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function callBuild(body, extraReq = {}) {
    const res = {
      statusCode: 0,
      setHeader() {},
      end(v) { this.body = v ? JSON.parse(v) : null; }
    };
    await build({ method: 'POST', headers: { origin: 'http://127.0.0.1:4173' }, body, ...extraReq }, res);
    return res;
  }

  // 1. Local Gemini via req.gemini (and verify schema has no empty enum values)
  let capturedSchema = null;
  const localRes = await callBuild(
    { action: 'build', provider: 'gemini', idea: 'Add an LED', context: { components: [] } },
    {
      gemini: {
        async getStatus() { return { available: true, model: 'gemini-4-neon-medium' }; },
        async generateStructured({ schema }) {
          capturedSchema = schema;
          return {
            text: JSON.stringify({ summary: 'Added an LED with local Gemini.', components: [{ type: 'led', pack: 'none', pinDirections: [] }], wires: [] }),
            sources: []
          };
        }
      }
    }
  );
  assert.equal(localRes.statusCode, 200);
  assert.equal(localRes.body.plan.components[0].type, 'led');
  assert.equal(localRes.body.plan.components[0].pack, '');
  assert.ok(capturedSchema);
  assert.ok(!capturedSchema.properties.components.items.properties.pack.enum.includes(''));
  assert.ok(capturedSchema.properties.components.items.properties.pack.enum.includes('none'));

  // 2. Gemini API key auto-detection & Gemini REST API check/build
  const fakeKey = 'AIzaSyTestGeminiKey1234567890123456789';
  t.mock.method(global, 'fetch', async (url) => {
    const u = String(url);
    assert.ok(u.startsWith('https://generativelanguage.googleapis.com/v1beta/models/'));
    if (u.includes(':generateContent')) {
      return Response.json({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({ summary: 'Added an LED via Gemini API.', components: [{ type: 'led', pack: '', pinDirections: [] }], wires: [] })
            }]
          },
          groundingMetadata: {
            groundingChunks: [{ web: { uri: 'https://learn.adafruit.com/leds', title: 'LED Reference' } }]
          }
        }]
      });
    }
    return Response.json({ name: 'models/gemini-2.5-flash' });
  });

  const checkRes = await callBuild({ action: 'check', provider: 'apiKey', apiKey: fakeKey });
  assert.equal(checkRes.statusCode, 200);
  assert.equal(checkRes.body.valid, true);
  assert.equal(checkRes.body.provider, 'geminiApi');

  const apiRes = await callBuild({ action: 'build', provider: 'geminiApi', apiKey: fakeKey, idea: 'Add an LED', context: { components: [] } });
  assert.equal(apiRes.statusCode, 200);
  assert.equal(apiRes.body.plan.components[0].type, 'led');
  assert.equal(apiRes.body.sources[0].url, 'https://learn.adafruit.com/leds');

  // 3. selectPromptCatalog compacts large catalogs while keeping core & keyword-matched parts
  const hugeCatalog = [
    ...initialCatalog,
    ...Array.from({ length: 120 }, (_, i) => ({
      id: `adafruit-${1000 + i}`,
      name: i === 77 ? 'Adafruit BME280 Temperature Humidity Sensor' : `Generic Part ${i}`,
      category: 'SENSORS',
      enabled: true,
      pins: [{ id: 'vin', name: 'VIN', kind: 'power-input' }]
    }))
  ];
  const compact = build.selectPromptCatalog(hugeCatalog, 'Build a BME280 sensor node', [], [], []);
  assert.ok(compact.length < 55);
  assert.ok(compact.some(d => d.id === 'adafruit-1077'));
  assert.ok(compact.some(d => d.id === 'esp8266'));

  // 4. validateBuildPlan & RobotModel.valid accept generic parts with bidirectional pinDirections
  const { validateBuildPlan } = require('../api/lib/plan-validator.js');
  const genericMcu = {
    id: 'adafruit-9999',
    name: 'Test Feather RP2040',
    category: 'MICROCONTROLLERS',
    renderer: 'generic',
    behavior: 'none',
    enabled: true,
    pins: [
      { id: '3v', name: '3V', kind: 'power' },
      { id: 'gnd', name: 'GND', kind: 'ground' },
      { id: 'd5', name: 'D5', kind: 'bidirectional' }
    ]
  };
  const biCheck = validateBuildPlan(
    {
      summary: 'Wire Feather D5 to LED.',
      components: [
        { type: 'adafruit-9999', pack: 'none', pinDirections: [{ pin: 2, direction: 'output' }] },
        { type: 'led', pack: 'none', pinDirections: [] }
      ],
      wires: [
        { aComponent: 0, aPin: 2, bComponent: 1, bPin: 0 },
        { aComponent: 0, aPin: 1, bComponent: 1, bPin: 1 }
      ]
    },
    [],
    [...initialCatalog, genericMcu]
  );
  assert.equal(biCheck.ok, true, biCheck.error);
  assert.equal(biCheck.plan.components[0].pack, '');

  // 5. SSE streaming mode emits status, component, wire, and done events incrementally
  const sseChunks = [];
  const sseHeaders = {};
  const sseRes = {
    statusCode: 0,
    writableEnded: false,
    setHeader(k, v) { sseHeaders[k.toLowerCase()] = v; },
    flushHeaders() {},
    write(chunk) { sseChunks.push(String(chunk)); },
    end(chunk) { if (chunk) sseChunks.push(String(chunk)); this.writableEnded = true; }
  };
  await build({
    method: 'POST',
    headers: { origin: 'http://127.0.0.1:4173' },
    body: { action: 'build', provider: 'gemini', stream: true, idea: 'Blink an LED with ESP8266 and resistor', context: { components: [] } },
    gemini: {
      async getStatus() { return { available: true, model: 'gemini-4-neon-medium' }; },
      async streamNdjson({ onLine }) {
        onLine({ op: 'component', type: 'esp8266', pack: 'none', pinDirections: [] });
        onLine({ op: 'component', type: 'resistor', pack: 'none', pinDirections: [] });
        onLine({ op: 'component', type: 'led', pack: 'none', pinDirections: [] });
        onLine({ op: 'wire', aComponent: 0, aPin: 5, bComponent: 1, bPin: 0 });
        onLine({ op: 'wire', aComponent: 1, aPin: 1, bComponent: 2, bPin: 0 });
        onLine({ op: 'wire', aComponent: 0, aPin: 12, bComponent: 2, bPin: 1 });
        onLine({ op: 'done', summary: 'Streamed an ESP8266 LED blink circuit.' });
        return { emittedLines: 7, sources: [] };
      }
    }
  }, sseRes);
  assert.equal(sseRes.statusCode, 200);
  assert.match(sseHeaders['content-type'], /text\/event-stream/);
  const rawSse = sseChunks.join('');
  assert.match(rawSse, /event: status/);
  assert.match(rawSse, /event: component[\s\S]*"type":"esp8266"/);
  assert.match(rawSse, /event: component[\s\S]*"type":"led"/);
  assert.match(rawSse, /event: wire/);
  assert.match(rawSse, /event: done[\s\S]*"added":3[\s\S]*"connected":3/);

  // 6. Concurrent incremental validators never clobber each other's ComponentRegistry
  const { createIncrementalValidator } = require('../api/lib/plan-validator.js');
  const v1 = createIncrementalValidator([], initialCatalog);
  const v2 = createIncrementalValidator([], initialCatalog);
  assert.equal(v1.addComponent({ type: 'led', pack: 'none', pinDirections: [] }).ok, true);
  v1.close();
  assert.equal(v2.addComponent({ type: 'battery', pack: 'nineVolt', pinDirections: [] }).ok, true);
  v2.close();
});

test('ai-builder streams components and wires live onto the canvas via SSE', async () => {
  const sseBody = [
    'event: status\ndata: {"message":"Gemini is placing parts live…"}\n\n',
    'event: component\ndata: {"component":{"type":"esp8266","pack":"","pinDirections":[]},"definition":null,"index":0}\n\n',
    'event: component\ndata: {"component":{"type":"led","pack":"","pinDirections":[]},"definition":null,"index":1}\n\n',
    'event: wire\ndata: {"wire":{"aComponent":0,"aPin":0,"bComponent":1,"bPin":0}}\n\n',
    'event: wire\ndata: {"wire":{"aComponent":0,"aPin":12,"bComponent":1,"bPin":1}}\n\n',
    'event: done\ndata: {"summary":"Streamed live circuit.","added":2,"connected":2,"sources":[]}\n\n'
  ];
  const fetchMock = async (url, options = {}) => {
    if (url === '/api/chatgpt/session') return Response.json({ session: { sharing: false } });
    if (url === '/api/gemini/status') return Response.json({ available: true, model: 'gemini-4-neon-medium', provider: 'gemini', localOnly: true });
    if (url === '/api/build') {
      const payload = JSON.parse(options.body);
      assert.equal(payload.stream, true);
      const stream = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder();
          for (const chunk of sseBody) controller.enqueue(enc.encode(chunk));
          controller.close();
        }
      });
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
    }
    return new Response(null, { status: 404 });
  };

  const b = boot('http://127.0.0.1:4173', fetchMock);
  try {
    const { $, w, run } = b;
    await new Promise(r => setTimeout(r, 25));
    $('#aiPrompt').value = 'Connect MCU to LED';
    $('#aiForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 35));
    assert.equal(run('state.nodes.length'), 2);
    assert.equal(run('state.wires.length'), 2);
    assert.match($('#aiMessages').textContent, /Streamed live circuit\./);
    assert.match($('#aiMessages').textContent, /Added 2 parts and 2 connections/);
  } finally {
    b.dom.window.close();
  }
});
