const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const registry = require('../dist/component-registry.js');
const model = require('../dist/model.js');
const { makeNode, applyPlan } = require('../dist/game/pinout-plan.js');
const { definitions, templates } = require('../dist/game/pinout-data.json');

registry.replace(definitions);

function workbench(...types) {
  return {
    name: 'Test workbench',
    boards: [],
    nodes: [makeNode('controller', 'esp8266', registry), ...types.map((type, index) => makeNode('target' + index, type, registry))],
    wires: []
  };
}

function wire(source, sourcePin, destination, destinationPin) {
  return { from: { node: source, pin: sourcePin }, to: { node: destination, pin: destinationPin } };
}

function ledPlan(target = 'target0', gpio = 'D1') {
  return {
    summary: 'Place a resistor in series.',
    parts: [{ id: 'support1', type: 'resistor' }],
    directions: [],
    wires: [
      wire('controller', gpio, 'support1', 'a'),
      wire('support1', 'b', target, 'anode'),
      wire('controller', 'GND-R2', target, 'cathode')
    ]
  };
}

test('a helper block is staged without mutating the workbench', () => {
  const base = workbench('led');
  const result = applyPlan(base, 'target0', ledPlan(), registry, model);
  assert.equal(base.nodes.length, 2);
  assert.equal(base.wires.length, 0);
  assert.equal(result.additions[0].type, 'resistor');
  assert.equal(result.addedWires.length, 3);
  assert.equal(result.addedWires[2].pin, model.espPins.findIndex(pin => pin.id === 'GND-R2'));
  assert.equal(model.valid(result.project), true);
});

test('wiring a second block preserves earlier routes and uses a new support block', () => {
  const first = applyPlan(workbench('led', 'led'), 'target0', ledPlan(), registry, model);
  const second = applyPlan(first.project, 'target1', ledPlan('target1', 'D2'), registry, model);
  assert.deepEqual(second.project.wires.slice(0, 3), first.project.wires);
  assert.equal(second.project.wires.length, 6);
  assert.notEqual(second.additions[0].id, first.additions[0].id);
});

test('missing pins, reserved pads, and direct LED drives are rejected', () => {
  const base = workbench('led');
  assert.throws(() => applyPlan(base, 'target0', ledPlan('target0', 'D20'), registry, model), /controller\.D20 is missing from the catalog/);
  assert.throws(() => applyPlan(base, 'target0', ledPlan('target0', 'SD3'), registry, model), /controller\.SD3 \(reserved\) → support1\.a \(passive-signal\)/);
  const direct = ledPlan();
  direct.parts = [];
  direct.wires.splice(0, 2, wire('controller', 'D1', 'target0', 'anode'));
  assert.throws(() => applyPlan(base, 'target0', direct, registry, model), /current-limiting resistor/);
});

test('a 5 V echo wire cannot go directly to a NodeMCU input', () => {
  const base = workbench('ultrasonic', 'battery');
  const plan = {
    summary: 'Wire an HC-SR04.',
    parts: [],
    directions: [{ node: 'controller', pin: 'D2', kind: 'input' }],
    wires: [
      wire('controller', 'D1', 'target0', 'trig'),
      wire('target0', 'echo', 'controller', 'D2'),
      wire('target1', 'pos', 'target0', 'vcc'),
      wire('target1', 'neg', 'target0', 'gnd'),
      wire('controller', 'GND-R', 'target1', 'neg')
    ]
  };
  const pins = registry.get('battery').pins;
  plan.wires[2].from.pin = pins.find(pin => pin.kind === 'power').id;
  plan.wires[3].from.pin = pins.find(pin => pin.kind === 'ground').id;
  plan.wires[4].to.pin = plan.wires[3].from.pin;
  assert.throws(() => applyPlan(base, 'target0', plan, registry, model), /level shifter or resistor divider/);
});

