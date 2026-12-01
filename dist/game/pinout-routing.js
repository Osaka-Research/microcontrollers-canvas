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

  let poolSize = 0;
  let poolBlocked = null;
  let poolUsed = null;
  let poolParent = null;
  let poolG = null;
  let poolSeen = null;
  let poolClosed = null;
  let poolDir = null;
  let poolStamp = 0;

  function ensurePool(count) {
    if (count <= poolSize) return;
    const size = Math.max(count, poolSize * 2, 4096);
    poolSize = size;
    poolBlocked = new Uint8Array(size);
    poolUsed = new Uint8Array(size);
    poolParent = new Int32Array(size);
    poolG = new Int32Array(size);
    poolSeen = new Uint32Array(size);
    poolClosed = new Uint32Array(size);
    poolDir = new Uint8Array(size);
    poolStamp = 0;
  }

  function createFreeRouter(width, height, obstacles) {
    const step = Math.max(pitch, Math.ceil(Math.sqrt(width * height / 32000)));
    const origin = step / 2;
    const cols = Math.max(1, Math.floor((width - origin) / step) + 1);
    const rows = Math.max(1, Math.floor((height - origin) / step) + 1);
    const count = cols * rows;
    ensurePool(count);
    const blocked = poolBlocked;
    const used = poolUsed;
    const parent = poolParent;
    const gScore = poolG;
    const seen = poolSeen;
    const closed = poolClosed;
    const enteredDir = poolDir;
    blocked.fill(0, 0, count);
    used.fill(0, 0, count);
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

    // 0-2 bucketed A* on a 4-connected Manhattan grid: O(visited) with zero heap overhead.
    function find(from, to, avoidUsed) {
      if (from === to) {
        parent[from] = from;
        return true;
      }
      if (++poolStamp >= 0x7fffffff) {
        seen.fill(0, 0, count);
        closed.fill(0, 0, count);
        poolStamp = 1;
      }
      const stamp = poolStamp;
      const toCol = to % cols;
      const toRow = Math.floor(to / cols);
      const fromCol = from % cols;
      const fromRow = Math.floor(from / cols);
      const f0 = Math.abs(fromCol - toCol) + Math.abs(fromRow - toRow);
      const horizontal = fromCol <= toCol ? 0 : 1;
      const vertical = fromRow <= toRow ? 2 : 3;
      // Push order for LIFO buckets: preferred directions pushed last so they pop first.
      const baseOrder = [vertical ^ 1, horizontal ^ 1, vertical, horizontal];
      const buckets = [[from]];
      let minBucket = 0;
      seen[from] = stamp;
      gScore[from] = 0;
      parent[from] = from;
      enteredDir[from] = 4;

      while (minBucket < buckets.length) {
        const bucket = buckets[minBucket];
        if (!bucket || !bucket.length) {
          minBucket++;
          continue;
        }
        const cell = bucket.pop();
        if (closed[cell] === stamp) continue;
        closed[cell] = stamp;
        if (cell === to) return true;

        const col = cell % cols;
        const row = (cell - col) / cols;
        const nextG = gScore[cell] + 1;
        const prev = enteredDir[cell];
        const cellUsed = avoidUsed ? used[cell] : 0;

        for (let i = 0; i < 4; i++) {
          const direction = baseOrder[i];
          if (direction === prev) continue;
          if ((direction === 0 && col === cols - 1) || (direction === 1 && col === 0)) continue;
          if (cellUsed & (1 << direction)) continue;
          const next = cell + deltas[direction];
          if (next < 0 || next >= count || blocked[next] || closed[next] === stamp) continue;
          if (seen[next] === stamp && nextG >= gScore[next]) continue;
          seen[next] = stamp;
          gScore[next] = nextG;
          parent[next] = cell;
          enteredDir[next] = direction;
          const nextCol = col + (direction === 0 ? 1 : direction === 1 ? -1 : 0);
          const nextRow = row + (direction === 2 ? 1 : direction === 3 ? -1 : 0);
          const h = Math.abs(nextCol - toCol) + Math.abs(nextRow - toRow);
          const b = (nextG + h - f0) >> 1;
          if (!buckets[b]) buckets[b] = [next];
          else buckets[b].push(next);
          if (b < minBucket) minBucket = b;
        }
        // Push straight continuation last so LIFO pops it first, keeping traces clean with fewer bends.
        if (prev < 4) {
          const direction = prev;
          if (!((direction === 0 && col === cols - 1) || (direction === 1 && col === 0)) && !(cellUsed & (1 << direction))) {
            const next = cell + deltas[direction];
            if (next >= 0 && next < count && !blocked[next] && closed[next] !== stamp) {
              if (seen[next] !== stamp || nextG < gScore[next]) {
                seen[next] = stamp;
                gScore[next] = nextG;
                parent[next] = cell;
                enteredDir[next] = direction;
                const nextCol = col + (direction === 0 ? 1 : direction === 1 ? -1 : 0);
                const nextRow = row + (direction === 2 ? 1 : direction === 3 ? -1 : 0);
                const h = Math.abs(nextCol - toCol) + Math.abs(nextRow - toRow);
                const b = (nextG + h - f0) >> 1;
                if (!buckets[b]) buckets[b] = [next];
                else buckets[b].push(next);
                if (b < minBucket) minBucket = b;
              }
            }
          }
        }
      }
      return false;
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

  // Industry schematic topology (IEEE 315 / IEC 60617):
  // - Non-connected 90° crossings get a bridge hop (semicircular jump) on the horizontal wire.
  // - Same-net branches & T-junctions get a solid schematic junction dot.
  function computeSchematicTopology(entries, { hopRadius = 5.5, cornerMargin = 7 } = {}) {
    const hopsByWire = entries.map(() => new Map());
    const junctionMap = new Map();
    const addJunction = (x, y, color, netId) => {
      const key = `${Math.round(x / 3)}:${Math.round(y / 3)}:${netId}`;
      if (!junctionMap.has(key)) junctionMap.set(key, { x, y, color, netId });
    };
    const isH = (a, b) => Math.abs(a[1] - b[1]) < 0.75 && Math.abs(a[0] - b[0]) > 2;
    const isV = (a, b) => Math.abs(a[0] - b[0]) < 0.75 && Math.abs(a[1] - b[1]) > 2;

    const addHop = (wireIdx, segIdx, x, y) => {
      let list = hopsByWire[wireIdx].get(segIdx);
      if (!list) {
        list = [];
        hopsByWire[wireIdx].set(segIdx, list);
      }
      if (!list.some(item => Math.abs(item.x - x) < 2)) {
        list.push({ x, y, r: hopRadius });
      }
    };

    // Detect shared-pin branch elbows (fan-out from the same terminal on the same net).
    const stubCounts = new Map();
    for (let i = 0; i < entries.length; i++) {
      const { points, netId, color } = entries[i];
      if (!points || points.length < 3) continue;
      for (const stub of [points[1], points[points.length - 2]]) {
        const key = `${Math.round(stub[0] / 2)}:${Math.round(stub[1] / 2)}:${netId}`;
        const prev = stubCounts.get(key);
        if (prev) {
          prev.count++;
          addJunction(stub[0], stub[1], color, netId);
        } else {
          stubCounts.set(key, { count: 1 });
        }
      }
    }

    for (let i = 0; i < entries.length; i++) {
      const entryA = entries[i];
      const ptsA = entryA.points || [];
      for (let j = i + 1; j < entries.length; j++) {
        const entryB = entries[j];
        const ptsB = entryB.points || [];
        const sameNet = entryA.netId !== undefined && entryA.netId === entryB.netId;

        for (let sa = 0; sa < ptsA.length - 1; sa++) {
          const a0 = ptsA[sa], a1 = ptsA[sa + 1];
          const aH = isH(a0, a1), aV = isV(a0, a1);
          if (!aH && !aV) continue;

          for (let sb = 0; sb < ptsB.length - 1; sb++) {
            const b0 = ptsB[sb], b1 = ptsB[sb + 1];
            const bH = isH(b0, b1), bV = isV(b0, b1);
            if ((aH && bH) || (aV && bV) || (!bH && !bV)) continue;

            const hIdx = aH ? i : j;
            const hSeg = aH ? sa : sb;
            const h0 = aH ? a0 : b0;
            const h1 = aH ? a1 : b1;
            const v0 = aH ? b0 : a0;
            const v1 = aH ? b1 : a1;

            const hy = (h0[1] + h1[1]) / 2;
            const hxMin = Math.min(h0[0], h1[0]);
            const hxMax = Math.max(h0[0], h1[0]);
            const vx = (v0[0] + v1[0]) / 2;
            const vyMin = Math.min(v0[1], v1[1]);
            const vyMax = Math.max(v0[1], v1[1]);

            const strictInterior =
              vx > hxMin + cornerMargin && vx < hxMax - cornerMargin &&
              hy > vyMin + cornerMargin && hy < vyMax - cornerMargin;

            if (strictInterior) {
              if (sameNet) {
                addJunction(vx, hy, entryA.color, entryA.netId);
              } else {
                addHop(hIdx, hSeg, vx, hy);
              }
            } else if (sameNet) {
              // Check T-junction: one segment endpoint touches the interior of the perpendicular segment.
              const onH = vx >= hxMin - 1.5 && vx <= hxMax + 1.5;
              const onV = hy >= vyMin - 1.5 && hy <= vyMax + 1.5;
              const vEndOnH = onH && (Math.abs(v0[1] - hy) < 1.5 || Math.abs(v1[1] - hy) < 1.5) && vx > hxMin + 2 && vx < hxMax - 2;
              const hEndOnV = onV && (Math.abs(h0[0] - vx) < 1.5 || Math.abs(h1[0] - vx) < 1.5) && hy > vyMin + 2 && hy < vyMax - 2;
              if (vEndOnH || hEndOnV) addJunction(vx, hy, entryA.color, entryA.netId);
            }
          }
        }
      }
    }

    // Order hops along each horizontal segment in traversal direction and clamp tight neighbors.
    for (let i = 0; i < entries.length; i++) {
      const pts = entries[i].points || [];
      for (const [segIdx, list] of hopsByWire[i].entries()) {
        const a0 = pts[segIdx], a1 = pts[segIdx + 1];
        const leftToRight = a1[0] >= a0[0];
        list.sort((u, v) => leftToRight ? u.x - v.x : v.x - u.x);
        for (let k = 0; k < list.length; k++) {
          let maxR = hopRadius;
          const prevDist = k === 0
            ? Math.abs(list[k].x - a0[0]) - 2
            : Math.abs(list[k].x - list[k - 1].x) * 0.46;
          const nextDist = k === list.length - 1
            ? Math.abs(a1[0] - list[k].x) - 2
            : Math.abs(list[k + 1].x - list[k].x) * 0.46;
          maxR = Math.max(2.5, Math.min(maxR, prevDist, nextDist));
          list[k].r = maxR;
        }
      }
    }

    return { hopsByWire, junctions: [...junctionMap.values()] };
  }

  const api = { pitch, clearance, planCrossings, crossingHeight, allocateTracks, createFreeRouter, computeSchematicTopology };
  root.BlockcraftRouting = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
