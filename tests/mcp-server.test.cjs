const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const initialCatalog = require('../scripts/initial-component-catalog.cjs');

function spawnMcpClient(env) {
  const child = spawn(process.execPath, [path.resolve('scripts/mcc-mcp-server.mjs')], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  let buf = '';
  const pending = new Map();
  child.stdout.on('data', chunk => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const resolve = pending.get(msg.id);
      if (resolve) { pending.delete(msg.id); resolve(msg); }
    }
  });
  let nextId = 1;
  function send(method, params) {
    const id = nextId++;
    const p = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), 15000);
      pending.set(id, msg => { clearTimeout(t); resolve(msg); });
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    return p;
  }
  function close() {
    child.stdin.end();
    child.kill();
  }
  return { send, close, child };
}

test('MCC MCP server handles initialize, catalog search, circuit validation, BOM export, and real MicroPython simulation over stdio', async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcc-mcp-'));
  const dbPath = path.join(tmpDir, 'catalog.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE component_catalog (id TEXT PRIMARY KEY, category TEXT, status TEXT, version INTEGER, definition TEXT, updated_at TEXT);
    CREATE TABLE adafruit_products (product_id TEXT PRIMARY KEY, raw_json TEXT);
  `);
  const insert = db.prepare(`INSERT INTO component_catalog VALUES (?, ?, 'published', 1, ?, ?)`);
  for (const d of initialCatalog.filter(x => x.enabled !== false)) {
    insert.run(d.id, d.category, JSON.stringify({ ...d, needsPinoutResearch: 0 }), new Date().toISOString());
  }
  db.close();

  const mcp = spawnMcpClient({ LOCAL_COMPONENT_DB: dbPath });
  t.after(() => {
    mcp.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const init = await mcp.send('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });
  assert.equal(init.result.serverInfo.name, 'microcontrollers-canvas');

  const listed = await mcp.send('tools/list', {});
  const names = listed.result.tools.map(tool => tool.name);
  assert.deepEqual(names, [
    'mcc_search_parts',
    'mcc_get_part',
    'mcc_build_and_validate_circuit',
    'mcc_render_circuit_svg',
    'mcc_simulate_micropython',
    'mcc_export_wiring_guide',
    'mcc_list_projects'
  ]);

  // Search parts
  const searchRes = await mcp.send('tools/call', { name: 'mcc_search_parts', arguments: { query: 'potentiometer' } });
  const searchData = JSON.parse(searchRes.result.content[0].text);
  assert.ok(searchData.parts.some(p => p.id === 'potentiometer'));

  // Get part details
  const partRes = await mcp.send('tools/call', { name: 'mcc_get_part', arguments: { id: 'esp8266' } });
  const partData = JSON.parse(partRes.result.content[0].text);
  assert.equal(partData.id, 'esp8266');
  assert.ok(partData.pins.length === 30);

  // Build & validate circuit (NodeMCU D4 -> Resistor -> LED Anode, GND -> LED Cathode) + save
  const buildRes = await mcp.send('tools/call', {
    name: 'mcc_build_and_validate_circuit',
    arguments: {
      name: 'Safe Blink',
      components: [
        { type: 'esp8266' },
        { type: 'resistor', ohms: 220 },
        { type: 'led' }
      ],
      wires: [
        { aComponent: 0, aPin: 4, bComponent: 1, bPin: 0 },
        { aComponent: 1, aPin: 1, bComponent: 2, bPin: 0 },
        { aComponent: 0, aPin: 12, bComponent: 2, bPin: 1 }
      ],
      micropythonScript: 'from machine import Pin\nPin(2, Pin.OUT).value(1)',
      save: true,
      pushToCanvas: false
    }
  });
  assert.notEqual(buildRes.result.isError, true);
  const built = JSON.parse(buildRes.result.content[0].text);
  assert.equal(built.valid, true);
  assert.equal(built.diagnostics.length, 0);
  assert.ok(built.saved.id);
  assert.match(built.wiringGuide, /Bill of Materials/);
  assert.match(built.wiringGuide, /Pin-to-Pin Connections/);

  // Reject invalid wire (LED anode to LED anode)
  const badRes = await mcp.send('tools/call', {
    name: 'mcc_build_and_validate_circuit',
    arguments: {
      components: [{ type: 'led' }, { type: 'led' }],
      wires: [{ aComponent: 0, aPin: 0, bComponent: 1, bPin: 0 }]
    }
  });
  assert.equal(badRes.result.isError, true);
  assert.match(badRes.result.content[0].text, /rejected by RobotModel/);

  // List projects + export wiring guide by saved project ID
  const projList = JSON.parse((await mcp.send('tools/call', { name: 'mcc_list_projects', arguments: {} })).result.content[0].text);
  assert.equal(projList.projects.length, 1);
  assert.equal(projList.projects[0].id, built.saved.id);

  const guide = JSON.parse((await mcp.send('tools/call', { name: 'mcc_export_wiring_guide', arguments: { projectId: built.saved.id } })).result.content[0].text);
  assert.match(guide.markdown, /Safe Blink/);

  // Render saved catalog circuit to standalone SVG + share URL + file output
  const outSvgPath = path.join(tmpDir, 'safe-blink.svg');
  const svgRes = await mcp.send('tools/call', {
    name: 'mcc_render_circuit_svg',
    arguments: { projectId: built.saved.id, outputPath: outSvgPath }
  });
  assert.notEqual(svgRes.result.isError, true);
  const svgData = JSON.parse(svgRes.result.content[0].text);
  assert.equal(svgData.view, 'schematic');
  assert.equal(svgData.theme, 'dark');
  assert.equal(svgData.nodeCount, 3);
  assert.equal(svgData.wireCount, 3);
  assert.equal(svgData.hasCustomParts, false);
  assert.match(svgData.svg, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg /);
  assert.match(svgData.svg, /Safe Blink/);
  assert.match(svgData.svg, /data-ref="U1"/);
  assert.match(svgData.svg, /data-ref="R1"/);
  assert.match(svgData.svg, /data-ref="D1"/);
  assert.match(svgData.svg, /class="wire"/);
  assert.match(svgData.shareUrl, /^https:\/\/osaka-research\.github\.io\/microcontrollers-canvas\/\?p=[a-z0-9]+&view=svg#s=[zj]\./);
  assert.equal(fs.readFileSync(outSvgPath, 'utf8'), svgData.svg);

  // Render arbitrary custom circuit (non-catalog parts) using string component IDs & pin names, light PCB view + powerFlags
  const customRes = await mcp.send('tools/call', {
    name: 'mcc_render_circuit_svg',
    arguments: {
      name: 'ESP32-S3 Weather Station',
      view: 'pcb',
      theme: 'light',
      powerFlags: true,
      components: [
        {
          id: 'mcu',
          name: 'ESP32-S3 DevKitC',
          category: 'Microcontroller',
          pins: [
            { name: '3V3', kind: 'power', side: 'left' },
            { name: 'GND', kind: 'ground', side: 'left' },
            { name: 'GPIO21', kind: 'bidirectional', side: 'right' },
            { name: 'GPIO22', kind: 'bidirectional', side: 'right' }
          ]
        },
        {
          id: 'bme',
          name: 'BME280 Sensor',
          category: 'Sensor',
          pins: ['VCC', 'GND', 'SDA', 'SCL']
        },
        {
          id: 'oled',
          name: 'SSD1306 OLED',
          category: 'Display',
          pins: ['VCC', 'GND', 'SDA', 'SCL']
        }
      ],
      wires: [
        { from: 'mcu', fromPin: '3V3', to: 'bme', toPin: 'VCC' },
        { from: 'mcu', fromPin: 'GND', to: 'bme', toPin: 'GND' },
        { from: 'mcu', fromPin: '3V3', to: 'oled', toPin: 'VCC' },
        { from: 'mcu', fromPin: 'GND', to: 'oled', toPin: 'GND' },
        { from: 'mcu', fromPin: 'GPIO21', to: 'bme', toPin: 'SDA' },
        { from: 'mcu', fromPin: 'GPIO22', to: 'bme', toPin: 'SCL' },
        { from: 'mcu', fromPin: 'GPIO21', to: 'oled', toPin: 'SDA' },
        { from: 'mcu', fromPin: 'GPIO22', to: 'oled', toPin: 'SCL' }
      ]
    }
  });
  assert.notEqual(customRes.result.isError, true);
  const customData = JSON.parse(customRes.result.content[0].text);
  assert.equal(customData.hasCustomParts, true);
  assert.equal(customData.view, 'pcb');
  assert.equal(customData.theme, 'light');
  assert.equal(customData.nodeCount, 3);
  assert.equal(customData.wireCount, 8);
  assert.match(customData.svg, /ESP32-S3 Weather Station/);
  assert.match(customData.svg, /F\.Cu \(Horiz\)/);
  assert.match(customData.svg, /B\.Cu \(Vert\)/);
  assert.match(customData.svg, /class="power-flag"/);
  assert.match(customData.svg, /#fbfcf9/);

  // Reject non-.svg outputPath
  const badPathRes = await mcp.send('tools/call', {
    name: 'mcc_render_circuit_svg',
    arguments: { projectId: built.saved.id, outputPath: path.join(tmpDir, 'bad.txt') }
  });
  assert.equal(badPathRes.result.isError, true);
  assert.match(badPathRes.result.content[0].text, /must end with \.svg/);

  // Build + validate + includeSvg in one MCP call
  const oneShotRes = await mcp.send('tools/call', {
    name: 'mcc_build_and_validate_circuit',
    arguments: {
      name: 'One-Shot Blink',
      components: [
        { type: 'esp8266' },
        { type: 'resistor', ohms: 330 },
        { type: 'led' }
      ],
      wires: [
        { aComponent: 0, aPin: 4, bComponent: 1, bPin: 0 },
        { aComponent: 1, aPin: 1, bComponent: 2, bPin: 0 },
        { aComponent: 0, aPin: 12, bComponent: 2, bPin: 1 }
      ],
      includeSvg: true,
      svgTheme: 'light'
    }
  });
  assert.notEqual(oneShotRes.result.isError, true);
  const oneShot = JSON.parse(oneShotRes.result.content[0].text);
  assert.match(oneShot.svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(oneShot.svg, /330 Ω/);
  assert.ok(oneShot.svgWidth > 400 && oneShot.svgHeight > 200);
  assert.ok(oneShot.shareUrl);

  // Real MicroPython simulation over MCP with A0 ADC=0.5 + FRC1 PWM on D4 (GPIO2)
  const simRes = await mcp.send('tools/call', {
    name: 'mcc_simulate_micropython',
    arguments: {
      code: 'from machine import Pin, PWM, ADC\nprint("READ_ADC:", ADC(0).read())\np = PWM(Pin(2), freq=200, duty=512)',
      adc: 0.5,
      runMs: 250
    }
  });
  assert.notEqual(simRes.result.isError, true);
  const sim = JSON.parse(simRes.result.content[0].text);
  const adcNum = Number(sim.serialOutput.match(/READ_ADC:\s*(\d+)/)?.[1]);
  assert.ok(adcNum >= 480 && adcNum <= 540, `Expected ADC ~512, got ${adcNum}`);
  const d4 = sim.activePins['D4 (GPIO2)'];
  assert.ok(d4, 'Expected D4 (GPIO2) active');
  assert.ok(d4.freqHz >= 180 && d4.freqHz <= 220, `Expected ~200 Hz, got ${d4.freqHz}`);
  assert.ok(d4.duty >= 0.44 && d4.duty <= 0.56, `Expected ~0.50 duty, got ${d4.duty}`);
});

test('packaged microcontrollers-canvas-mcp npm tarball runs standalone outside repo with bundled catalog and SVG export', async t => {
  const { execFileSync } = require('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcc-mcp-pkg-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const pkgDir = path.resolve('packages/mcp');
  const tgzName = execFileSync('npm', ['pack', '--pack-destination', tmpDir], {
    cwd: pkgDir,
    encoding: 'utf8'
  }).trim().split('\n').pop().trim();
  const tgzPath = path.join(tmpDir, tgzName);
  assert.ok(fs.existsSync(tgzPath), `Expected packed tarball at ${tgzPath}`);

  const extractDir = path.join(tmpDir, 'unpacked');
  fs.mkdirSync(extractDir, { recursive: true });
  execFileSync('tar', ['-xzf', tgzPath, '-C', extractDir]);

  const binPath = path.join(extractDir, 'package', 'bin', 'mcc-mcp.mjs');
  assert.ok(fs.existsSync(binPath), 'Expected unpacked bin/mcc-mcp.mjs');

  const verOut = execFileSync(process.execPath, [binPath, '--version'], { cwd: tmpDir, encoding: 'utf8' });
  assert.match(verOut, /microcontrollers-canvas-mcp v\d+\.\d+\.\d+/);

  const helpOut = execFileSync(process.execPath, [binPath, '--help'], { cwd: tmpDir, encoding: 'utf8' });
  assert.match(helpOut, /mcc_render_circuit_svg/);

  // Spawn unpacked binary from tmpDir with NO LOCAL_COMPONENT_DB so it uses bundled 700+ part catalog
  const child = spawn(process.execPath, [binPath], {
    cwd: tmpDir,
    env: { ...process.env, LOCAL_COMPONENT_DB: '' },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  let buf = '';
  const pending = new Map();
  child.stdout.on('data', chunk => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const resolve = pending.get(msg.id);
      if (resolve) { pending.delete(msg.id); resolve(msg); }
    }
  });
  let nextId = 1;
  const send = (method, params) => {
    const id = nextId++;
    const p = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), 15000);
      pending.set(id, msg => { clearTimeout(timer); resolve(msg); });
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    return p;
  };
  t.after(() => { child.stdin.end(); child.kill(); });

  const init = await send('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'pkg-test', version: '1.0' } });
  assert.equal(init.result.serverInfo.name, 'microcontrollers-canvas');

  const search = JSON.parse((await send('tools/call', { name: 'mcc_search_parts', arguments: { query: 'feather', limit: 5 } })).result.content[0].text);
  assert.ok(search.totalCatalog >= 500, `Expected bundled 500+ parts, got ${search.totalCatalog}`);
  assert.ok(search.parts.length > 0, 'Expected Feather boards in bundled catalog');

  const rendered = JSON.parse((await send('tools/call', {
    name: 'mcc_render_circuit_svg',
    arguments: {
      name: 'Standalone Tarball Test',
      components: [{ type: 'esp8266' }, { type: 'resistor', ohms: 220 }, { type: 'led' }],
      wires: [
        { aComponent: 0, aPin: 'D4', bComponent: 1, bPin: 0 },
        { aComponent: 1, aPin: 1, bComponent: 2, bPin: 'ANODE +' },
        { aComponent: 0, aPin: 12, bComponent: 2, bPin: 'CATHODE −' }
      ]
    }
  })).result.content[0].text);
  assert.match(rendered.svg, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg /);
  assert.equal(rendered.nodeCount, 3);
  assert.equal(rendered.wireCount, 3);
});
