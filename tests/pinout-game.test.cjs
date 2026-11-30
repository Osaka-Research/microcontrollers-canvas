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
