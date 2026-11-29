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
