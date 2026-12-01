const test = require('node:test');
const assert = require('node:assert/strict');
const { pitch, allocateTracks, planCrossings, crossingHeight } = require('../dist/game/pinout-routing.js');

test('long parallel runs get separate tracks, with reuse across distant runs', () => {
  const parallel = Array.from({ length: 10 }, (_, index) => ({ start: 15 + index, end: 120 + index }));
  const distant = { start: 300, end: 340 };
  assert.equal(allocateTracks([...parallel, distant]), 10);
  assert.equal(new Set(parallel.map(run => run.track)).size, 10);
  assert.equal(distant.track, 0);
  assert(pitch > 5.5);
});

test('crossings use distinct horizontal tracks even for aligned blocks', () => {
  const left = { bank: 0, lane: 0, card: {} };
  const middle = { bank: 0, lane: 1, card: left.card };
  const otherMiddle = { bank: 1, lane: 1, card: {} };
  const right = { bank: 1, lane: 2, card: otherMiddle.card };
  const routes = [
    { from: left, to: middle }, { from: left, to: middle },
    { from: otherMiddle, to: right }, { from: otherMiddle, to: right },
    { from: left, to: right }, { from: left, to: right }
  ];
  const groups = planCrossings(routes);
  assert.equal(groups.get(left.card), 2);
  assert.equal(groups.get(right.card), 2);
  assert.equal(groups.get(null), 2);
  const heights = routes.map(route => crossingHeight(route.crossing, 140)).sort((a, b) => a - b);
  assert(heights.every((height, index) => index === 0 || height - heights[index - 1] >= pitch));
});

test('free routing avoids moved blocks and finds distinct grid edges for parallel routes', () => {
  const { createFreeRouter } = require('../dist/game/pinout-routing.js');
  const block = { left: 100, right: 180, top: 30, bottom: 110 };
  const route = createFreeRouter(330, 200, [block]);
  const start = { x: 55, y: 68, side: 1 }, end = { x: 275, y: 68, side: 0 };
  const first = route(start, end);
  const second = route(start, end);
  assert(first && second);
  assert.notDeepEqual(first, second);
  for (const path of [first, second]) {
    assert.deepEqual(path[0], [55, 65]);
    assert.deepEqual(path.at(-1), [275, 65]);
    for (const [[ax, ay], [bx, by]] of path.slice(1).map((point, i) => [path[i], point])) {
      const left = Math.min(ax, bx), right = Math.max(ax, bx);
      const top = Math.min(ay, by), bottom = Math.max(ay, by);
      assert(right < block.left || left > block.right || bottom < block.top || top > block.bottom);
    }
  }
});

test('schematic topology adds bridge hops on non-connected crossings and junction dots on shared nets', () => {
  const { computeSchematicTopology } = require('../dist/game/pinout-routing.js');
  const entries = [
    // Wire 0: horizontal signal net 1 crossing two vertical wires (net 2 and net 3)
    { points: [[10, 50], [160, 50]], netId: 1, color: '#ffca6c' },
    // Wire 1: vertical wire on different net 2 at x=60
    { points: [[60, 10], [60, 100]], netId: 2, color: '#ff8a7d' },
    // Wire 2: vertical wire on different net 3 at x=110
    { points: [[110, 10], [110, 100]], netId: 3, color: '#82cffa' },
    // Wire 3: vertical wire on SAME net 1 (T-junction at x=140, y=50)
    { points: [[140, 50], [140, 100]], netId: 1, color: '#ffca6c' }
  ];
  const { hopsByWire, junctions } = computeSchematicTopology(entries);
  const wire0Hops = hopsByWire[0].get(0) || [];
  assert.deepEqual(wire0Hops.map(h => h.x), [60, 110]);
  assert.equal(hopsByWire[1].size, 0);
  assert.equal(hopsByWire[2].size, 0);
  assert.equal(junctions.length, 1);
  assert.equal(junctions[0].x, 140);
  assert.equal(junctions[0].y, 50);
});