test('unsupported paths can return a suggested part without adding wires', () => {
  const base = workbench('ultrasonic');
  const result = applyPlan(base, 'target0', {
    summary: 'Add a suitable level shifter to the catalog.',
    parts: [], directions: [], wires: []
  }, registry, model);
  assert.equal(result.project, base);
  assert.deepEqual(result.addedWires, []);
});

test('HC-SR04 routes safely via bidirectional level shifter, STEMMA QT/VBAT alternate power pins are allowed, and ground ties active-low drive-input', t => {
  const previous = registry.all();
  t.after(() => registry.replace(previous));
  const shifter = {
    id: 'test-shifter', name: '4-ch Level Shifter', renderer: 'generic',
    pins: [
      { id: 'hv', name: 'HV', kind: 'power-input' },
      { id: 'lv', name: 'LV', kind: 'power-input' },
      { id: 'gnd', name: 'GND', kind: 'ground-input' },
      { id: 'b1', name: 'B1', kind: 'bidirectional' },
      { id: 'a1', name: 'A1', kind: 'bidirectional' }
    ]
  };
  const qtSensor = {
    id: 'test-qt-sensor', name: 'QT Sensor', renderer: 'generic',
    pins: [
      { id: 'vin', name: 'VIN', kind: 'power-input' },
      { id: 'qt_l_vin', name: 'STEMMA QT Left VIN', kind: 'power-input' },
      { id: 'vbat', name: 'VBAT', kind: 'power-input' },
      { id: 'gnd', name: 'GND', kind: 'ground-input' },
      { id: 'oe', name: 'OE', kind: 'drive-input' },
      { id: 'sda', name: 'SDA', kind: 'bidirectional' }
    ]
  };
  registry.replace([...previous, shifter, qtSensor]);

  // 1. HC-SR04 safely wired through a dual-rail level shifter passes with zero warnings.
  const baseUltra = workbench('ultrasonic', 'battery');
  const batPins = registry.get('battery').pins;
  const batPos = batPins.find(p => p.kind === 'power').id;
  const batNeg = batPins.find(p => p.kind === 'ground').id;
  const safeUltra = applyPlan(baseUltra, 'target0', {
    summary: 'Level-shift HC-SR04 ECHO from 5 V to 3.3 V.',
    parts: [{ id: 'support1', type: 'test-shifter' }],
    directions: [
      { node: 'controller', pin: 'D2', kind: 'input' },
      { node: 'support1', pin: 'b1', kind: 'input' },
      { node: 'support1', pin: 'a1', kind: 'output' }
    ],
    wires: [
      wire('controller', 'D1', 'target0', 'trig'),
      wire('target0', 'echo', 'support1', 'b1'),
      wire('support1', 'a1', 'controller', 'D2'),
      wire('target1', batPos, 'target0', 'vcc'),
      wire('target1', batPos, 'support1', 'hv'),
      wire('controller', '3V3-R', 'support1', 'lv'),
      wire('target1', batNeg, 'target0', 'gnd'),
      wire('target1', batNeg, 'support1', 'gnd'),
      wire('controller', 'GND-R', 'target1', batNeg)
    ]
  }, registry, model);
  assert.equal(model.valid(safeUltra.project), true);

  // Missing second distinct rail (LV) on dual-rail shifter must still be rejected.
  assert.throws(() => applyPlan(baseUltra, 'target0', {
    summary: 'Missing LV rail.',
    parts: [{ id: 'support1', type: 'test-shifter' }],
    directions: [
      { node: 'controller', pin: 'D2', kind: 'input' },
      { node: 'support1', pin: 'b1', kind: 'input' },
      { node: 'support1', pin: 'a1', kind: 'output' }
    ],
    wires: [
      wire('controller', 'D1', 'target0', 'trig'),
      wire('target0', 'echo', 'support1', 'b1'),
      wire('support1', 'a1', 'controller', 'D2'),
      wire('target1', batPos, 'target0', 'vcc'),
      wire('target1', batPos, 'support1', 'hv'),
      wire('target1', batNeg, 'target0', 'gnd'),
      wire('target1', batNeg, 'support1', 'gnd'),
      wire('controller', 'GND-R', 'target1', batNeg)
    ]
  }, registry, model), /Required terminal .*lv \(power-input\) is unwired/);

  // 2. Alternate STEMMA QT / VBAT power pins do not block wiring, and GND ties active-low drive-input OE.
  const baseQt = workbench('test-qt-sensor');
  const qtWired = applyPlan(baseQt, 'target0', {
    summary: 'Power sensor via VIN and tie active-low OE to GND.',
    parts: [],
    directions: [{ node: 'target0', pin: 'sda', kind: 'input' }],
    wires: [
      wire('controller', '3V3-R', 'target0', 'vin'),
      wire('controller', 'GND-R', 'target0', 'gnd'),
      wire('controller', 'GND-R2', 'target0', 'oe'),
      wire('controller', 'D1', 'target0', 'sda')
    ]
  }, registry, model);
  assert.equal(model.valid(qtWired.project), true);
});

