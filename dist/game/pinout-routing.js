/* Reserve space for parallel wire runs through the workbench gutters. */
(function (root) {
  'use strict';

  const pitch = 10;
  const clearance = 12;

  function planCrossings(routes) {
    const groups = new Map();
    for (const route of routes) {
      const { from, to } = route;
      if (from.lane === to.lane) continue;
      // Adjacent gutters can connect through the gap above a block in their shared bank.
      const bank = Math.min(from.lane, to.lane);
      const crossing = Math.abs(from.lane - to.lane) === 1
        ? [from, to].find(endpoint => endpoint.bank === bank)?.card
        : null;
      const card = crossing || null;
      const index = groups.get(card) || 0;
      route.crossing = { card, index, bank };
      groups.set(card, index + 1);
    }
    return groups;
  }

  function crossingHeight({ card, index, bank }, cardTop) {
    if (!card) return clearance + index * pitch;
    // Interleave the two banks so crossings cannot overlap in the middle gutter.
    const row = Math.floor((cardTop - clearance) / pitch);
    return (row - ((row - bank) & 1) - index * 2) * pitch;
  }

  function allocateTracks(runs) {
    const ends = [];
    const ordered = runs.slice().sort((a, b) => a.start - b.start || b.end - a.end);
    for (const run of ordered) {
      const free = ends.findIndex(end => end + pitch <= run.start);
      run.track = free < 0 ? ends.length : free;
      ends[run.track] = run.end;
    }
    return ends.length;
  }

  function createFreeRouter(width, height, obstacles) {
    const step = Math.max(pitch, Math.ceil(Math.sqrt(width * height / 32000)));
    const origin = step / 2;
    const cols = Math.max(1, Math.floor((width - origin) / step) + 1);
    const rows = Math.max(1, Math.floor((height - origin) / step) + 1);
    const count = cols * rows;
    const blocked = new Uint8Array(count);
    const used = new Uint8Array(count);
    const parent = new Int32Array(count);
    const queue = new Int32Array(count);
    const deltas = [1, -1, cols, -cols];
    const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
    const point = cell => [origin + (cell % cols) * step, origin + Math.floor(cell / cols) * step];
    for (const { left, right, top, bottom } of obstacles) {
      const x1 = Math.max(0, Math.ceil((left - 3 - origin) / step));
      const x2 = Math.min(cols - 1, Math.floor((right + 3 - origin) / step));
      const y1 = Math.max(0, Math.ceil((top - 3 - origin) / step));
      const y2 = Math.min(rows - 1, Math.floor((bottom + 3 - origin) / step));
      for (let row = y1; row <= y2; row++) {
        if (x1 <= x2) blocked.fill(1, row * cols + x1, row * cols + x2 + 1);
      }
    }

    function anchor({ x, y, side }) {
      const round = side ? Math.ceil : Math.floor;
      const col = clamp(round((x - origin) / step), 0, cols - 1);
      const row = clamp(Math.round((y - origin) / step), 0, rows - 1);
      return row * cols + col;
    }

    function find(from, to, avoidUsed) {
      parent.fill(-1);
      parent[from] = from;
      queue[0] = from;
      let size = 1;
      const horizontal = from % cols <= to % cols ? 0 : 1;
      const vertical = from <= to ? 2 : 3;
      const directions = [horizontal, vertical, horizontal ^ 1, vertical ^ 1];
      for (let head = 0; head < size && parent[to] < 0; head++) {
        const cell = queue[head];
        const col = cell % cols;
        for (const direction of directions) {
          if ((direction === 0 && col === cols - 1) || (direction === 1 && col === 0)) continue;
          if (avoidUsed && (used[cell] & (1 << direction))) continue;
          const next = cell + deltas[direction];
          if (next < 0 || next >= count || blocked[next] || parent[next] >= 0) continue;
          parent[next] = cell;
          queue[size++] = next;
        }
      }
      return parent[to] >= 0;
    }

    return (start, finish) => {
      const from = anchor(start), to = anchor(finish);
      if (blocked[from] || blocked[to] || (!find(from, to, true) && !find(from, to, false))) return null;
      const cells = [to];
      while (cells.at(-1) !== from) cells.push(parent[cells.at(-1)]);
      cells.reverse();
      const points = [point(from)];
      let direction;
      for (let i = 1; i < cells.length; i++) {
        const a = cells[i - 1], b = cells[i], delta = b - a;
        const nextDirection = cols > 1 && delta === 1 ? 0 : cols > 1 && delta === -1 ? 1 : delta > 0 ? 2 : 3;
        used[a] |= 1 << nextDirection;
        used[b] |= 1 << (nextDirection ^ 1);
        if (direction !== undefined && direction !== nextDirection) points.push(point(a));
        direction = nextDirection;
      }
      if (from !== to) points.push(point(to));
      return points;
    };
  }

  const api = { pitch, clearance, planCrossings, crossingHeight, allocateTracks, createFreeRouter };
  root.BlockcraftRouting = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
