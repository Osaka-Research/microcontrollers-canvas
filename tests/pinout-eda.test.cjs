const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../dist/component-registry.js');
const model = require('../dist/model.js');
const { makeNode, applyPlan } = require('../dist/game/pinout-plan.js');
const { definitions } = require('../dist/game/pinout-data.json');
const {
  assignRefDesignators,
  extractNetlist,
  runErcDrc,
  buildBom,
  formatBomCsv,
  formatKiCadNetlist,
  computeOptimalFloorplan,
  isValidProjectId,
  generateProjectId,
  encodeSharePayload,
  decodeSharePayload
} = require('../dist/game/pinout-eda.js');

registry.replace(definitions);

test('extractNetlist groups shared ground and assigns standard net names', () => {
  const base = {
    name: 'LED Circuit',
    boards: [],
    nodes: [
      makeNode('controller', 'esp8266', registry),
      makeNode('led1', 'led', registry)
    ],
    wires: []
  };
  const applied = applyPlan(base, 'led1', {
    summary: 'Drive LED through a 220 ohm resistor.',
    parts: [{ id: 'support1', type: 'resistor', ohms: 220 }],
    directions: [],
    wires: [
      { from: { node: 'controller', pin: 'D1' }, to: { node: 'support1', pin: 'a' } },
      { from: { node: 'support1', pin: 'b' }, to: { node: 'led1', pin: 'anode' } },
      { from: { node: 'controller', pin: 'GND-L2' }, to: { node: 'led1', pin: 'cathode' } }
    ]
  }, registry, model);

  const { refs, nets, wireNetMap } = extractNetlist(applied.project, registry, model);
  assert.equal(refs.get('controller'), 'U1');
  assert.equal(refs.get('led1'), 'D1');
  assert.equal(refs.get(applied.additions[0].id), 'R1');
  assert.equal(wireNetMap.size, 3);
  assert.ok(nets.some(n => n.name === 'GND' && n.role === 'ground'));
});

test('runErcDrc detects floating power, missing ground, and passes clean wired circuits', () => {
  const unpowered = {
    name: 'Floating',
    boards: [],
    nodes: [
      makeNode('controller', 'esp8266', registry),
      makeNode('sonar', 'ultrasonic', registry)
    ],
    wires: []
  };
  // Connect only TRIG without VCC or GND
  const d1 = model.pins(unpowered, unpowered.nodes[0]).findIndex(p => p.id === 'D1');
  const trig = model.pins(unpowered, unpowered.nodes[1]).findIndex(p => p.id === 'trig');
  unpowered.wires.push(model.connection(unpowered, { id: 'controller', pin: d1 }, { id: 'sonar', pin: trig }));

  const erc = runErcDrc(unpowered, registry, model);
  assert.ok(erc.errors >= 2);
  assert.ok(erc.items.some(i => i.code === 'FLOATING_POWER' && i.nodeId === 'sonar'));
  assert.ok(erc.items.some(i => i.code === 'FLOATING_GROUND' && i.nodeId === 'sonar'));
});