test('resistive sensor voltage divider (eTape + 560 ohm resistor to 3V3, A0, and GND) validates cleanly', t => {
  const previous = registry.all();
  t.after(() => registry.replace(previous));
  const initialCatalog = require('../scripts/initial-component-catalog.cjs');
  const resistorDef = initialCatalog.find(c => c.id === 'resistor');
  const eTape = {
    id: 'test-etape', name: '12" eTape Liquid Level Sensor + extras', renderer: 'generic',
    pins: [
      { id: 'pin1', name: 'Pin 1 — Rref', kind: 'passive-signal' },
      { id: 'pin2', name: 'Pin 2 — Rsense', kind: 'passive-signal' },
      { id: 'pin3', name: 'Pin 3 — Rsense', kind: 'passive-signal' },
      { id: 'pin4', name: 'Pin 4 — Rref', kind: 'passive-signal' }
    ]
  };
  registry.replace([...previous.filter(d => d.id !== 'resistor'), resistorDef, eTape]);

  const base = workbench('test-etape');
  const wired = applyPlan(base, 'target0', {
    summary: 'Build a 3.3 V voltage divider with a 560 ohm resistor and read the junction on A0.',
    parts: [{ id: 'support1', type: 'resistor', ohms: 560 }],
    directions: [],
    wires: [
      wire('controller', '3V3-R', 'support1', 'a'),
      wire('support1', 'b', 'controller', 'A0'),
      wire('support1', 'b', 'target0', 'pin3'),
      wire('controller', 'GND-R', 'target0', 'pin2')
    ]
  }, registry, model);
  assert.equal(model.valid(wired.project), true);
  assert.equal(wired.additions[0].ohms, 560);
});

test('bundled game circuits are valid Canvas projects', () => {
  assert.equal(templates.length, 3);
  for (const template of templates) assert.equal(model.valid(template.project), true, template.id);
});

test('circuit images use every wired branch and omit unwired parts', async () => {
  const { pinoutImageScene } = await import('../scripts/pinout-use-image.mjs');
  const base = workbench('led', 'led', 'servo');
  assert.equal(pinoutImageScene(base, registry, model), null);

  const first = applyPlan(base, 'target0', ledPlan(), registry, model);
  const second = applyPlan(first.project, 'target1', ledPlan('target1', 'D2'), registry, model);
  const scene = pinoutImageScene(second.project, registry, model);
  assert.deepEqual(scene.parts.map(part => part.type), ['esp8266', 'led', 'led', 'resistor', 'resistor']);
  assert.equal(scene.connections.length, 6);
  assert.deepEqual(scene.connections.filter(([source]) => source[2] === 'output').map(([source]) => source[1]), ['D1', 'D2']);

  const rearranged = structuredClone(second.project);
  rearranged.nodes[0].x += 50;
  rearranged.wires.reverse();
  assert.deepEqual(pinoutImageScene(rearranged, registry, model), scene);
});

