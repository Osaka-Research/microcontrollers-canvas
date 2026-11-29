/*
 * MCC Blockcraft — world, blocks, circuit simulation and chunk meshing.
 * Pure logic (no DOM / WebGL) so it can be unit-tested in Node.
 *
 * Circuit model: a DIGITAL ON/OFF abstraction (like Minecraft redstone).
 * It does not calculate voltage, current, power or heat.
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- tiles
  const TILES = [
    'grass_top', 'grass_side', 'dirt', 'stone', 'sand', 'log_side', 'log_top', 'leaves',
    'plank', 'pcb', 'glass', 'cobble', 'brick', 'battery_side', 'battery_top', 'wire_off',
    'wire_on', 'switch_side', 'switch_off', 'switch_on', 'button_off', 'button_on', 'led_r_off', 'led_r_on',
    'led_g_off', 'led_g_on', 'led_b_off', 'led_b_on', 'esp_side', 'esp_off', 'esp_on', 'not_side',
    'not_top', 'not_top_on', 'ldr_side', 'ldr_off', 'ldr_on', 'buzzer_side', 'buzzer_off', 'buzzer_on'
  ];
  const T = Object.fromEntries(TILES.map((n, i) => [n, i]));
  const ATLAS_COLS = 8;

  // ---------------------------------------------------------------- blocks
  const B = {
    AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, SAND: 4, LOG: 5, LEAVES: 6, PLANK: 7, PCB: 8, GLASS: 9,
    COBBLE: 10, BRICK: 11,
    BATTERY: 20, WIRE: 21, SWITCH: 22, BUTTON: 23, LED_R: 24, LED_G: 25, LED_B: 26, ESP: 27,
    NOT: 28, LDR: 29, BUZZER: 30
  };
  const DEFS = [];
  function def(id, o) {
    DEFS[id] = Object.assign({ id, opaque: true, solid: true, box: null, kind: null, glow: 0, group: 'build', facing: false }, o);
  }
  const LED_BOX = [0.3, 0, 0.3, 0.7, 0.55, 0.7];
  const LED_REAL = 'Real LEDs always need a series resistor (for example 220–330 Ω from 5 V) to limit current. The longer leg is the anode (+).';

  def(B.AIR, { name: 'Air', opaque: false, solid: false });
  def(B.GRASS, { name: 'Grass', tiles: ['grass_top', 'grass_side', 'dirt'] });
  def(B.DIRT, { name: 'Dirt', tiles: 'dirt' });
  def(B.STONE, { name: 'Stone', tiles: 'stone' });
  def(B.SAND, { name: 'Sand', tiles: 'sand' });
  def(B.LOG, { name: 'Wood log', tiles: ['log_top', 'log_side', 'log_top'] });
  def(B.LEAVES, { name: 'Leaves', tiles: 'leaves', opaque: false });
  def(B.PLANK, { name: 'Planks', tiles: 'plank' });
  def(B.PCB, { name: 'Circuit board block', tiles: 'pcb', desc: 'A decorative green circuit-board block. Great as a floor for your builds.' });
  def(B.GLASS, { name: 'Glass', tiles: 'glass', opaque: false, cullSame: true });
  def(B.COBBLE, { name: 'Cobblestone', tiles: 'cobble' });
  def(B.BRICK, { name: 'Bricks', tiles: 'brick' });

  def(B.BATTERY, {
    name: 'Battery pack (3 × AA, 4.5 V)', kind: 'source', group: 'elec',
    tiles: ['battery_top', 'battery_side', 'battery_side'],
    desc: 'Always sends an ON signal to touching wires and parts.',
    real: 'Three 1.5 V AA cells in series give about 4.5 V. A real circuit needs a complete loop back to the battery’s negative (−) terminal; this game only shows ON/OFF signals.'
  });
  def(B.WIRE, {
    name: 'Jumper wire', kind: 'wire', group: 'elec', opaque: false, solid: false, box: [0, 0, 0, 1, 1 / 16, 1],
    tiles: 'wire_off', tilesOn: 'wire_on', glow: 0.55,
    desc: 'Carries an ON signal to wires and parts it touches. Wires also connect one step up or down, like stairs.',
    real: 'A jumper wire only connects two points. It never creates power — it passes it along.'
  });
  def(B.SWITCH, {
    name: 'Slide switch (SPDT)', kind: 'source', group: 'elec', interactive: true,
    tiles: ['switch_off', 'switch_side', 'switch_side'], tilesOn: ['switch_on', 'switch_side', 'switch_side'], glow: 0.15,
    desc: 'Tap it (or right-click) to flip it. While ON it sends a signal into touching wires.',
    real: 'A real switch does not make power. It opens or closes a path from a power source, like a gate in a wire.'
  });
  def(B.BUTTON, {
    name: 'Tactile push button (6 mm)', kind: 'source', group: 'elec', interactive: true, opaque: false, solid: false,
    box: [0.25, 0, 0.25, 0.75, 0.22, 0.75], tiles: 'button_off', tilesOn: 'button_on', glow: 0.2,
    desc: 'Tap it (or right-click) to send a short ON pulse (1.5 seconds).',
    real: 'A tactile button only connects while it is held down. Microcontrollers usually read it with a pull-up resistor so the pin is never left floating.'
  });
  def(B.LED_R, { name: 'LED (5 mm, red)', kind: 'load', group: 'elec', opaque: false, solid: true, box: LED_BOX, tiles: 'led_r_off', tilesOn: 'led_r_on', glow: 1, light: [1, 0.25, 0.2], desc: 'Lights up when it receives an ON signal.', real: LED_REAL });
  def(B.LED_G, { name: 'LED (5 mm, green)', kind: 'load', group: 'elec', opaque: false, solid: true, box: LED_BOX, tiles: 'led_g_off', tilesOn: 'led_g_on', glow: 1, light: [0.3, 1, 0.35], desc: 'Lights up when it receives an ON signal.', real: LED_REAL });
  def(B.LED_B, { name: 'LED (5 mm, blue)', kind: 'load', group: 'elec', opaque: false, solid: true, box: LED_BOX, tiles: 'led_b_off', tilesOn: 'led_b_on', glow: 1, light: [0.3, 0.5, 1], desc: 'Lights up when it receives an ON signal.', real: LED_REAL });
  def(B.ESP, {
    name: 'ESP8266 NodeMCU (Blink program)', kind: 'source', group: 'elec',
    tiles: ['esp_off', 'esp_side', 'esp_side'], tilesOn: ['esp_on', 'esp_side', 'esp_side'], glow: 0.2,
    desc: 'Runs a fixed Blink program: its output turns ON and OFF every 0.5 seconds. Use it as a clock!',
    real: 'The ESP8266 is a 3.3 V Wi-Fi microcontroller. Its GPIO pins supply only a few milliamps, so drive motors or bright lights through a transistor or driver. This block does not run real firmware.'
  });
  def(B.NOT, {
    name: 'NOT gate (74HC04 inverter)', kind: 'gate', group: 'elec', facing: true,
    tiles: ['not_top', 'not_side', 'not_side'], tilesOn: ['not_top_on', 'not_side', 'not_side'], glow: 0.15,
    desc: 'Output (arrow side) is ON when its input (back side) is OFF. It faces the direction you look when you place it.',
    real: 'A 74HC04 chip holds six inverters and needs its own power on VCC and GND (2–6 V).'
  });
  def(B.LDR, {
    name: 'Light sensor (photoresistor module)', kind: 'source', group: 'elec',
    tiles: ['ldr_off', 'ldr_side', 'ldr_side'], tilesOn: ['ldr_on', 'ldr_side', 'ldr_side'], glow: 0.1,
    desc: 'Sends an ON signal when it is dark (night time). Build a night light!',
    real: 'A photoresistor’s resistance drops in bright light. Sensor modules add a comparator to give a digital output, with a small trimmer to set the threshold.'
  });
  def(B.BUZZER, {
    name: 'Active piezo buzzer', kind: 'load', group: 'elec',
    tiles: ['buzzer_off', 'buzzer_side', 'buzzer_side'], tilesOn: ['buzzer_on', 'buzzer_side', 'buzzer_side'], glow: 0.2,
    desc: 'Beeps while it receives an ON signal.',
    real: 'An active buzzer has a built-in oscillator, so steady DC makes it sound. Many are rated for 3–5 V — check the datasheet and the + leg marking.'
  });

  const BLOCK_LIST = DEFS.map((d, i) => (d ? i : -1)).filter(i => i > 0);
  const DIRS = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]]; // facing 0:+z 1:+x 2:-z 3:-x
  const N6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const META_ON = 4; // switch state bit; bits 0-1 = facing

  function tileFor(d, face, on) {
    const t = (on && d.tilesOn) ? d.tilesOn : d.tiles;
    if (typeof t === 'string') return T[t];
    if (face === 2) return T[t[0]];
    if (face === 3) return T[t[2]];
    return T[t[1]];
  }

  // ---------------------------------------------------------------- noise
  function hash2(x, z, seed) {
    let h = (x * 374761393 + z * 668265263 + seed * 2246822519) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function noise2(x, z, seed) {
    const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
    const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
    const a = hash2(xi, zi, seed), b = hash2(xi + 1, zi, seed), c = hash2(xi, zi + 1, seed), d = hash2(xi + 1, zi + 1, seed);
    return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
  }

  // ---------------------------------------------------------------- world
  class World {
    constructor(sx = 64, sy = 48, sz = 64) {
      this.sx = sx; this.sy = sy; this.sz = sz;
      const n = sx * sy * sz;
      this.blocks = new Uint8Array(n);
      this.meta = new Uint8Array(n);
      this.power = new Uint8Array(n);
      this.circuits = new Set();
      this.pressUntil = new Map();
      this.notIn = new Map();
      this.onChange = null;
    }
    inside(x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < this.sx && y < this.sy && z < this.sz; }
    index(x, y, z) { return (y * this.sz + z) * this.sx + x; }
    coords(i) { const x = i % this.sx, r = (i - x) / this.sx, z = r % this.sz; return [x, (r - z) / this.sz, z]; }
    get(x, y, z) {
      if (y < 0) return B.STONE;
      if (!this.inside(x, y, z)) return B.AIR;
      return this.blocks[this.index(x, y, z)];
    }
    getMeta(x, y, z) { return this.inside(x, y, z) ? this.meta[this.index(x, y, z)] : 0; }
    isSolid(x, y, z) {
      if (y < 0) return true;
      if (!this.inside(x, y, z)) return x < 0 || z < 0 || x >= this.sx || z >= this.sz; // invisible walls
      return DEFS[this.blocks[this.index(x, y, z)]].solid;
    }
    isOpaque(x, y, z) { const id = this.get(x, y, z); return DEFS[id].opaque; }
    set(x, y, z, id, meta = 0) {
      if (!this.inside(x, y, z)) return false;
      const i = this.index(x, y, z);
      this.blocks[i] = id; this.meta[i] = meta; this.power[i] = 0;
      this.pressUntil.delete(i); this.notIn.delete(i);
      if (DEFS[id].kind) this.circuits.add(i); else this.circuits.delete(i);
      this.touch(x, y, z);
      return true;
    }
    touch(x, y, z) { if (this.onChange) this.onChange(x, y, z); }
    rebuildCircuitIndex() {
      this.circuits.clear();
      for (let i = 0; i < this.blocks.length; i++) if (DEFS[this.blocks[i]].kind) this.circuits.add(i);
    }

    // Interaction with switch / button. Returns true if the block was used.
    use(x, y, z, now) {
      const id = this.get(x, y, z), i = this.index(x, y, z);
      if (id === B.SWITCH) { this.meta[i] ^= META_ON; this.touch(x, y, z); return true; }
      if (id === B.BUTTON) { this.pressUntil.set(i, now + 1500); return true; }
      return false;
    }

    // ------------------------------------------------------------ circuits
    // One simulation step. Returns indices whose ON/OFF state changed.
    tick(now, night) {
      const { blocks } = this;
      const src = new Map();      // source idx -> on
      const wireOn = new Set();
      const next = new Map();
      for (const i of this.circuits) {
        const id = blocks[i];
        let on = -1;
        if (id === B.BATTERY) on = 1;
        else if (id === B.SWITCH) on = (this.meta[i] & META_ON) ? 1 : 0;
        else if (id === B.BUTTON) on = (this.pressUntil.get(i) || 0) > now ? 1 : 0;
        else if (id === B.ESP) on = Math.floor(now / 500) % 2 === 0 ? 1 : 0;
        else if (id === B.LDR) on = night ? 1 : 0;
        else if (id === B.NOT) on = this.notIn.get(i) ? 0 : 1;
        if (on >= 0) { src.set(i, on); next.set(i, on); }
      }
      const emits = (s, tx, ty, tz) => {
        if (!src.get(s)) return false;
        if (blocks[s] !== B.NOT) return true;
        const [sx, sy, sz] = this.coords(s), d = DIRS[this.meta[s] & 3];
        return sx + d[0] === tx && sy === ty && sz + d[2] === tz;
      };
      const fedBy = (x, y, z) => { // is block (x,y,z) receiving ON from any neighbour?
        for (const [dx, dy, dz] of N6) {
          const nx = x + dx, ny = y + dy, nz = z + dz;
          if (!this.inside(nx, ny, nz)) continue;
          const n = this.index(nx, ny, nz);
          if (blocks[n] === B.WIRE ? wireOn.has(n) : (src.has(n) && emits(n, x, y, z))) return true;
        }
        return false;
      };
      // Wire nets (flood fill), including diagonal step up/down.
      const seen = new Set();
      for (const start of this.circuits) {
        if (blocks[start] !== B.WIRE || seen.has(start)) continue;
        const net = [start]; seen.add(start);
        let powered = false;
        for (let k = 0; k < net.length; k++) {
          const [x, y, z] = this.coords(net[k]);
          for (const [dx, dy, dz] of N6) {
            const nx = x + dx, ny = y + dy, nz = z + dz;
            if (!this.inside(nx, ny, nz)) continue;
            const n = this.index(nx, ny, nz);
            if (blocks[n] === B.WIRE) { if (!seen.has(n)) { seen.add(n); net.push(n); } }
            else if (!powered && src.has(n) && emits(n, x, y, z)) powered = true;
          }
          for (const [dx, , dz] of DIRS) for (const dy of [1, -1]) {
            const nx = x + dx, ny = y + dy, nz = z + dz;
            if (!this.inside(nx, ny, nz)) continue;
            const n = this.index(nx, ny, nz);
            if (blocks[n] === B.WIRE && !seen.has(n)) { seen.add(n); net.push(n); }
          }
        }
        for (const w of net) { if (powered) wireOn.add(w); next.set(w, powered ? 1 : 0); }
      }
      // Loads and gate inputs.
      for (const i of this.circuits) {
        const id = blocks[i];
        if (DEFS[id].kind === 'load') { const [x, y, z] = this.coords(i); next.set(i, fedBy(x, y, z) ? 1 : 0); }
      }
      const newIn = new Map();
      for (const i of this.circuits) {
        if (blocks[i] !== B.NOT) continue;
        const [x, y, z] = this.coords(i), d = DIRS[this.meta[i] & 3];
        const bx = x - d[0], bz = z - d[2];
        let input = false;
        if (this.inside(bx, y, bz)) {
          const b = this.index(bx, y, bz);
          input = blocks[b] === B.WIRE ? wireOn.has(b) : (src.has(b) && emits(b, x, y, z));
        }
        newIn.set(i, input);
      }
      this.notIn = newIn; // used next tick (1-tick gate delay, so NOT loops oscillate)
      const changed = [];
      for (const [i, on] of next) {
        if (this.power[i] !== on) { this.power[i] = on; changed.push(i); const [x, y, z] = this.coords(i); this.touch(x, y, z); }
      }
      return changed;
    }

    // ------------------------------------------------------------ raycast
    raycast(ox, oy, oz, dx, dy, dz, maxDist = 6) {
      let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
      const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
      const tdx = sx ? Math.abs(1 / dx) : Infinity, tdy = sy ? Math.abs(1 / dy) : Infinity, tdz = sz ? Math.abs(1 / dz) : Infinity;
      let tx = sx > 0 ? (x + 1 - ox) * tdx : sx < 0 ? (ox - x) * tdx : Infinity;
      let ty = sy > 0 ? (y + 1 - oy) * tdy : sy < 0 ? (oy - y) * tdy : Infinity;
      let tz = sz > 0 ? (z + 1 - oz) * tdz : sz < 0 ? (oz - z) * tdz : Infinity;
      let nx = 0, ny = 0, nz = 0, t = 0;
      while (t <= maxDist) {
        if (this.inside(x, y, z) && this.blocks[this.index(x, y, z)] !== B.AIR) return { x, y, z, nx, ny, nz, id: this.get(x, y, z), dist: t };
        if (tx < ty && tx < tz) { x += sx; t = tx; tx += tdx; nx = -sx; ny = 0; nz = 0; }
        else if (ty < tz) { y += sy; t = ty; ty += tdy; nx = 0; ny = -sy; nz = 0; }
        else { z += sz; t = tz; tz += tdz; nx = 0; ny = 0; nz = -sz; }
      }
      return null;
    }

    // ------------------------------------------------------------ terrain
    generate(seed = 1337) {
      const { sx, sz } = this;
      const cx = sx >> 1, cz = sz >> 1;
      const heightAt = (x, z) => Math.floor(14 + noise2(x / 22, z / 22, seed) * 9 + noise2(x / 7, z / 7, seed + 1) * 3);
      const base = heightAt(cx, cz);
      for (let x = 0; x < sx; x++) for (let z = 0; z < sz; z++) {
        let h = heightAt(x, z);
        const dist = Math.max(Math.abs(x - cx) / 13, Math.abs(z - cz) / 10);
        if (dist < 1) h = base; else if (dist < 1.6) h = Math.round(base + (h - base) * (dist - 1) / 0.6);
        for (let y = 0; y <= h; y++) {
          let id = B.STONE;
          if (y === h) id = h < 13 ? B.SAND : B.GRASS;
          else if (y > h - 3) id = h < 13 ? B.SAND : B.DIRT;
          this.blocks[this.index(x, y, z)] = id;
        }
        if (h >= 13 && dist > 1.4 && hash2(x, z, seed + 7) < 0.018 && x > 2 && z > 2 && x < sx - 3 && z < sz - 3) this.tree(x, h + 1, z, seed);
      }
      this.buildDemo(cx - 8, base, cz - 6);
      this.rebuildCircuitIndex();
      return base + 1;
    }
    tree(x, y, z, seed) {
      const h = 4 + Math.floor(hash2(x, z, seed + 3) * 2);
      for (let dy = h - 2; dy <= h + 1; dy++) {
        const r = dy > h - 1 ? 1 : 2;
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
          if (Math.abs(dx) === r && Math.abs(dz) === r && (dy === h + 1 || hash2(x + dx, z + dz + dy, seed) < 0.5)) continue;
          if (this.inside(x + dx, y + dy, z + dz) && !this.blocks[this.index(x + dx, y + dy, z + dz)]) this.blocks[this.index(x + dx, y + dy, z + dz)] = B.LEAVES;
        }
      }
      for (let dy = 0; dy < h; dy++) if (this.inside(x, y + dy, z)) this.blocks[this.index(x, y + dy, z)] = B.LOG;
    }
    // Starter circuits on a circuit-board floor. Each row runs along +x.
    buildDemo(x0, floorY, z0) {
      const put = (x, z, id, meta = 0) => { const i = this.index(x0 + x, floorY + 1, z0 + z); this.blocks[i] = id; this.meta[i] = meta; };
      for (let x = -1; x <= 16; x++) for (let z = -1; z <= 13; z++) this.blocks[this.index(x0 + x, floorY, z0 + z)] = B.PCB;
      const W = B.WIRE;
      const rows = [
        [B.BATTERY, W, W, B.LED_R],                     // always on
        [B.SWITCH, W, W, W, B.LED_G],                   // switch
        [B.BUTTON, W, W, W, B.BUZZER],                   // button + buzzer
        [B.ESP, W, W, W, B.LED_R],                       // blink
        [B.SWITCH, W, B.NOT, W, W, B.LED_G],             // inverter: LED on while switch OFF
        [B.LDR, W, W, B.LED_B]                           // night light
      ];
      rows.forEach((row, r) => row.forEach((id, x) => put(x + 2, r * 2 + 1, id, id === B.NOT ? 1 : 0)));
    }

    // ------------------------------------------------------------ save
    serialize() {
      const out = [];
      const n = this.blocks.length;
      let i = 0;
      while (i < n) {
        const id = this.blocks[i], m = this.meta[i];
        let run = 1;
        while (i + run < n && run < 65535 && this.blocks[i + run] === id && this.meta[i + run] === m) run++;
        out.push(id, m, run & 255, run >> 8);
        i += run;
      }
      return toBase64(Uint8Array.from(out));
    }
    deserialize(b64) {
      const bytes = fromBase64(b64);
      let i = 0;
      for (let k = 0; k + 3 < bytes.length; k += 4) {
        const run = bytes[k + 2] | (bytes[k + 3] << 8);
        if (i + run > this.blocks.length || !DEFS[bytes[k]]) throw new Error('Corrupt save');
        this.blocks.fill(bytes[k], i, i + run); this.meta.fill(bytes[k + 1], i, i + run);
        i += run;
      }
      if (i !== this.blocks.length) throw new Error('Save size mismatch');
      this.power.fill(0);
      this.rebuildCircuitIndex();
    }
  }

  function toBase64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fromBase64(s) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
    const bin = atob(s), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // ---------------------------------------------------------------- meshing
  // Vertex layout: x y z u v light glow  (7 floats)
  const FACES = [
    { n: [1, 0, 0], c: [[1, 0, 1], [1, 1, 1], [1, 1, 0], [1, 0, 0]], shade: 0.78 },
    { n: [-1, 0, 0], c: [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]], shade: 0.78 },
    { n: [0, 1, 0], c: [[0, 1, 1], [0, 1, 0], [1, 1, 0], [1, 1, 1]], shade: 1.0 },
    { n: [0, -1, 0], c: [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]], shade: 0.55 },
    { n: [0, 0, 1], c: [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]], shade: 0.9 },
    { n: [0, 0, -1], c: [[1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 0]], shade: 0.9 }
  ];
  const UVS = [[0, 1], [0, 0], [1, 0], [1, 1]];
  const TOP_ROT = [2, 3, 0, 1]; // facing -> uv rotation for top textures (arrow points to facing)
  const AO_CURVE = [0.45, 0.65, 0.82, 1];

  function buildChunk(world, cx, cy, cz, CS = 16) {
    const verts = [], idx = [];
    const tileU = 1 / ATLAS_COLS, rows = Math.ceil(TILES.length / ATLAS_COLS), tileV = 1 / rows;
    const eps = 0.002;
    const op = (x, y, z) => (world.isOpaque(x, y, z) ? 1 : 0);
    for (let y = cy * CS; y < Math.min((cy + 1) * CS, world.sy); y++) {
      for (let z = cz * CS; z < Math.min((cz + 1) * CS, world.sz); z++) {
        for (let x = cx * CS; x < Math.min((cx + 1) * CS, world.sx); x++) {
          const i = world.index(x, y, z), id = world.blocks[i];
          if (!id) continue;
          const d = DEFS[id], on = world.power[i] === 1, box = d.box;
          const glow = on ? d.glow : 0;
          for (let f = 0; f < 6; f++) {
            const F = FACES[f], [nx, ny, nz] = F.n;
            if (!box) {
              const nid = world.get(x + nx, y + ny, z + nz);
              if (DEFS[nid].opaque && !(y + ny < 0)) continue;
              if (y + ny < 0) continue;
              if (d.cullSame && nid === id) continue;
            }
            const tile = tileFor(d, f, on);
            const tu = (tile % ATLAS_COLS) * tileU, tv = Math.floor(tile / ATLAS_COLS) * tileV;
            const rot = (f === 2 && d.facing) ? TOP_ROT[world.meta[i] & 3] : 0;
            const base = verts.length / 7;
            const ao = [];
            for (let k = 0; k < 4; k++) {
              const c = F.c[k];
              let px, py, pz;
              if (box) {
                px = x + box[0] + c[0] * (box[3] - box[0]);
                py = y + box[1] + c[1] * (box[4] - box[1]);
                pz = z + box[2] + c[2] * (box[5] - box[2]);
              } else { px = x + c[0]; py = y + c[1]; pz = z + c[2]; }
              let a = 3;
              if (!box) {
                // ambient occlusion from the 3 blocks around this corner, in front of the face
                const ox = x + nx, oy = y + ny, oz = z + nz;
                const s = [c[0] ? 1 : -1, c[1] ? 1 : -1, c[2] ? 1 : -1];
                const axes = [0, 1, 2].filter(a2 => F.n[a2] === 0);
                const u = [0, 0, 0], v = [0, 0, 0];
                u[axes[0]] = s[axes[0]]; v[axes[1]] = s[axes[1]];
                const s1 = op(ox + u[0], oy + u[1], oz + u[2]);
                const s2 = op(ox + v[0], oy + v[1], oz + v[2]);
                const cc = op(ox + u[0] + v[0], oy + u[1] + v[1], oz + u[2] + v[2]);
                a = (s1 && s2) ? 0 : 3 - (s1 + s2 + cc);
              }
              ao.push(a);
              const uv = UVS[(k + rot) % 4];
              const uu = tu + (eps + uv[0] * (1 - 2 * eps)) * tileU;
              const vv = tv + (eps + uv[1] * (1 - 2 * eps)) * tileV;
              verts.push(px, py, pz, uu, vv, F.shade * AO_CURVE[a], glow);
            }
            // flip quad diagonal to avoid AO anisotropy
            if (ao[0] + ao[2] < ao[1] + ao[3]) idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
            else idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
          }
        }
      }
    }
    return { data: new Float32Array(verts), index: new Uint32Array(idx) };
  }

  const api = { World, B, DEFS, TILES, T, ATLAS_COLS, BLOCK_LIST, DIRS, META_ON, buildChunk, tileFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Blockcraft = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