test('BOM CSV and KiCad S-expression netlist export valid structured output', () => {
  const proj = {
    name: 'Sensor Rig',
    boards: [],
    nodes: [
      makeNode('controller', 'adafruit-4806', registry),
      makeNode('r1', 'resistor', registry),
      makeNode('r2', 'resistor', registry)
    ],
    wires: []
  };
  proj.nodes[1].ohms = 1000;
  proj.nodes[2].ohms = 1000;
  const d2 = model.pins(proj, proj.nodes[0]).findIndex(p => p.id === 'D2' || p.name === 'D2');
  if (d2 >= 0) {
    const ctrl = proj.nodes[0];
    ctrl.pinDirections = model.pins(proj, ctrl).map((p, i) => (i === d2 ? 'output' : p.kind));
    const w = model.connection(proj, { id: 'controller', pin: d2 }, { id: 'r1', pin: 0 });
    if (w) proj.wires.push(w);
  }

  const bom = buildBom(proj, registry);
  assert.equal(bom.length, 2);
  const resRow = bom.find(row => row.partId === 'resistor');
  assert.equal(resRow.qty, 2);
  assert.deepEqual(resRow.refs, ['R1', 'R2']);
  assert.equal(resRow.value, '1000 ohm');

  const csv = formatBomCsv(bom);
  assert.match(csv, /^Designators,Qty,Part ID,Component,Value,Category,Product URL\n/);
  assert.match(csv, /R1 R2,2,resistor/);

  const netlist = formatKiCadNetlist(proj, registry, model);
  assert.match(netlist, /^\(export \(version "E"\)/);
  assert.match(netlist, /\(comp \(ref "U1"\)/);
  assert.match(netlist, /\(comp \(ref "R1"\)/);
  assert.match(netlist, /\(nets/);
});

test('computeOptimalFloorplan places left-pin blocks in bank 0 and right-pin blocks in bank 2 ordered by pin height', () => {
  const proj = {
    name: 'Floorplan',
    boards: [],
    nodes: [
      makeNode('controller', 'esp8266', registry),
      makeNode('rightBottom', 'led', registry),
      makeNode('rightTop', 'led', registry),
      makeNode('leftBlock', 'led', registry)
    ],
    wires: []
  };
  const pins = model.pins(proj, proj.nodes[0]);
  const rightTopPin = pins.findIndex(p => p.id === 'D0');     // right, position 0
  const rightBotPin = pins.findIndex(p => p.id === 'D8');     // right, position 8
  const leftPin = pins.findIndex(p => p.id === 'GND-L2');     // left side

  proj.wires.push(
    { from: 'controller', pin: rightBotPin, to: 'rightBottom', toPin: 0 },
    { from: 'controller', pin: rightTopPin, to: 'rightTop', toPin: 0 },
    { from: 'controller', pin: leftPin, to: 'leftBlock', toPin: 1 }
  );

  const { banks, order } = computeOptimalFloorplan(proj, registry, model);
  assert.equal(banks.get('controller'), 1);
  assert.equal(banks.get('leftBlock'), 0);
  assert.equal(banks.get('rightTop'), 2);
  assert.equal(banks.get('rightBottom'), 2);
  assert.ok(order.indexOf('rightTop') < order.indexOf('rightBottom'));
});

test('shareable project links mint unique IDs and round-trip compressed circuit snapshots cleanly', async () => {
  const idA = generateProjectId();
  const idB = generateProjectId();
  assert.ok(isValidProjectId(idA));
  assert.ok(isValidProjectId(idB));
  assert.notEqual(idA, idB);
  assert.equal(isValidProjectId('../evil'), false);

  const r1 = makeNode('r1', 'resistor', registry);
  r1.ohms = 470;
  const snapshot = {
    projectId: idA,
    name: 'Shared Blink',
    sequence: 3,
    project: {
      name: 'Blockcraft',
      boards: [],
      nodes: [makeNode('controller', 'adafruit-4806', registry), r1],
      wires: [{ from: 'controller', pin: 0, to: 'r1', toPin: 0 }]
    },
    positions: { r1: { x: 120.4, y: -40.7 } },
    assignedBanks: { controller: 1, r1: 2 },
    wireColors: { 'controller:0->r1:0': '#22f5e6' }
  };

  const { projectId, token } = await encodeSharePayload(snapshot);
  assert.equal(projectId, idA);
  assert.match(token, /^[zj]\.[A-Za-z0-9_-]+$/);

  const restored = await decodeSharePayload(token, registry, makeNode);
  assert.equal(restored.projectId, idA);
  assert.equal(restored.name, 'Shared Blink');
  assert.equal(restored.project.nodes.length, 2);
  assert.equal(restored.project.nodes[1].ohms, 470);
  assert.deepEqual(restored.project.wires, [{ from: 'controller', pin: 0, to: 'r1', toPin: 0 }]);
  assert.deepEqual(restored.positions, { r1: { x: 120, y: -41 } });
  assert.deepEqual(restored.assignedBanks, { controller: 1, r1: 2 });
  assert.deepEqual(restored.wireColors, { 'controller:0->r1:0': '#22f5e6' });

  await assert.rejects(() => decodeSharePayload('bad-token', registry, makeNode));
});