test('Nano Banana requests JPEG and caches the returned circuit image', async t => {
  const { createPinoutUseImages } = await import('../scripts/pinout-use-image.mjs');
  const cache = await mkdtemp(path.join(tmpdir(), 'mcc-pinout-image-'));
  t.after(() => rm(cache, { recursive: true, force: true }));
  const images = createPinoutUseImages(process.cwd(), cache, { provider: 'nano-banana', geminiApiKey: 'fixture-key' });
  const scene = { title: 'Rover', parts: [{ name: 'Motor' }], connections: [] };
  const jpeg = Buffer.from('ffd8ffe000ffd9', 'hex');
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(request.headers['x-goog-api-key'], 'fixture-key');
    const body = JSON.parse(request.body);
    assert.equal(body.model, 'gemini-nano-banana-2.1');
    assert.equal(body.response_format.mime_type, 'image/jpeg');
    assert.match(body.input, /Rover/);
    return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'image', data: jpeg.toString('base64') }] }] });
  });
  const url = await images.request(scene);
  const [, id] = /\/([a-f0-9]{64})\.jpg$/.exec(url);
  assert.deepEqual(await images.get(id, 'jpg'), jpeg);
  assert.equal(await images.request(scene), url);
  assert.equal(fetchMock.mock.callCount(), 1);

  fetchMock.mock.mockImplementation(async () =>
    Response.json({ error: { message: 'Rate limit exceeded (limit: 0 input tokens per minute on Free Tier).' } }, { status: 429 }));
  await assert.rejects(images.request({ ...scene, title: 'Different rover' }), { code: 'NANO_BANANA_QUOTA' });
});

test('two-resistor voltage divider validates cleanly while breadboard power-ground shorts remain blocked', () => {
  const base = {
    name: 'Divider',
    boards: [],
    nodes: [makeNode('controller', 'esp8266', registry), makeNode('power', 'battery', registry), makeNode('sonar', 'ultrasonic', registry)],
    wires: []
  };
  const batPins = registry.get('battery').pins;
  const batPos = batPins.find(p => p.kind === 'power').id;
  const batNeg = batPins.find(p => p.kind === 'ground').id;
  const plan = {
    summary: 'Divide 5 V echo signal with a 1 kΩ / 2 kΩ resistor divider.',
    parts: [
      { id: 'support1', type: 'resistor', ohms: 1000 },
      { id: 'support2', type: 'resistor', ohms: 2000 }
    ],
    directions: [
      { node: 'controller', pin: 'D1', kind: 'output' },
      { node: 'controller', pin: 'D2', kind: 'input' }
    ],
    wires: [
      { from: { node: 'power', pin: batPos }, to: { node: 'sonar', pin: 'vcc' } },
      { from: { node: 'power', pin: batNeg }, to: { node: 'controller', pin: 'GND-L2' } },
      { from: { node: 'controller', pin: 'D1' }, to: { node: 'sonar', pin: 'trig' } },
      { from: { node: 'sonar', pin: 'echo' }, to: { node: 'support1', pin: 'a' } },
      { from: { node: 'support1', pin: 'b' }, to: { node: 'support2', pin: 'a' } },
      { from: { node: 'support2', pin: 'b' }, to: { node: 'controller', pin: 'GND-L2' } },
      { from: { node: 'support1', pin: 'b' }, to: { node: 'controller', pin: 'D2' } },
      { from: { node: 'controller', pin: 'GND-L2' }, to: { node: 'sonar', pin: 'gnd' } }
    ]
  };
  const applied = applyPlan(base, 'sonar', plan, registry, model);
  assert.equal(applied.additions.length, 2);
  assert.equal(model.valid(applied.project), true);

  // Confirm two active GPIO outputs driving the same resistor net is still rejected as a short.
  const shortProj = {
    name: 'Short',
    boards: [],
    nodes: [makeNode('controller', 'esp8266', registry), makeNode('r1', 'resistor', registry)],
    wires: []
  };
  const d1 = model.pins(shortProj, shortProj.nodes[0]).findIndex(p => p.id === 'D1');
  const d2 = model.pins(shortProj, shortProj.nodes[0]).findIndex(p => p.id === 'D2');
  const w1 = model.connection(shortProj, { id: 'controller', pin: d1 }, { id: 'r1', pin: 0 });
  assert.ok(w1);
  shortProj.wires.push(w1);
  const w2 = model.connection(shortProj, { id: 'controller', pin: d2 }, { id: 'r1', pin: 1 });
  assert.equal(w2, null);
});

