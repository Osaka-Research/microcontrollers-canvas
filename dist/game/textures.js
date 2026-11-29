/* MCC Blockcraft — procedural 16×16 pixel-art texture atlas (no image files needed). */
(function (root) {
  'use strict';
  const { TILES, ATLAS_COLS } = root.Blockcraft;
  const S = 16;

  function makeAtlas() {
    const rows = Math.ceil(TILES.length / ATLAS_COLS);
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS_COLS * S; canvas.height = rows * S;
    const ctx = canvas.getContext('2d');
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    TILES.forEach((name, i) => {
      const ox = (i % ATLAS_COLS) * S, oy = Math.floor(i / ATLAS_COLS) * S;
      const img = ctx.createImageData(S, S);
      const d = img.data;
      const px = (x, y, c, a = 255) => {
        if (x < 0 || y < 0 || x >= S || y >= S) return;
        const k = (y * S + x) * 4; d[k] = c[0]; d[k + 1] = c[1]; d[k + 2] = c[2]; d[k + 3] = a;
      };
      const noise = (c, v) => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const n = (rnd() - 0.5) * v; px(x, y, [c[0] + n, c[1] + n, c[2] + n]); } };
      const rect = (x0, y0, w, h, c, a) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) px(x, y, c, a); };
      const circle = (cx, cy, r, c) => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) px(x, y, c); };
      const ring = (cx, cy, r, c) => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const q = Math.hypot(x - cx, y - cy); if (q > r - 0.7 && q < r + 0.5) px(x, y, c); } };
      const clear = () => { for (let k = 0; k < d.length; k++) d[k] = 0; };
      const arrow = (c) => { for (let y = 3; y < 13; y++) { px(7, y, c); px(8, y, c); } for (let k = 0; k < 4; k++) { rect(7 - k, 3 + k, 2 + 2 * k, 1, c); } };
      const ledTile = (off, on, lit) => {
        clear();
        circle(7.5, 7.5, 7, lit ? on : off);
        circle(7.5, 7.5, 4.5, lit ? [Math.min(255, on[0] + 90), Math.min(255, on[1] + 90), Math.min(255, on[2] + 90)] : off.map(v => v + 25));
        if (lit) circle(6, 6, 2, [255, 255, 255]); else rect(5, 4, 2, 2, off.map(v => Math.min(255, v + 70)));
      };
      const espBase = (lit) => {
        noise([28, 38, 70], 10);
        rect(3, 1, 10, 7, [170, 175, 182]); rect(4, 2, 8, 5, [196, 200, 206]);
        for (let x = 4; x < 12; x += 2) px(x, 0, [210, 170, 60]);
        for (let y = 2; y < 15; y += 2) { px(0, y, [212, 175, 55]); px(15, y, [212, 175, 55]); }
        rect(6, 10, 4, 3, [20, 20, 22]); rect(7, 14, 2, 2, [190, 190, 190]);
        px(12, 11, lit ? [90, 170, 255] : [30, 50, 90]); px(12, 12, lit ? [160, 210, 255] : [30, 50, 90]);
      };
      switch (name) {
        case 'grass_top': noise([84, 160, 62], 34); break;
        case 'dirt': noise([134, 96, 67], 30); break;
        case 'grass_side': noise([134, 96, 67], 30); for (let x = 0; x < S; x++) { const h = 3 + Math.floor(rnd() * 2.2); for (let y = 0; y < h; y++) px(x, y, [80 + rnd() * 26, 156 + rnd() * 20, 58]); } break;
        case 'stone': noise([125, 125, 125], 28); for (let k = 0; k < 10; k++) px(Math.floor(rnd() * S), Math.floor(rnd() * S), [92, 92, 92]); break;
        case 'sand': noise([219, 207, 160], 20); break;
        case 'log_side': for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const s = (x % 4 === 0 ? -22 : 0) + (rnd() - 0.5) * 14; px(x, y, [104 + s, 80 + s, 50 + s]); } break;
        case 'log_top': noise([176, 140, 90], 10); ring(7.5, 7.5, 6.5, [104, 80, 50]); ring(7.5, 7.5, 4, [150, 115, 72]); ring(7.5, 7.5, 1.8, [150, 115, 72]); break;
        case 'leaves': for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { if (rnd() < 0.16) px(x, y, [0, 0, 0], 0); else { const n = (rnd() - 0.5) * 50; px(x, y, [50 + n, 125 + n, 40 + n]); } } break;
        case 'plank': noise([182, 144, 92], 16); for (let y = 3; y < S; y += 4) rect(0, y, S, 1, [128, 98, 60]); for (let r = 0; r < 4; r++) px((r * 7 + 3) % S, r * 4 + 1, [128, 98, 60]); break;
        case 'pcb':
          noise([28, 112, 64], 10);
          rect(2, 3, 9, 1, [196, 160, 70]); rect(10, 3, 1, 7, [196, 160, 70]); rect(10, 9, 5, 1, [196, 160, 70]);
          rect(4, 7, 1, 8, [196, 160, 70]); rect(4, 12, 6, 1, [196, 160, 70]);
          [[2, 3], [14, 9], [4, 14], [9, 12], [13, 2]].forEach(([x, y]) => { rect(x - 1, y - 1, 3, 3, [226, 196, 110]); px(x, y, [40, 40, 40]); });
          break;
        case 'glass': clear(); for (let k = 0; k < S; k++) { px(k, 0, [200, 230, 240]); px(k, 15, [200, 230, 240]); px(0, k, [200, 230, 240]); px(15, k, [200, 230, 240]); } px(4, 3, [235, 250, 255]); px(3, 4, [235, 250, 255]); px(5, 2, [235, 250, 255]); break;
        case 'cobble': noise([110, 110, 110], 20); for (let k = 0; k < 7; k++) { const cx = rnd() * S, cy = rnd() * S; ring(cx, cy, 2.5 + rnd() * 2, [80, 80, 80]); } break;
        case 'brick': noise([160, 70, 55], 22); for (let y = 0; y < S; y += 4) { rect(0, y, S, 1, [190, 180, 170]); const off = (y / 4) % 2 ? 4 : 0; for (let x = off; x < S; x += 8) rect(x, y, 1, 4, [190, 180, 170]); } break;
        case 'battery_side': noise([38, 38, 42], 8); rect(0, 0, S, 3, [60, 60, 66]); rect(3, 6, 10, 5, [230, 190, 40]); rect(4, 7, 2, 1, [30, 30, 30]); rect(5, 6, 0, 0, [0, 0, 0]); rect(9, 8, 3, 1, [30, 30, 30]); rect(10, 7, 1, 3, [30, 30, 30]); break;
        case 'battery_top': noise([38, 38, 42], 8); [3.5, 8, 12.5].forEach(x => { circle(x, 7.5, 2.1, [200, 170, 60]); px(Math.round(x), 8, [240, 220, 140]); }); rect(1, 13, 3, 2, [220, 40, 40]); rect(12, 13, 3, 2, [30, 30, 30]); break;
        case 'wire_off': case 'wire_on': {
          clear();
          const c = name === 'wire_on' ? [255, 60, 40] : [96, 22, 18], core = name === 'wire_on' ? [255, 210, 120] : [130, 40, 30];
          rect(6, 0, 4, S, c); rect(0, 6, S, 4, c); rect(7, 0, 2, S, core); rect(0, 7, S, 2, core); rect(5, 5, 6, 6, c); rect(6, 6, 4, 4, core);
          break;
        }
        case 'switch_side': noise([40, 80, 190], 10); for (let x = 3; x < 14; x += 5) rect(x, 12, 1, 4, [200, 200, 205]); break;
        case 'switch_off': case 'switch_on': {
          const isOn = name === 'switch_on';
          noise([40, 80, 190], 10); rect(2, 4, 12, 8, [25, 25, 28]); rect(isOn ? 8 : 3, 5, 5, 6, [235, 235, 235]);
          px(13, 1, isOn ? [80, 255, 120] : [40, 70, 50]); px(14, 1, isOn ? [80, 255, 120] : [40, 70, 50]);
          break;
        }
        case 'button_off': case 'button_on': {
          const isOn = name === 'button_on';
          noise([30, 30, 34], 6); for (const [x, y] of [[1, 1], [14, 1], [1, 14], [14, 14]]) px(x, y, [200, 200, 205]);
          circle(7.5, 7.5, 5, isOn ? [210, 60, 60] : [70, 70, 76]); circle(7.5, 7.5, 3.5, isOn ? [240, 110, 100] : [100, 100, 108]);
          break;
        }
        case 'led_r_off': ledTile([90, 20, 20], [255, 50, 40], false); break;
        case 'led_r_on': ledTile([90, 20, 20], [255, 50, 40], true); break;
        case 'led_g_off': ledTile([20, 80, 30], [50, 255, 80], false); break;
        case 'led_g_on': ledTile([20, 80, 30], [50, 255, 80], true); break;
        case 'led_b_off': ledTile([20, 35, 95], [60, 120, 255], false); break;
        case 'led_b_on': ledTile([20, 35, 95], [60, 120, 255], true); break;
        case 'esp_side': noise([28, 38, 70], 10); rect(0, 12, S, 4, [20, 20, 22]); for (let x = 1; x < S; x += 2) rect(x, 13, 1, 2, [212, 175, 55]); break;
        case 'esp_off': espBase(false); break;
        case 'esp_on': espBase(true); break;
        case 'not_side': noise([26, 26, 28], 6); for (let x = 1; x < S; x += 3) rect(x, 12, 2, 4, [190, 190, 195]); break;
        case 'not_top': noise([26, 26, 28], 6); circle(7.5, 15, 2, [10, 10, 10]); arrow([235, 235, 235]); break;
        case 'not_top_on': noise([26, 26, 28], 6); circle(7.5, 15, 2, [10, 10, 10]); arrow([120, 255, 140]); break;
        case 'ldr_side': noise([30, 70, 160], 10); for (let x = 3; x < 14; x += 4) rect(x, 13, 1, 3, [212, 175, 55]); break;
        case 'ldr_off': case 'ldr_on': {
          noise([30, 70, 160], 10); circle(7.5, 6.5, 4.5, [200, 120, 50]); circle(7.5, 6.5, 3.5, [230, 200, 140]);
          for (let x = 5; x <= 10; x++) px(x, (x % 2) ? 5 : 8, [150, 60, 30]);
          rect(2, 13, 3, 2, [40, 40, 40]); px(12, 13, name === 'ldr_on' ? [90, 255, 110] : [30, 60, 40]); px(13, 13, name === 'ldr_on' ? [90, 255, 110] : [30, 60, 40]);
          break;
        }
        case 'buzzer_side': noise([24, 24, 26], 6); rect(0, 0, S, 2, [44, 44, 48]); break;
        case 'buzzer_off': case 'buzzer_on':
          noise([24, 24, 26], 6); ring(7.5, 7.5, 6.5, [55, 55, 60]); circle(7.5, 7.5, 1.5, [5, 5, 5]); px(2, 2, [220, 50, 50]); px(3, 2, [220, 50, 50]);
          if (name === 'buzzer_on') { ring(7.5, 7.5, 3.5, [255, 210, 60]); ring(7.5, 7.5, 5.5, [255, 170, 40]); }
          break;
        default: noise([255, 0, 255], 0);
      }
      ctx.putImageData(img, ox, oy);
    });
    return canvas;
  }

  // Small icon (canvas) for a block, for hotbar and inventory.
  function blockIcon(atlas, id, size = 40) {
    const { DEFS, tileFor } = root.Blockcraft;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    const t = tileFor(DEFS[id], 2, DEFS[id].kind === 'load');
    g.drawImage(atlas, (t % ATLAS_COLS) * S, Math.floor(t / ATLAS_COLS) * S, S, S, 0, 0, size, size);
    return c;
  }

  root.BlockcraftTextures = { makeAtlas, blockIcon, S };
})(globalThis);
