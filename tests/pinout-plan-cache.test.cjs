const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');

const pins = [{ id: 'D1', kind: 'output' }, { id: 'D2', kind: 'output' }, { id: 'GND', kind: 'ground' }];
const context = (target, wires = []) => ({
  controller: 'controller', target,
  components: [{ id: 'controller', type: 'esp8266', pins }, { id: target, type: 'led', pins: [] }],
  wires
});
const edge = (pin, target, pad) => ({ from: { node: 'controller', pin }, to: { node: target, pin: pad } });
const plan = (target, gpio) => ({ summary: 'LED', parts: [], directions: [], wires: [edge(gpio, target, 'ANODE'), edge('GND', target, 'CATHODE')] });

test('saved plans survive restarting the cache and only reuse free GPIO', async t => {
  const { createPinoutPlanCache, planCacheKeys } = await import('../scripts/pinout-plan-cache.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'mcc-plan-cache-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'catalog.sqlite');
  const first = createPinoutPlanCache(db);
  first.save(planCacheKeys(context('block1')), plan('block1', 'D1'));
  first.save(planCacheKeys(context('block2', [['controller', 'D1', 'block1', 'ANODE']])), plan('block2', 'D2'));
  const restarted = createPinoutPlanCache(db);
  assert.deepEqual(restarted.candidates(planCacheKeys(context('block1')))[0], plan('block1', 'D1'));
  const used = [['controller', 'D1', 'another', 'ANODE'], ['controller', 'GND', 'another', 'CATHODE']];
  assert.deepEqual(restarted.candidates(planCacheKeys(context('new-target', used))), [plan('new-target', 'D2')]);
  used.push(['controller', 'D2', 'another', 'signal']);
  assert.deepEqual(restarted.candidates(planCacheKeys(context('new-target', used))), []);
});

test('Codex remarks log persists every remark to SQLite and JSONL across restarts', async t => {
  const { readFileSync } = require('node:fs');
  const { createCodexRemarkLog } = await import('../scripts/pinout-plan-cache.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'mcc-remarks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'catalog.sqlite');
  const jsonl = join(dir, 'codex-remarks.jsonl');
  const log = createCodexRemarkLog(db, jsonl);
  log.record({
    targetId: 'block1', targetType: 'led', targetName: '5mm Red LED',
    outcome: 'staged', summary: 'Place a 220 ohm resistor in series.',
    addedParts: ['resistor'], wireCount: 3, circuitTypes: ['esp8266', 'led']
  });
  log.record({
    targetId: 'block2', targetType: 'ultrasonic', targetName: 'HC-SR04',
    outcome: 'error', summary: '5 V ECHO requires level shifting.',
    validationErrors: ['5 V ECHO on 3.3 V pin'], circuitTypes: ['esp8266', 'led', 'ultrasonic']
  });

  const reopened = createCodexRemarkLog(db, jsonl);
  const all = reopened.list();
  assert.equal(all.length, 2);
  assert.equal(all[0].targetType, 'ultrasonic');
  assert.equal(all[0].outcome, 'error');
  assert.deepEqual(all[0].validationErrors, ['5 V ECHO on 3.3 V pin']);
  assert.equal(all[1].outcome, 'staged');
  assert.equal(reopened.list({ outcome: 'staged' }).length, 1);

  const lines = readFileSync(jsonl, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].summary, 'Place a 220 ohm resistor in series.');
});