test('universal pinout LLM adapter supports OpenAI, Anthropic, Gemini, OpenRouter, and custom endpoints', async () => {
  const { normalizeLlmConfig, runPinoutLlm } = await import('../scripts/pinout-llm.mjs');

  assert.equal(normalizeLlmConfig({ apiKey: 'sk-ant-api03-1234567890abcdef' }).provider, 'anthropic');
  assert.equal(normalizeLlmConfig({ apiKey: 'sk-or-v1-1234567890abcdef123456' }).provider, 'openrouter');
  assert.equal(normalizeLlmConfig({ apiKey: 'AIzaSyD-1234567890abcdefghijklmno' }).provider, 'gemini');
  assert.equal(normalizeLlmConfig({ apiKey: 'gsk_1234567890abcdefghijklmnop' }).provider, 'groq');
  assert.equal(normalizeLlmConfig({ apiKey: 'xai-1234567890abcdefghijklmnop' }).provider, 'xai');
  assert.equal(normalizeLlmConfig({ apiKey: 'sk-proj-1234567890abcdefghijklmnop' }).provider, 'openai');
  assert.throws(() => normalizeLlmConfig({ provider: 'custom', apiKey: 'my-secret-key-1234', baseUrl: 'javascript:alert(1)' }));

  // Gemini wire protocol
  const geminiText = await runPinoutLlm('plan', { apiKey: 'AIzaSyD-1234567890abcdefghijklmno' }, {
    fetchImpl: async (url, init) => {
      assert.match(url, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.5-flash:generateContent/);
      assert.equal(init.method, 'POST');
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"summary":"ok","parts":[],"directions":[],"wires":[]}' }] } }] });
    }
  });
  assert.equal(JSON.parse(geminiText).summary, 'ok');

  // Anthropic wire protocol
  const claudeText = await runPinoutLlm('plan', { apiKey: 'sk-ant-api03-1234567890abcdef' }, {
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.anthropic.com/v1/messages');
      assert.equal(init.headers['x-api-key'], 'sk-ant-api03-1234567890abcdef');
      return Response.json({ content: [{ type: 'text', text: '{"summary":"claude","parts":[],"directions":[],"wires":[]}' }] });
    }
  });
  assert.equal(JSON.parse(claudeText).summary, 'claude');

  // Custom OpenAI-compatible with 400 retry without response_format
  let calls = 0;
  const customText = await runPinoutLlm('plan', {
    provider: 'custom',
    baseUrl: 'https://llm.example.com/v1',
    apiKey: 'secret-token-123456',
    model: 'my-model'
  }, {
    fetchImpl: async (url, init) => {
      calls++;
      assert.equal(url, 'https://llm.example.com/v1/chat/completions');
      const body = JSON.parse(init.body);
      if (calls === 1) {
        assert.deepEqual(body.response_format, { type: 'json_object' });
        return Response.json({ error: { message: 'response_format unsupported' } }, { status: 400 });
      }
      assert.equal(body.response_format, undefined);
      return Response.json({ choices: [{ message: { content: '{"summary":"custom","parts":[],"directions":[],"wires":[]}' } }] });
    }
  });
  assert.equal(calls, 2);
  assert.equal(JSON.parse(customText).summary, 'custom');
});
