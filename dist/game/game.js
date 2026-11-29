/* MCC Blockcraft — renderer, player, controls and UI. */
(function () {
  'use strict';
  const { World, B, DEFS, BLOCK_LIST, buildChunk, DIRS } = window.Blockcraft;
  const { makeAtlas, blockIcon } = window.BlockcraftTextures;

  const CS = 16, SAVE_KEY = 'mcc-blockcraft-v1', DAY_LENGTH = 300; // seconds per full day
  const $ = id => document.getElementById(id);
  const canvas = $('view');
  const touchMode = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  document.body.classList.toggle('touch', touchMode);

  // ------------------------------------------------------------------ GL setup
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false }) || canvas.getContext('experimental-webgl');
  if (!gl) { $('startText').textContent = 'Sorry — your browser does not support WebGL, which this game needs.'; return; }
  const uintExt = gl.getExtension('OES_element_index_uint');
  window.__diag = []; canvas.addEventListener('webglcontextlost', () => window.__diag.push('LOST@' + window.__diagStep)); // TEMPDIAG

  function shader(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  const worldProg = program(`
    attribute vec3 aPos; attribute vec2 aUv; attribute float aLight; attribute float aGlow;
    uniform mat4 uProj, uView;
    varying vec2 vUv; varying float vLight, vGlow, vDist;
    void main(){ vec4 p = uView * vec4(aPos, 1.0); gl_Position = uProj * p; vUv = aUv; vLight = aLight; vGlow = aGlow; vDist = length(p.xyz); }`, `
    precision mediump float;
    uniform sampler2D uTex; uniform float uDay, uFogFar; uniform vec3 uFog;
    varying vec2 vUv; varying float vLight, vGlow, vDist;
    void main(){
      vec4 c = texture2D(uTex, vUv);
      if (c.a < 0.5) discard;
      float l = max(vLight * mix(0.16, 1.0, uDay), vGlow);
      vec3 col = c.rgb * l + c.rgb * vGlow * 0.5;
      float f = clamp((vDist - uFogFar * 0.55) / (uFogFar * 0.45), 0.0, 1.0);
      gl_FragColor = vec4(mix(col, uFog, f), 1.0);
    }`);
  const lineProg = program(`
    attribute vec3 aPos; uniform mat4 uProj, uView;
    void main(){ gl_Position = uProj * uView * vec4(aPos, 1.0); }`, `
    precision mediump float; uniform vec4 uColor; void main(){ gl_FragColor = uColor; }`);
  const loc = (p, names) => Object.fromEntries(names.map(n => [n, n[0] === 'a' ? gl.getAttribLocation(p, n) : gl.getUniformLocation(p, n)]));
  const W = loc(worldProg, ['aPos', 'aUv', 'aLight', 'aGlow', 'uProj', 'uView', 'uTex', 'uDay', 'uFogFar', 'uFog']);
  const L = loc(lineProg, ['aPos', 'uProj', 'uView', 'uColor']);

  const atlas = makeAtlas();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const lineBuf = gl.createBuffer();

  // ------------------------------------------------------------------ math
  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function viewMatrix(eye, yaw, pitch) {
    const f = forwardVec(yaw, pitch), r = [Math.cos(yaw), 0, -Math.sin(yaw)];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1]);
  }
  function forwardVec(yaw, pitch) { return [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)]; }

  // ------------------------------------------------------------------ world + meshes
  let world = new World();
  const chunks = new Map(); // key -> {vbo, ibo, count, type}
  const dirty = new Set();
  const ccx = Math.ceil(world.sx / CS), ccy = Math.ceil(world.sy / CS), ccz = Math.ceil(world.sz / CS);
  const key = (x, y, z) => x + ',' + y + ',' + z;
  function hookWorld() {
    world.onChange = (x, y, z) => {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const cx = Math.floor((x + dx) / CS), cy = Math.floor((y + dy) / CS), cz = Math.floor((z + dz) / CS);
        if (cx >= 0 && cy >= 0 && cz >= 0 && cx < ccx && cy < ccy && cz < ccz) dirty.add(key(cx, cy, cz));
      }
    };
  }
  function remesh(k) {
    const [cx, cy, cz] = k.split(',').map(Number);
    const m = buildChunk(world, cx, cy, cz, CS);
    let c = chunks.get(k);
    if (!c) { c = { vbo: gl.createBuffer(), ibo: gl.createBuffer(), count: 0 }; chunks.set(k, c); }
    let index = m.index, type = gl.UNSIGNED_INT;
    if (!uintExt) { index = new Uint16Array(m.index.filter(v => v < 65536)); type = gl.UNSIGNED_SHORT; }
    gl.bindBuffer(gl.ARRAY_BUFFER, c.vbo); gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, c.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.DYNAMIC_DRAW);
    c.count = index.length; c.type = type;
  }
  function remeshAll() { for (let x = 0; x < ccx; x++) for (let y = 0; y < ccy; y++) for (let z = 0; z < ccz; z++) remesh(key(x, y, z)); dirty.clear(); }

  // ------------------------------------------------------------------ player
  const player = { x: 32.5, y: 30, z: 32.5, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: -0.25, ground: false, fly: false };
  const input = { f: 0, s: 0, jx: 0, jy: 0, jump: false, down: false, sneak: false };
  const keys = new Set();
  let dayTime = 0.08, selected = 0, target = null, started = false, saveDirty = false;
  const hotbar = [B.GRASS, B.PLANK, B.PCB, B.BATTERY, B.WIRE, B.SWITCH, B.LED_R, B.ESP, B.NOT];

  function solidAt(x, y, z) { return world.isSolid(Math.floor(x), Math.floor(y), Math.floor(z)); }
  function collides(px, py, pz) {
    const r = 0.3;
    for (let x = Math.floor(px - r); x <= Math.floor(px + r - 1e-6); x++)
      for (let y = Math.floor(py); y <= Math.floor(py + 1.8 - 1e-6); y++)
        for (let z = Math.floor(pz - r); z <= Math.floor(pz + r - 1e-6); z++)
          if (world.isSolid(x, y, z)) return true;
    return false;
  }
  function moveAxis(axis, d) {
    if (!d) return false;
    const steps = Math.ceil(Math.abs(d) / 0.25);
    for (let i = 0; i < steps; i++) {
      const old = player[axis];
      player[axis] += d / steps;
      if (collides(player.x, player.y, player.z)) { player[axis] = old; return true; }
    }
    return false;
  }
  function updatePlayer(dt) {
    let f = input.f + input.jy, s = input.s + input.jx;
    const len = Math.hypot(f, s); if (len > 1) { f /= len; s /= len; }
    const speed = player.fly ? 10 : (input.sneak ? 1.6 : 4.4);
    const sy = Math.sin(player.yaw), cy = Math.cos(player.yaw);
    const wx = (-sy * f + cy * s) * speed, wz = (-cy * f - sy * s) * speed;
    const accel = player.ground || player.fly ? 14 : 4;
    player.vx += (wx - player.vx) * Math.min(1, accel * dt);
    player.vz += (wz - player.vz) * Math.min(1, accel * dt);
    if (player.fly) player.vy = ((input.jump ? 1 : 0) - (input.down || input.sneak ? 1 : 0)) * 8;
    else {
      player.vy -= 28 * dt; if (player.vy < -40) player.vy = -40;
      if (input.jump && player.ground) player.vy = 8.6;
    }
    const bx = moveAxis('x', player.vx * dt), bz = moveAxis('z', player.vz * dt);
    const by = moveAxis('y', player.vy * dt);
    if (by) { if (player.vy < 0) { player.ground = true; if (player.fly) player.fly = false; } player.vy = 0; }
    else player.ground = false;
    // auto-jump on touch screens when walking into a 1-block step
    if (touchMode && (bx || bz) && player.ground && len > 0.3 && !collides(player.x + player.vx * 0.15, player.y + 1.05, player.z + player.vz * 0.15)) player.vy = 8.6;
    if (player.y < -20) respawn();
  }
  function eye() { return [player.x, player.y + 1.62, player.z]; }
  function respawn() {
    const cx = (world.sx >> 1) - 3, cz = (world.sz >> 1) + 10;
    let y = world.sy - 1; while (y > 0 && !world.isSolid(cx, y - 1, cz)) y--;
    Object.assign(player, { x: cx + 0.5, y, z: cz + 0.5, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: -0.3, fly: false });
  }

  // ------------------------------------------------------------------ interaction
  function rayFromScreen(clientX, clientY) {
    const f = forwardVec(player.yaw, player.pitch);
    if (clientX == null) return f;
    const r = [Math.cos(player.yaw), 0, -Math.sin(player.yaw)];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const rect = canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1, ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    const t = Math.tan(FOV / 2), a = rect.width / rect.height;
    const d = [0, 1, 2].map(i => f[i] + r[i] * nx * t * a + u[i] * ny * t);
    const l = Math.hypot(...d); return d.map(v => v / l);
  }
  function pick(cx, cy) { const e = eye(), d = rayFromScreen(cx, cy); return world.raycast(e[0], e[1], e[2], d[0], d[1], d[2], 6); }
  function breakBlock(cx, cy) {
    const hit = pick(cx, cy); if (!hit) return;
    world.set(hit.x, hit.y, hit.z, B.AIR); saveDirty = true; sfx(180, 0.05);
  }
  function useOrPlace(cx, cy) {
    const hit = pick(cx, cy); if (!hit) return;
    if (!input.sneak && DEFS[hit.id].interactive) { world.use(hit.x, hit.y, hit.z, performance.now()); saveDirty = true; sfx(900, 0.03); simulate(); return; }
    const x = hit.x + hit.nx, y = hit.y + hit.ny, z = hit.z + hit.nz;
    const id = hotbar[selected];
    if (!world.inside(x, y, z) || world.get(x, y, z) !== B.AIR) return;
    if (DEFS[id].solid) {
      const r = 0.3;
      if (x + 1 > player.x - r && x < player.x + r && z + 1 > player.z - r && z < player.z + r && y + 1 > player.y && y < player.y + 1.8) return;
    }
    let meta = 0;
    if (DEFS[id].facing || id === B.SWITCH) {
      const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      meta = Math.abs(fx) > Math.abs(fz) ? (fx > 0 ? 1 : 3) : (fz > 0 ? 0 : 2);
    }
    world.set(x, y, z, id, meta); saveDirty = true; sfx(320, 0.04);
  }

  // ------------------------------------------------------------------ audio
  let audio = null, buzzOsc = null, buzzGain = null;
  function initAudio() {
    if (audio) return;
    try {
      audio = new (window.AudioContext || window.webkitAudioContext)();
      buzzOsc = audio.createOscillator(); buzzGain = audio.createGain();
      buzzOsc.type = 'square'; buzzOsc.frequency.value = 1400; buzzGain.gain.value = 0;
      buzzOsc.connect(buzzGain).connect(audio.destination); buzzOsc.start();
    } catch { audio = null; }
  }
  function sfx(freq, dur) {
    if (!audio) return;
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'triangle'; o.frequency.value = freq; g.gain.setValueAtTime(0.08, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur + 0.02);
  }

  // ------------------------------------------------------------------ simulation
  function dayFactor() { const sun = Math.sin(dayTime * Math.PI * 2); return Math.min(1, Math.max(0, (sun + 0.15) / 0.4)); }
  function simulate() {
    world.tick(performance.now(), dayFactor() < 0.35);
    let buzzing = false;
    for (const i of world.circuits) if (world.blocks[i] === B.BUZZER && world.power[i]) { buzzing = true; break; }
    if (buzzGain) buzzGain.gain.setTargetAtTime(buzzing ? 0.03 : 0, audio.currentTime, 0.01);
  }

  // ------------------------------------------------------------------ save / load
  function save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ v: 1, data: world.serialize(), player: { x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch }, dayTime, hotbar }));
      saveDirty = false; return true;
    } catch (e) { toast('Could not save: ' + e.message); return false; }
  }
  function load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY); if (!raw) return false;
      const s = JSON.parse(raw);
      world.deserialize(s.data);
      Object.assign(player, s.player || {}); dayTime = s.dayTime ?? dayTime;
      if (Array.isArray(s.hotbar) && s.hotbar.length === 9 && s.hotbar.every(id => DEFS[id])) hotbar.splice(0, 9, ...s.hotbar);
      return true;
    } catch { return false; }
  }
  function newWorld() {
    world = new World(); hookWorld(); world.generate(Math.floor(Math.random() * 1e6)); respawn(); remeshAll(); saveDirty = true;
  }

  // ------------------------------------------------------------------ UI
  let toastTimer = 0;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200); }
  function renderHotbar() {
    const bar = $('hotbar'); bar.innerHTML = '';
    hotbar.forEach((id, i) => {
      const b = document.createElement('button');
      b.className = 'slot' + (i === selected ? ' active' : ''); b.title = DEFS[id].name; b.setAttribute('aria-label', `Slot ${i + 1}: ${DEFS[id].name}`);
      b.appendChild(blockIcon(atlas, id, 36));
      const n = document.createElement('small'); n.textContent = i + 1; b.appendChild(n);
      b.addEventListener('click', e => { e.stopPropagation(); selected = i; renderHotbar(); });
      bar.appendChild(b);
    });
    $('selName').textContent = DEFS[hotbar[selected]].name;
  }
  function renderInventory() {
    for (const [group, el] of [['build', $('invBuild')], ['elec', $('invElec')]]) {
      el.innerHTML = '';
      BLOCK_LIST.filter(id => DEFS[id].group === group).forEach(id => {
        const d = DEFS[id], b = document.createElement('button');
        b.className = 'inv-item'; b.appendChild(blockIcon(atlas, id, 40));
        const info = document.createElement('div');
        info.innerHTML = `<strong></strong><span></span>`;
        info.querySelector('strong').textContent = d.name; info.querySelector('span').textContent = d.desc || '';
        b.appendChild(info);
        b.addEventListener('click', () => { hotbar[selected] = id; renderHotbar(); $('inventory').close(); toast(`${d.name} → slot ${selected + 1}`); saveDirty = true; });
        el.appendChild(b);
      });
    }
  }
  let lastInfo = '';
  function updateInfo() {
    const el = $('info');
    if (!target) { if (lastInfo) { el.hidden = true; lastInfo = ''; } return; }
    const d = DEFS[target.id], i = world.index(target.x, target.y, target.z);
    const state = d.kind ? (world.power[i] ? 'ON' : 'OFF') : '';
    const sig = `${target.id}|${state}`;
    if (sig === lastInfo) return;
    lastInfo = sig; el.hidden = false;
    el.querySelector('.name').textContent = d.name;
    const st = el.querySelector('.state'); st.textContent = state; st.className = 'state ' + state.toLowerCase();
    el.querySelector('.desc').textContent = d.desc || '';
    el.querySelector('.real').textContent = d.real ? 'Real life: ' + d.real : '';
  }

  // ------------------------------------------------------------------ desktop input
  const isLocked = () => document.pointerLockElement === canvas;
  canvas.addEventListener('click', () => { if (!touchMode && started && !isLocked()) canvas.requestPointerLock?.(); });
  document.addEventListener('pointerlockchange', () => { document.body.classList.toggle('locked', isLocked()); });
  document.addEventListener('mousemove', e => {
    if (!isLocked()) return;
    player.yaw -= e.movementX * 0.0025; player.pitch -= e.movementY * 0.0025; clampPitch();
  });
  canvas.addEventListener('mousedown', e => {
    if (!isLocked()) return;
    if (e.button === 0) breakBlock(); else if (e.button === 2) useOrPlace();
    else if (e.button === 1) { const h = pick(); if (h && h.id) { pickIntoHotbar(h.id); } }
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => { e.preventDefault(); selected = (selected + (e.deltaY > 0 ? 1 : 8)) % 9; renderHotbar(); }, { passive: false });
  function pickIntoHotbar(id) { const at = hotbar.indexOf(id); if (at >= 0) selected = at; else hotbar[selected] = id; renderHotbar(); }
  let lastSpace = 0;
  window.addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('dialog')) return;
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { const t = performance.now(); if (t - lastSpace < 300) toggleFly(); lastSpace = t; } }
    if (/^Digit[1-9]$/.test(e.code)) { selected = Number(e.code.slice(5)) - 1; renderHotbar(); }
    if (e.code === 'KeyE') openInventory();
    if (e.code === 'KeyT') skipTime();
    if (e.code === 'KeyF') toggleFly();
    keys.add(e.code); syncKeys();
  });
  window.addEventListener('keyup', e => { keys.delete(e.code); syncKeys(); });
  window.addEventListener('blur', () => { keys.clear(); syncKeys(); });
  function syncKeys() {
    input.f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    input.s = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    input.jump = keys.has('Space') || touchJump; input.sneak = keys.has('ShiftLeft') || keys.has('ShiftRight');
    input.down = touchDown;
  }
  function clampPitch() { player.pitch = Math.max(-1.55, Math.min(1.55, player.pitch)); }
  function toggleFly() { player.fly = !player.fly; player.vy = 0; toast(player.fly ? 'Flying on' : 'Flying off'); $('btnFly').classList.toggle('on', player.fly); }
  function skipTime() { dayTime = (dayTime + 0.5) % 1; toast(dayFactor() < 0.35 ? 'Night — light sensors switch ON' : 'Day'); }

  // ------------------------------------------------------------------ touch input
  let touchJump = false, touchDown = false;
  const look = new Map(); // pointerId -> state
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !started) return;
    initAudio();
    canvas.setPointerCapture(e.pointerId);
    const st = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), moved: 0, broke: false };
    st.timer = setTimeout(() => { if (st.moved < 12) { st.broke = true; breakBlock(st.sx, st.sy); navigator.vibrate?.(25); } }, 420);
    look.set(e.pointerId, st);
  });
  canvas.addEventListener('pointermove', e => {
    const st = look.get(e.pointerId); if (!st) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    st.x = e.clientX; st.y = e.clientY; st.moved += Math.abs(dx) + Math.abs(dy);
    player.yaw -= dx * 0.006; player.pitch -= dy * 0.006; clampPitch();
  });
  const endLook = e => {
    const st = look.get(e.pointerId); if (!st) return;
    clearTimeout(st.timer); look.delete(e.pointerId);
    if (e.type === 'pointerup' && !st.broke && st.moved < 12 && performance.now() - st.t < 400) useOrPlace(st.sx, st.sy);
  };
  canvas.addEventListener('pointerup', endLook); canvas.addEventListener('pointercancel', endLook);

  const stick = $('stick'), knob = $('knob');
  let stickId = null, stickCx = 0, stickCy = 0;
  stick.addEventListener('pointerdown', e => {
    stickId = e.pointerId; stick.setPointerCapture(e.pointerId);
    const r = stick.getBoundingClientRect(); stickCx = r.left + r.width / 2; stickCy = r.top + r.height / 2; moveStick(e);
  });
  stick.addEventListener('pointermove', e => { if (e.pointerId === stickId) moveStick(e); });
  const endStick = e => { if (e.pointerId !== stickId) return; stickId = null; input.jx = input.jy = 0; knob.style.transform = ''; };
  stick.addEventListener('pointerup', endStick); stick.addEventListener('pointercancel', endStick);
  function moveStick(e) {
    const max = 46; let dx = e.clientX - stickCx, dy = e.clientY - stickCy;
    const l = Math.hypot(dx, dy); if (l > max) { dx *= max / l; dy *= max / l; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    input.jx = dx / max; input.jy = -dy / max;
  }
  const hold = (el, on) => {
    el.addEventListener('pointerdown', e => { e.preventDefault(); on(true); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => on(false));
  };
  hold($('btnJump'), v => { touchJump = v; syncKeys(); });
  hold($('btnDown'), v => { touchDown = v; syncKeys(); });
  $('btnFly').addEventListener('click', toggleFly);
  $('btnBreak').addEventListener('click', () => breakBlock());
  $('btnPlace').addEventListener('click', () => useOrPlace());

  // ------------------------------------------------------------------ menus
  function openInventory() { if (document.pointerLockElement) document.exitPointerLock(); renderInventory(); $('inventory').showModal(); }
  $('btnInv').addEventListener('click', openInventory);
  $('btnTime').addEventListener('click', skipTime);
  $('btnHelp').addEventListener('click', () => { if (document.pointerLockElement) document.exitPointerLock(); $('help').showModal(); });
  $('btnSave').addEventListener('click', () => { if (save()) toast('World saved on this device'); });
  $('btnReset').addEventListener('click', () => { if (confirm('Start a new world? Your current build will be lost.')) { newWorld(); save(); toast('New world created'); } });
  document.querySelectorAll('dialog [data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
  $('info').addEventListener('click', () => $('info').classList.toggle('expanded'));
  $('start').addEventListener('click', () => {
    started = true; $('start').hidden = true; initAudio();
    if (!touchMode) canvas.requestPointerLock?.();
  });
  $('startText').textContent = touchMode
    ? 'Drag to look · joystick to walk · tap to place or flip switches · hold to break'
    : 'WASD move · mouse look · left-click break · right-click place / flip switch · E blocks';

  // ------------------------------------------------------------------ main loop
  const FOV = 1.2;
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, touchMode ? 1.5 : 2);
    canvas.width = Math.floor(innerWidth * dpr); canvas.height = Math.floor(innerHeight * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  window.addEventListener('resize', resize);

  const skyDay = [0.56, 0.77, 1.0], skyNight = [0.03, 0.05, 0.13], skyDusk = [0.95, 0.55, 0.35];
  function skyColor(day) {
    const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    const dusk = Math.max(0, 1 - Math.abs(day - 0.5) * 2.5) * 0.5;
    return mix(mix(skyNight, skyDay, day), skyDusk, dusk);
  }

  function drawSelection(view, proj) {
    if (!target) return;
    const e = 0.004, x0 = target.x - e, y0 = target.y - e, z0 = target.z - e;
    const box = DEFS[target.id].box || [0, 0, 0, 1, 1, 1];
    const a = [x0 + box[0], y0 + box[1], z0 + box[2]], b = [target.x + box[3] + e, target.y + box[4] + e, target.z + box[5] + e];
    const c = (i) => [i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]];
    const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const data = new Float32Array(edges.flatMap(([p, q]) => [...c(p), ...c(q)]));
    gl.useProgram(lineProg);
    gl.uniformMatrix4fv(L.uProj, false, proj); gl.uniformMatrix4fv(L.uView, false, view);
    gl.uniform4f(L.uColor, 0.05, 0.05, 0.05, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    for (const a2 of [W.aUv, W.aLight, W.aGlow]) gl.disableVertexAttribArray(a2);
    gl.enableVertexAttribArray(L.aPos); gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.LINES, 0, 24);
  }

  let last = performance.now(), simAcc = 0, saveAcc = 0;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (started) { updatePlayer(dt); dayTime = (dayTime + dt / DAY_LENGTH) % 1; }
    simAcc += dt; if (simAcc >= 0.1) { simAcc = 0; simulate(); }
    saveAcc += dt; if (saveAcc > 20) { saveAcc = 0; if (saveDirty) save(); }
    let budget = 6; for (const k of dirty) { remesh(k); dirty.delete(k); if (--budget <= 0) break; }
    target = pick();
    updateInfo();

    const day = dayFactor(), sky = skyColor(day);
    gl.clearColor(sky[0], sky[1], sky[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    const proj = perspective(FOV, canvas.width / canvas.height, 0.05, 160), view = viewMatrix(eye(), player.yaw, player.pitch);
    gl.useProgram(worldProg);
    gl.uniformMatrix4fv(W.uProj, false, proj); gl.uniformMatrix4fv(W.uView, false, view);
    gl.uniform1f(W.uDay, day); gl.uniform1f(W.uFogFar, 90); gl.uniform3f(W.uFog, sky[0], sky[1], sky[2]);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(W.uTex, 0);
    for (const a of [W.aPos, W.aUv, W.aLight, W.aGlow]) gl.enableVertexAttribArray(a);
    for (const c of chunks.values()) {
      if (!c.count || location.hash.includes('nochunks')) continue; // TEMPDIAG
      gl.bindBuffer(gl.ARRAY_BUFFER, c.vbo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, c.ibo);
      gl.vertexAttribPointer(W.aPos, 3, gl.FLOAT, false, 28, 0);
      gl.vertexAttribPointer(W.aUv, 2, gl.FLOAT, false, 28, 12);
      gl.vertexAttribPointer(W.aLight, 1, gl.FLOAT, false, 28, 20);
      gl.vertexAttribPointer(W.aGlow, 1, gl.FLOAT, false, 28, 24);
      gl.drawElements(gl.TRIANGLES, c.count, c.type, 0);
    }
    if (!location.hash.includes('noline')) drawSelection(view, proj); // TEMPDIAG
    window.__diagStep = 'frame' + (++window.__frames || (window.__frames = 1)) + ' e' + gl.getError(); // TEMPDIAG
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ boot
  hookWorld();
  if (!load()) { world.generate(1337); respawn(); }
  window.__diagStep='pre'; remeshAll(); window.__diagStep='meshed e'+gl.getError(); resize(); renderHotbar(); simulate(); // TEMPDIAG
  window.addEventListener('pagehide', () => { if (saveDirty) save(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveDirty) save(); });
  window.__blockcraft = { world: () => world, player, start: () => $('start').click() }; // debugging hook
  if (location.hash.startsWith('#diag')) setTimeout(() => { const px = new Uint8Array(4); gl.readPixels(canvas.width >> 1, canvas.height >> 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const a = atlas.getContext('2d').getImageData(1, 1, 1, 1).data; document.title = 'DIAG ' + window.__diag.join(';') + ' step=' + window.__diagStep + ' err=' + gl.getError() + ' px=' + px.join(',') + ' atlas=' + Array.from(a).join(',') + ' chunks=' + [...chunks.values()].reduce((n, c) => n + c.count, 0) + ' uint=' + !!uintExt + ' renderer=' + gl.getParameter(gl.RENDERER); }, 1500); // TEMPDIAG
  if (location.hash === '#play' || location.hash.startsWith('#diag')) { started = true; $('start').hidden = true; }
  requestAnimationFrame(frame);
})();
