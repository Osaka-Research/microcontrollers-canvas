/**
 * Headless circuit-to-SVG renderer for MCC (Microcontrollers Canvas) and AI agents.
 *
 * Renders both verified MCC catalog circuits and arbitrary custom component circuits
 * into standalone, publication-quality SVGs using MCC's real floorplan optimizer,
 * orthogonal Manhattan A* router, IEEE 315 bridge hops / junction dots, netlist
 * extractor, and ERC/DRC engine.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ComponentRegistry = require('../dist/component-registry.js');
const RobotModel = require('../dist/model.js');
const BlockcraftRouting = require('../dist/game/pinout-routing.js');
const BlockcraftEDA = require('../dist/game/pinout-eda.js');

const THEMES = {
  dark: {
    bg: '#192b20',
    gridDot: '#a7d89f',
    gridOpacity: 0.16,
    title: '#edf4e8',
    subtitle: '#9eb59c',
    legendText: '#b0c3ad',
    cardFill: '#233429',
    cardStroke: '#4c6d49',
    cardHeaderFill: '#ffffff',
    cardHeaderOpacity: 0.06,
    badgeBg: '#15221a',
    badgeStroke: '#5d8a59',
    badgeText: '#b8f477',
    glyphBoxFill: '#17251d',
    glyphBoxStroke: '#2f4434',
    glyphStroke: '#84ce76',
    glyphFill: '#2c4433',
    pinTextWired: '#edf4e8',
    pinTextIdle: '#b0c3ad',
    pinTextReserved: '#7f8a7d',
    padIdle: '#84937a',
    wireCasing: '#151e17',
    junctionStroke: '#0f1711',
    netLabelBg: '#0f1812',
    netLabelText: '#edf7e6',
    wireColors: { signal: '#ffca6c', power: '#ff8a7d', ground: '#82cffa' },
    pcbColors: { fcu: '#ff6358', bcu: '#58a6ff', viaFill: '#f2c762', viaHole: '#141d16', viaStroke: '#0e1610' }
  },
  light: {
    bg: '#fbfcf9',
    gridDot: '#94a89a',
    gridOpacity: 0.35,
    title: '#17241c',
    subtitle: '#4d6154',
    legendText: '#33463a',
    cardFill: '#ffffff',
    cardStroke: '#2c4736',
    cardHeaderFill: '#2c4736',
    cardHeaderOpacity: 0.08,
    badgeBg: '#e7f2e7',
    badgeStroke: '#3a6b49',
    badgeText: '#1c4d2c',
    glyphBoxFill: '#f2f6f2',
    glyphBoxStroke: '#cad7cd',
    glyphStroke: '#2c6e42',
    glyphFill: '#dceadd',
    pinTextWired: '#132018',
    pinTextIdle: '#4e6255',
    pinTextReserved: '#9aa89f',
    padIdle: '#9fb0a4',
    wireCasing: '#ffffff',
    junctionStroke: '#ffffff',
    netLabelBg: '#ffffff',
    netLabelText: '#16251c',
    wireColors: { signal: '#c47a00', power: '#c9332b', ground: '#1565a8' },
    pcbColors: { fcu: '#d9382e', bcu: '#1a6fd1', viaFill: '#d9a426', viaHole: '#ffffff', viaStroke: '#2b2412' }
  }
};

const VALID_PIN_KINDS = new Set([
  'output', 'input', 'drive-input', 'power', 'ground',
  'power-input', 'ground-input', 'reserved', 'bidirectional',
  'passive-signal', 'passive-power', 'passive-ground'
]);

function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function fmt(n) {
  return Number(Number(n).toFixed(2));
}

function inferPinKind(pinName, rawKind) {
  if (typeof rawKind === 'string' && VALID_PIN_KINDS.has(rawKind)) return rawKind;
  const k = String(rawKind || '').trim().toLowerCase();
  if (k === 'gnd' || k === 'ground') return 'ground';
  if (k === 'pwr' || k === 'vcc' || k === 'power') return 'power';
  if (k === 'signal' || k === 'io' || k === 'gpio') return 'bidirectional';
  const name = String(pinName || '').trim();
  if (/^(gnd|vss|agnd|dgnd|pgnd|gnd\d*|−|-)$/i.test(name) || /\bgnd\b/i.test(name)) return 'ground';
  if (/^(\+?3\.?3v|3v3|\+?5v|\+?12v|\+?9v|\+?6v|vcc|vdd|vin|vbus|vbat|v\+|vm|vsys|\+)$/i.test(name)) return 'power';
  if (/^(rst|reset|en|enable|cs|ss|mosi|sck|sclk|scl|rx|rxd|trig|in\d*|ain\d*|bin\d*|pwma|pwmb|stby|a\+|anode)$/i.test(name)) return 'input';
  if (/^(tx|txd|miso|echo|out\d*|vout|ao\d*|bo\d*)$/i.test(name)) return 'output';
  return 'bidirectional';
}

function pinRoleFromKind(kind, pinName = '') {
  if (kind === 'ground' || kind === 'ground-input' || kind === 'passive-ground') return 'ground';
  if (kind === 'power' || kind === 'power-input' || kind === 'passive-power') return 'power';
  const name = String(pinName || '');
  if (/^(gnd|vss|agnd|dgnd|pgnd)$/i.test(name)) return 'ground';
  if (/^(\+?3\.?3v|3v3|\+?5v|\+?12v|vcc|vdd|vin|vbus|vbat|v\+)$/i.test(name)) return 'power';
  return 'signal';
}

function sanitizeSlug(value, fallback) {
  const clean = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || fallback;
}

function normalizeCustomDef(comp, index) {
  if (!Array.isArray(comp.pins) || !comp.pins.length) {
    throw new Error(`Custom component ${index} ("${comp.name || comp.type || index}") must include a non-empty "pins" array.`);
  }
  if (comp.pins.length > 80) {
    throw new Error(`Custom component ${index} exceeds 80-pin limit.`);
  }
  const baseName = String(comp.name || comp.label || comp.type || `Part ${index + 1}`).trim().slice(0, 60);
  const typeId = typeof comp.type === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,59}$/.test(comp.type)
    ? comp.type
    : `custom_${sanitizeSlug(baseName, `part_${index + 1}`)}_${index + 1}`;
  const seenIds = new Set();
  const pins = comp.pins.map((raw, pinIdx) => {
    const obj = typeof raw === 'string' ? { name: raw } : (raw || {});
    const name = String(obj.name || obj.id || `P${pinIdx + 1}`).trim().slice(0, 32);
    let pid = sanitizeSlug(obj.id || name, `p${pinIdx + 1}`);
    while (seenIds.has(pid)) pid += `_${pinIdx}`;
    seenIds.add(pid);
    const kind = inferPinKind(name, obj.kind);
    const side = obj.side === 'left' || obj.side === 'right' ? obj.side : undefined;
    return {
      id: pid,
      name,
      kind,
      ...(side ? { side } : {}),
      ...(obj.note ? { note: String(obj.note).slice(0, 120) } : {}),
      ...(obj.optional ? { optional: true } : {})
    };
  });
  return {
    id: typeId,
    name: baseName,
    label: String(comp.label || baseName).trim().slice(0, 40),
    subtitle: typeof comp.subtitle === 'string' ? comp.subtitle.trim().slice(0, 60) : '',
    category: String(comp.category || 'Custom').trim().slice(0, 40),
    renderer: 'generic',
    enabled: true,
    custom: true,
    pins
  };
}

function resolvePinIndex(pins, ref, contextLabel) {
  if (Number.isInteger(ref)) {
    if (ref < 0 || ref >= pins.length) {
      throw new Error(`${contextLabel}: pin index ${ref} out of range (0..${pins.length - 1}).`);
    }
    return ref;
  }
  if (typeof ref === 'string' && ref.trim()) {
    const needle = ref.trim().toLowerCase();
    const exact = pins.findIndex(p =>
      String(p.name || '').toLowerCase() === needle ||
      String(p.id || '').toLowerCase() === needle
    );
    if (exact >= 0) return exact;
    const stripped = needle.replace(/[^a-z0-9]+/g, '');
    const fuzzy = pins.findIndex(p =>
      String(p.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '') === stripped ||
      String(p.id || '').toLowerCase().replace(/[^a-z0-9]+/g, '') === stripped
    );
    if (fuzzy >= 0) return fuzzy;
    throw new Error(
      `${contextLabel}: pin "${ref}" not found. Available pins: ${pins.map((p, i) => `${i}:${p.name}`).join(', ')}`
    );
  }
  throw new Error(`${contextLabel}: pin reference must be an integer index or pin name string.`);
}

function resolveNodeIndex(nodes, ref, contextLabel) {
  if (Number.isInteger(ref)) {
    if (ref < 0 || ref >= nodes.length) {
      throw new Error(`${contextLabel}: component index ${ref} out of range (0..${nodes.length - 1}).`);
    }
    return ref;
  }
  if (typeof ref === 'string' && ref.trim()) {
    const idx = nodes.findIndex(n => n.id === ref.trim());
    if (idx >= 0) return idx;
    throw new Error(`${contextLabel}: component id "${ref}" not found. Available IDs: ${nodes.map(n => n.id).join(', ')}`);
  }
  throw new Error(`${contextLabel}: component reference must be an integer index or component id string.`);
}

function buildRenderContext({ project, components, wires, name, catalog = [], validate = true }) {
  const catalogList = catalog.filter(d => d && typeof d.id === 'string' && d.id !== 'board' && Array.isArray(d.pins));
  ComponentRegistry.replace(catalogList);
  const catalogMap = new Map(catalogList.map(d => [d.id, d]));
  const customDefs = new Map();

  let resolvedProject = null;
  let hasCustomParts = false;

  if (project && Array.isArray(project.nodes) && Array.isArray(project.wires)) {
    resolvedProject = {
      name: String(name || project.name || 'Circuit Diagram').trim().slice(0, 80) || 'Circuit Diagram',
      boards: Array.isArray(project.boards) ? project.boards : [],
      nodes: project.nodes.map((n, idx) => {
        if (!catalogMap.has(n.type) && Array.isArray(n.pins) && n.pins.length) {
          const def = normalizeCustomDef({ ...n, type: n.type || `custom_${idx + 1}` }, idx);
          customDefs.set(def.id, def);
          hasCustomParts = true;
          return { ...n, type: def.id };
        }
        return { ...n };
      }),
      wires: project.wires.map(w => ({ ...w }))
    };
  } else if (Array.isArray(components)) {
    if (!components.length) throw new Error('At least one component is required to render an SVG.');
    if (components.length > 150) throw new Error('Circuit exceeds 150-component limit.');
    const rawWires = Array.isArray(wires) ? wires : [];
    if (rawWires.length > 600) throw new Error('Circuit exceeds 600-wire limit.');

    const nodes = [];
    for (let i = 0; i < components.length; i++) {
      const c = components[i];
      if (!c || typeof c !== 'object') throw new Error(`Component ${i} must be an object.`);
      const catalogDef = typeof c.type === 'string' ? catalogMap.get(c.type) : null;
      let def;
      if (catalogDef && catalogDef.enabled !== false && !Array.isArray(c.pins)) {
        def = catalogDef;
      } else if (Array.isArray(c.pins) && c.pins.length) {
        def = normalizeCustomDef(c, i);
        customDefs.set(def.id, def);
        hasCustomParts = true;
      } else {
        throw new Error(
          `Unknown component "${c.type || c.name || i}". Use mcc_search_parts for catalog IDs, ` +
          `or provide an inline "pins" array (e.g. pins: [{ name: "VCC", kind: "power-input" }, { name: "GND", kind: "ground" }, { name: "SDA" }]) to draw any custom part.`
        );
      }

      let pack = typeof c.pack === 'string' ? c.pack : '';
      if (Array.isArray(def.variants) && def.variants.length) {
        if (!pack) pack = def.variants[0].id;
        if (!def.variants.some(v => v.id === pack)) {
          throw new Error(`Invalid variant "${pack}" for ${def.id}. Valid: ${def.variants.map(v => v.id).join(', ')}`);
        }
      }

      const nodeId = typeof c.id === 'string' && /^[\w-]{1,80}$/.test(c.id) ? c.id : `n${i + 1}`;
      const node = {
        id: nodeId,
        type: def.id,
        ...(def.variants?.length ? { pack } : {}),
        ...(Number.isFinite(c.x) ? { x: Math.round(c.x) } : {}),
        ...(Number.isFinite(c.y) ? { y: Math.round(c.y) } : {}),
        ...(Number.isFinite(c.ohms) ? { ohms: c.ohms } : {}),
        ...(Number.isFinite(c.value) ? { value: Math.max(0, Math.min(1, c.value)) } : {}),
        ...(typeof c.label === 'string' && c.label.trim() ? { _customLabel: c.label.trim().slice(0, 48) } : {}),
        ...(Array.isArray(c.pinDirections) ? {
          pinDirections: def.pins.map((p, idx) => {
            const ov = c.pinDirections.find(d => d && d.pin === idx);
            return ov && ['input', 'output'].includes(ov.direction) ? ov.direction : p.kind;
          })
        } : {})
      };
      nodes.push(node);
    }

    const tempProject = {
      name: String(name || 'Circuit Diagram').trim().slice(0, 80) || 'Circuit Diagram',
      boards: [],
      nodes,
      wires: []
    };

    const getPinsForNode = node => {
      const custom = customDefs.get(node.type);
      if (custom) return custom.pins;
      return RobotModel.pins(tempProject, node);
    };

    for (let i = 0; i < rawWires.length; i++) {
      const w = rawWires[i];
      if (!w || typeof w !== 'object') throw new Error(`Wire ${i} must be an object.`);
      const aCompRef = w.aComponent !== undefined ? w.aComponent : w.from;
      const bCompRef = w.bComponent !== undefined ? w.bComponent : w.to;
      const aPinRef = w.aPin !== undefined ? w.aPin : (w.fromPin !== undefined ? w.fromPin : w.pin);
      const bPinRef = w.bPin !== undefined ? w.bPin : (w.toPin !== undefined ? w.toPin : 0);

      const aIdx = resolveNodeIndex(nodes, aCompRef, `Wire ${i} (from)`);
      const bIdx = resolveNodeIndex(nodes, bCompRef, `Wire ${i} (to)`);
      const aNode = nodes[aIdx];
      const bNode = nodes[bIdx];
      const aPins = getPinsForNode(aNode);
      const bPins = getPinsForNode(bNode);
      const aPin = resolvePinIndex(aPins, aPinRef, `Wire ${i} (${aNode.id})`);
      const bPin = resolvePinIndex(bPins, bPinRef, `Wire ${i} (${bNode.id})`);

      const wireColor = typeof w.color === 'string' && /^#[0-9a-f]{3,6}$/i.test(w.color.trim())
        ? w.color.trim()
        : undefined;
      const wireLabel = typeof w.label === 'string' && w.label.trim() ? w.label.trim().slice(0, 24) : undefined;

      if (!hasCustomParts && validate) {
        const built = RobotModel.connection(
          tempProject,
          { id: aNode.id, pin: aPin },
          { id: bNode.id, pin: bPin }
        );
        if (!built) {
          throw new Error(
            `Wire ${i} rejected by RobotModel: ${aNode.type}[${aPin}:${aPins[aPin]?.name || '?'} (${aPins[aPin]?.kind || '?'})] <-> ` +
            `${bNode.type}[${bPin}:${bPins[bPin]?.name || '?'} (${bPins[bPin]?.kind || '?'})]`
          );
        }
        const key = RobotModel.attachmentKey(tempProject, built);
        if (!tempProject.wires.some(ex => RobotModel.attachmentKey(tempProject, ex) === key)) {
          tempProject.wires.push({
            ...built,
            ...(wireColor ? { _color: wireColor } : {}),
            ...(wireLabel ? { _label: wireLabel } : {})
          });
        }
      } else {
        tempProject.wires.push({
          from: aNode.id,
          pin: aPin,
          to: bNode.id,
          toPin: bPin,
          ...(wireColor ? { _color: wireColor } : {}),
          ...(wireLabel ? { _label: wireLabel } : {})
        });
      }
    }

    resolvedProject = tempProject;
  } else {
    throw new Error('Provide either "projectId", "project", or "components" and "wires".');
  }

  const registry = {
    get(id) {
      return customDefs.get(id) || catalogMap.get(id) || ComponentRegistry.get(id) || null;
    }
  };

  const model = {
    pins(proj, node) {
      const custom = customDefs.get(node?.type);
      if (custom) return custom.pins;
      return RobotModel.pins(proj, node);
    },
    wireRole(proj, w) {
      const aNode = proj.nodes.find(n => n.id === w.from);
      const bNode = proj.nodes.find(n => n.id === w.to);
      if (!customDefs.has(aNode?.type) && !customDefs.has(bNode?.type)) {
        try {
          return RobotModel.wireRole(proj, w);
        } catch { /* fall through */ }
      }
      const aPin = aNode ? this.pins(proj, aNode)[w.pin] : null;
      const bPin = bNode ? this.pins(proj, bNode)[w.toPin ?? 0] : null;
      const ra = aPin ? pinRoleFromKind(aPin.kind, aPin.name) : 'signal';
      const rb = bPin ? pinRoleFromKind(bPin.kind, bPin.name) : 'signal';
      if (ra === 'ground' || rb === 'ground') return 'ground';
      if (ra === 'power' || rb === 'power') return 'power';
      return 'signal';
    },
    diagnostics(proj) {
      if (hasCustomParts) return [];
      try {
        return RobotModel.diagnostics(proj);
      } catch {
        return [];
      }
    }
  };

  return { project: resolvedProject, registry, model, hasCustomParts, customDefs };
}

function choosePinSides(pins, bank) {
  const n = pins.length;
  const hasExplicitSide = pins.some(p => p.side === 'left' || p.side === 'right');
  if (hasExplicitSide) {
    return pins.map((p, i) => {
      if (p.side === 'left') return 0;
      if (p.side === 'right') return 1;
      return i >= Math.ceil(n / 2) ? 1 : 0;
    });
  }
  const hasExplicitX = pins.every(p => Number.isFinite(p.x));
  if (hasExplicitX && n >= 2) {
    const leftCount = pins.filter(p => p.x < 0.5).length;
    const rightCount = n - leftCount;
    if (leftCount > 0 && rightCount > 0) {
      return pins.map(p => (p.x >= 0.5 ? 1 : 0));
    }
  }
  // Small peripherals face inward toward the center bank so wires don't wrap around cards.
  if (n <= 4 && bank === 0) return pins.map(() => 1);
  if (n <= 4 && bank === 2) return pins.map(() => 0);
  const split = Math.ceil(n / 2);
  return pins.map((_, i) => (i < split ? 0 : 1));
}

function formatSubtitle(node, def) {
  if (node.type === 'resistor' && Number.isFinite(node.ohms)) {
    return node.ohms >= 1000 ? `${+(node.ohms / 1000).toFixed(2)} kΩ` : `${node.ohms} Ω`;
  }
  if (node.pack && Array.isArray(def?.variants)) {
    const v = def.variants.find(item => item.id === node.pack);
    if (v?.voltage) return v.voltage;
    if (v?.name) return v.name.slice(0, 26);
  }
  if (def?.subtitle) return String(def.subtitle).slice(0, 28);
  return '';
}

function renderComponentGlyph(cx, cy, def, theme) {
  const text = `${def?.id || ''} ${def?.name || ''} ${def?.category || ''}`.toLowerCase();
  const s = theme.glyphStroke;
  const f = theme.glyphFill;

  if (def?.id === 'resistor' || /\bresistor\b/.test(text)) {
    return (
      `<path d="M ${fmt(cx - 18)} ${fmt(cy)} H ${fmt(cx - 12)} L ${fmt(cx - 9)} ${fmt(cy - 6)} L ${fmt(cx - 4)} ${fmt(cy + 6)} ` +
      `L ${fmt(cx + 1)} ${fmt(cy - 6)} L ${fmt(cx + 6)} ${fmt(cy + 6)} L ${fmt(cx + 10)} ${fmt(cy - 6)} L ${fmt(cx + 13)} ${fmt(cy)} H ${fmt(cx + 18)}" ` +
      `fill="none" stroke="${s}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
    );
  }
  if (/\bled\b|diode|neopixel/.test(text)) {
    return (
      `<polygon points="${fmt(cx - 9)},${fmt(cy - 8)} ${fmt(cx + 5)},${fmt(cy)} ${fmt(cx - 9)},${fmt(cy + 8)}" fill="${f}" stroke="${s}" stroke-width="1.8"/>` +
      `<line x1="${fmt(cx + 6)}" y1="${fmt(cy - 8)}" x2="${fmt(cx + 6)}" y2="${fmt(cy + 8)}" stroke="${s}" stroke-width="2" stroke-linecap="round"/>` +
      `<path d="M ${fmt(cx + 9)} ${fmt(cy - 7)} L ${fmt(cx + 15)} ${fmt(cy - 13)} M ${fmt(cx + 11)} ${fmt(cy - 2)} L ${fmt(cx + 17)} ${fmt(cy - 8)}" stroke="${s}" stroke-width="1.5" stroke-linecap="round"/>`
    );
  }
  if (/\bbattery\b|power supply|lipo|cell/.test(text)) {
    return (
      `<line x1="${fmt(cx - 14)}" y1="${fmt(cy)}" x2="${fmt(cx - 6)}" y2="${fmt(cy)}" stroke="${s}" stroke-width="1.8"/>` +
      `<line x1="${fmt(cx - 6)}" y1="${fmt(cy - 10)}" x2="${fmt(cx - 6)}" y2="${fmt(cy + 10)}" stroke="${s}" stroke-width="2.2"/>` +
      `<line x1="${fmt(cx)}" y1="${fmt(cy - 5)}" x2="${fmt(cx)}" y2="${fmt(cy + 5)}" stroke="${s}" stroke-width="2.2"/>` +
      `<line x1="${fmt(cx + 6)}" y1="${fmt(cy - 10)}" x2="${fmt(cx + 6)}" y2="${fmt(cy + 10)}" stroke="${s}" stroke-width="2.2"/>` +
      `<line x1="${fmt(cx + 6)}" y1="${fmt(cy)}" x2="${fmt(cx + 14)}" y2="${fmt(cy)}" stroke="${s}" stroke-width="1.8"/>`
    );
  }
  if (/\bmotor\b|servo|gearmotor|fan/.test(text)) {
    return (
      `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="12" fill="${f}" stroke="${s}" stroke-width="1.8"/>` +
      `<text x="${fmt(cx)}" y="${fmt(cy + 4)}" text-anchor="middle" fill="${s}" font-family="ui-monospace, Consolas, monospace" font-size="11" font-weight="700">M</text>`
    );
  }
  if (/\bbutton\b|switch/.test(text)) {
    return (
      `<circle cx="${fmt(cx - 9)}" cy="${fmt(cy + 2)}" r="2.6" fill="${s}"/>` +
      `<circle cx="${fmt(cx + 9)}" cy="${fmt(cy + 2)}" r="2.6" fill="${s}"/>` +
      `<line x1="${fmt(cx - 7)}" y1="${fmt(cy + 1)}" x2="${fmt(cx + 8)}" y2="${fmt(cy - 6)}" stroke="${s}" stroke-width="2" stroke-linecap="round"/>`
    );
  }
  // Default IC / microcontroller package glyph
  return (
    `<rect x="${fmt(cx - 13)}" y="${fmt(cy - 11)}" width="26" height="22" rx="3" fill="${f}" stroke="${s}" stroke-width="1.8"/>` +
    `<circle cx="${fmt(cx - 8)}" cy="${fmt(cy - 6)}" r="1.8" fill="${s}"/>` +
    `<path d="M ${fmt(cx - 17)} ${fmt(cy - 5)} H ${fmt(cx - 13)} M ${fmt(cx - 17)} ${fmt(cy)} H ${fmt(cx - 13)} M ${fmt(cx - 17)} ${fmt(cy + 5)} H ${fmt(cx - 13)} ` +
    `M ${fmt(cx + 13)} ${fmt(cy - 5)} H ${fmt(cx + 17)} M ${fmt(cx + 13)} ${fmt(cy)} H ${fmt(cx + 17)} M ${fmt(cx + 13)} ${fmt(cy + 5)} H ${fmt(cx + 17)}" ` +
    `stroke="${s}" stroke-width="1.5" stroke-linecap="round"/>`
  );
}

function simplifyPoints(pts) {
  const out = [];
  for (const pt of pts) {
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const prev = out[out.length - 1];
    if (prev && Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 0.4) continue;
    out.push([pt[0], pt[1]]);
    while (out.length >= 3) {
      const a = out[out.length - 3];
      const b = out[out.length - 2];
      const c = out[out.length - 1];
      const sameX = Math.abs(a[0] - b[0]) < 0.4 && Math.abs(b[0] - c[0]) < 0.4;
      const sameY = Math.abs(a[1] - b[1]) < 0.4 && Math.abs(b[1] - c[1]) < 0.4;
      if (sameX || sameY) {
        out.splice(out.length - 2, 1);
      } else {
        break;
      }
    }
  }
  return out;
}

function svgRoundedPath(pts, hops = null) {
  if (!pts || pts.length < 2) return '';
  let d = `M ${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  const emitSegmentHops = segIdx => {
    const list = hops?.get(segIdx);
    if (!list || !list.length) return;
    const a0 = pts[segIdx], a1 = pts[segIdx + 1];
    const ltr = a1[0] >= a0[0];
    for (const hop of list) {
      const entryX = ltr ? hop.x - hop.r : hop.x + hop.r;
      const exitX = ltr ? hop.x + hop.r : hop.x - hop.r;
      d += ` L ${fmt(entryX)} ${fmt(hop.y)} A ${fmt(hop.r)} ${fmt(hop.r)} 0 0 ${ltr ? 1 : 0} ${fmt(exitX)} ${fmt(hop.y)}`;
    }
  };
  for (let i = 1; i < pts.length - 1; i++) {
    emitSegmentHops(i - 1);
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const dx1 = prev[0] - curr[0];
    const dy1 = prev[1] - curr[1];
    const dx2 = next[0] - curr[0];
    const dy2 = next[1] - curr[1];
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const r = Math.min(4, len1 * 0.35, len2 * 0.35);
    if (r < 1) {
      d += ` L ${fmt(curr[0])} ${fmt(curr[1])}`;
    } else {
      d += ` L ${fmt(curr[0] + (dx1 / len1) * r)} ${fmt(curr[1] + (dy1 / len1) * r)}`;
      d += ` Q ${fmt(curr[0])} ${fmt(curr[1])} ${fmt(curr[0] + (dx2 / len2) * r)} ${fmt(curr[1] + (dy2 / len2) * r)}`;
    }
  }
  emitSegmentHops(pts.length - 2);
  const last = pts[pts.length - 1];
  d += ` L ${fmt(last[0])} ${fmt(last[1])}`;
  return d;
}

function fallbackOrthogonalRoute(startPad, startStub, endStub, endPad, channelY) {
  if (Math.abs(startStub[1] - endStub[1]) < 1) {
    return simplifyPoints([startPad, startStub, endStub, endPad]);
  }
  return simplifyPoints([
    startPad,
    startStub,
    [startStub[0], channelY],
    [endStub[0], channelY],
    endStub,
    endPad
  ]);
}

function renderCircuitSvg({
  project,
  components,
  wires,
  name,
  catalog = [],
  view = 'schematic',
  theme: themeName = 'dark',
  showNetLabels = true,
  powerFlags = false,
  showRefDesignators = true,
  validate = true
}) {
  const resolvedView = view === 'pcb' ? 'pcb' : 'schematic';
  const resolvedThemeName = themeName === 'light' ? 'light' : 'dark';
  const theme = THEMES[resolvedThemeName];

  const ctx = buildRenderContext({ project, components, wires, name, catalog, validate });
  const proj = ctx.project;
  const { registry, model, hasCustomParts } = ctx;

  const { refs, nets, wireNetMap } = BlockcraftEDA.extractNetlist(proj, registry, model);
  const erc = BlockcraftEDA.runErcDrc(proj, registry, model);
  const floorplan = BlockcraftEDA.computeOptimalFloorplan(proj, registry, model);

  // Measure each component card deterministically without a DOM.
  const HEADER_H = 34;
  const BODY_PAD_Y = 12;
  const PIN_ROW_H = 22;
  const PAD_W = 8;
  const PAD_H = 8;
  const CHAR_W = 6.5;

  const cardsById = new Map();
  const bankLists = [[], [], []];

  const orderedNodes = floorplan.order.length === proj.nodes.length
    ? floorplan.order.map(id => proj.nodes.find(n => n.id === id)).filter(Boolean)
    : proj.nodes.slice();

  for (const node of orderedNodes) {
    const def = registry.get(node.type);
    const pins = model.pins(proj, node);
    const bank = floorplan.banks.get(node.id) ?? 1;
    const sides = choosePinSides(pins, bank);
    const ref = refs.get(node.id) || node.id;
    const displayTitle = node._customLabel || def?.label || def?.name || node.type;
    const subtitle = formatSubtitle(node, def);

    const leftPins = [];
    const rightPins = [];
    pins.forEach((pin, idx) => {
      const entry = { pin, idx, side: sides[idx] };
      if (sides[idx] === 1) rightPins.push(entry);
      else leftPins.push(entry);
    });

    const rows = Math.max(leftPins.length, rightPins.length, 2);
    const leftTextW = leftPins.length
      ? Math.max(...leftPins.map(p => String(p.pin.name || '').length)) * CHAR_W + 20
      : 12;
    const rightTextW = rightPins.length
      ? Math.max(...rightPins.map(p => String(p.pin.name || '').length)) * CHAR_W + 20
      : 12;
    const glyphW = 58;
    const refBadgeW = showRefDesignators ? (ref.length * 6.8 + 18) : 0;
    const titleMinW = displayTitle.length * 7.2 + refBadgeW + 28;
    const subMinW = subtitle ? subtitle.length * 6.0 + 28 : 0;
    const w = Math.ceil(Math.max(164, leftTextW + glyphW + rightTextW, titleMinW, subMinW));
    const headerH = subtitle ? HEADER_H + 11 : HEADER_H;
    const h = headerH + BODY_PAD_Y * 2 + rows * PIN_ROW_H;

    const card = {
      node,
      def,
      ref,
      displayTitle,
      subtitle,
      bank,
      pins,
      leftPins,
      rightPins,
      leftTextW,
      rightTextW,
      headerH,
      w,
      h,
      x: 0,
      y: 0,
      pinCoords: new Map()
    };
    cardsById.set(node.id, card);
    bankLists[bank].push(card);
  }

  // Place banks horizontally with wide routing gutters, vertically centered per bank.
  const GAP_Y = 44;
  const GUTTER_X = Math.max(110, Math.min(200, 96 + (proj.wires.length * 4)));
  const MARGIN_X = 76;
  const TOP_Y = 84;

  const bankWidths = bankLists.map(list => (list.length ? Math.max(...list.map(c => c.w)) : 0));
  const bankHeights = bankLists.map(list =>
    list.length ? list.reduce((sum, c) => sum + c.h, 0) + (list.length - 1) * GAP_Y : 0
  );
  const maxBankH = Math.max(...bankHeights, 160);

  let cursorX = MARGIN_X;
  for (let b = 0; b < 3; b++) {
    const list = bankLists[b];
    if (!list.length) continue;
    const colW = bankWidths[b];
    let cursorY = TOP_Y + Math.round((maxBankH - bankHeights[b]) / 2);
    for (const card of list) {
      card.x = cursorX + Math.round((colW - card.w) / 2);
      card.y = cursorY;
      cursorY += card.h + GAP_Y;
    }
    cursorX += colW + GUTTER_X;
  }

  // Compute exact pad & stub positions for every pin.
  for (const card of cardsById.values()) {
    const bodyTop = card.y + card.headerH + BODY_PAD_Y;
    const leftStepY = card.leftPins.length
      ? (card.h - card.headerH - BODY_PAD_Y * 2) / Math.max(card.leftPins.length, 1)
      : PIN_ROW_H;
    const rightStepY = card.rightPins.length
      ? (card.h - card.headerH - BODY_PAD_Y * 2) / Math.max(card.rightPins.length, 1)
      : PIN_ROW_H;

    card.leftPins.forEach((entry, row) => {
      const py = bodyTop + row * leftStepY + leftStepY / 2;
      card.pinCoords.set(entry.idx, {
        padX: card.x - PAD_W / 2,
        padY: py - PAD_H / 2,
        anchorX: card.x,
        anchorY: py,
        side: 0,
        pin: entry.pin
      });
    });
    card.rightPins.forEach((entry, row) => {
      const py = bodyTop + row * rightStepY + rightStepY / 2;
      card.pinCoords.set(entry.idx, {
        padX: card.x + card.w - PAD_W / 2,
        padY: py - PAD_H / 2,
        anchorX: card.x + card.w,
        anchorY: py,
        side: 1,
        pin: entry.pin
      });
    });
  }

  // Build routing workspace and orthogonal Manhattan A* router around all card obstacles.
  const allCards = [...cardsById.values()];
  const sceneMaxX = Math.max(...allCards.map(c => c.x + c.w)) + MARGIN_X;
  const sceneMaxY = Math.max(...allCards.map(c => c.y + c.h)) + 90;
  const obstacles = allCards.map(c => ({
    left: c.x - 6,
    right: c.x + c.w + 6,
    top: c.y - 6,
    bottom: c.y + c.h + 6
  }));

  const route = BlockcraftRouting.createFreeRouter(sceneMaxX, sceneMaxY, obstacles);
  const STUB_LEN = 16;

  const wiredPins = new Set();
  const visibleEntries = [];
  const powerFlagList = [];
  const seenFlags = new Set();
  let fallbackChannel = TOP_Y - 24;

  proj.wires.forEach((wire, wIdx) => {
    const fromCard = cardsById.get(wire.from);
    const toCard = cardsById.get(wire.to);
    if (!fromCard || !toCard) return;
    const fromPinIdx = Number(wire.pin);
    const toPinIdx = Number(wire.toPin ?? 0);
    const fromPt = fromCard.pinCoords.get(fromPinIdx);
    const toPt = toCard.pinCoords.get(toPinIdx);
    if (!fromPt || !toPt) return;

    wiredPins.add(`${wire.from}:${fromPinIdx}`);
    wiredPins.add(`${wire.to}:${toPinIdx}`);

    const role = model.wireRole(proj, wire);
    const net = wireNetMap.get(wIdx) || null;
    const color = wire._color || theme.wireColors[role] || theme.wireColors.signal;
    const labelText = wire._label || net?.name || '';

    if (powerFlags && (role === 'ground' || role === 'power')) {
      const flagLabel = labelText || (role === 'ground' ? 'GND' : '+V');
      for (const [nid, pidx, pt] of [[wire.from, fromPinIdx, fromPt], [wire.to, toPinIdx, toPt]]) {
        const key = `${nid}:${pidx}`;
        if (seenFlags.has(key)) continue;
        seenFlags.add(key);
        powerFlagList.push({
          x: pt.anchorX,
          y: pt.anchorY,
          side: pt.side,
          label: flagLabel,
          role,
          color
        });
      }
      return;
    }

    const startStub = {
      x: fromPt.anchorX + (fromPt.side === 1 ? STUB_LEN : -STUB_LEN),
      y: fromPt.anchorY,
      side: fromPt.side
    };
    const endStub = {
      x: toPt.anchorX + (toPt.side === 1 ? STUB_LEN : -STUB_LEN),
      y: toPt.anchorY,
      side: toPt.side
    };

    const routed = route(startStub, endStub);
    let pts;
    if (routed && routed.length >= 1) {
      pts = simplifyPoints([
        [fromPt.anchorX, fromPt.anchorY],
        [startStub.x, startStub.y],
        ...routed,
        [endStub.x, endStub.y],
        [toPt.anchorX, toPt.anchorY]
      ]);
    } else {
      fallbackChannel -= 10;
      pts = fallbackOrthogonalRoute(
        [fromPt.anchorX, fromPt.anchorY],
        [startStub.x, startStub.y],
        [endStub.x, endStub.y],
        [toPt.anchorX, toPt.anchorY],
        fallbackChannel
      );
    }

    const routeTitle = `${fromCard.ref}.${fromPt.pin.name} → ${toCard.ref}.${toPt.pin.name}${labelText ? ` (${labelText})` : ''}`;
    visibleEntries.push({
      wire,
      net,
      role,
      color,
      labelText,
      routeTitle,
      points: pts,
      hops: null
    });
  });

  // IEEE 315 bridge hops + same-net junction dots.
  let junctions = [];
  if (visibleEntries.length) {
    const topoInput = visibleEntries.map((entry, idx) => ({
      points: entry.points,
      netId: entry.net?.id ?? (`u${idx}`),
      color: entry.color
    }));
    const topo = BlockcraftRouting.computeSchematicTopology(topoInput);
    visibleEntries.forEach((entry, idx) => { entry.hops = topo.hopsByWire[idx]; });
    junctions = topo.junctions;
  }

  // Non-overlapping net labels along each wire's longest clear segment.
  const netLabels = [];
  if (showNetLabels && visibleEntries.length) {
    const overlapsCard = (x, y, halfW) => allCards.some(c =>
      x + halfW > c.x - 4 && x - halfW < c.x + c.w + 4 && y + 9 > c.y - 4 && y - 9 < c.y + c.h + 4
    );
    for (const entry of visibleEntries) {
      const text = entry.labelText;
      if (!text) continue;
      const halfW = Math.max(14, text.length * 3.2 + 6);
      const pts = entry.points;
      let best = null;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 36) continue;
        const mx = (a[0] + b[0]) / 2;
        const my = (a[1] + b[1]) / 2;
        if (overlapsCard(mx, my, halfW)) continue;
        const isHoriz = Math.abs(a[1] - b[1]) < 1;
        const hopPenalty = entry.hops?.get(i)?.length ? -24 : 0;
        const score = len + (isHoriz ? 18 : 0) + hopPenalty;
        if (!best || score > best.score) best = { score, x: mx, y: my };
      }
      if (!best) continue;
      if (netLabels.some(p => Math.abs(p.x - best.x) < (halfW + p.halfW + 6) && Math.abs(p.y - best.y) < 16)) {
        continue;
      }
      netLabels.push({ x: best.x, y: best.y, halfW, text, color: entry.color });
    }
  }

  // Compute tight viewBox covering all cards, wires, power flags, and labels.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const include = (x, y) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const c of allCards) {
    include(c.x - PAD_W, c.y);
    include(c.x + c.w + PAD_W, c.y + c.h);
  }
  for (const e of visibleEntries) {
    for (const pt of e.points) include(pt[0], pt[1]);
  }
  for (const f of powerFlagList) {
    const dir = f.side ? 1 : -1;
    include(f.x + dir * (28 + f.label.length * 6), f.y - 16);
    include(f.x, f.y + 20);
  }
  for (const lbl of netLabels) {
    include(lbl.x - lbl.halfW, lbl.y - 10);
    include(lbl.x + lbl.halfW, lbl.y + 10);
  }

  const PAD = 36;
  const TOP_BAR_H = 44;
  const title = proj.name || 'Circuit Diagram';
  const legendReservedW = resolvedView === 'pcb' ? 250 : 210;
  const minTitleBarW = Math.ceil(title.length * 8.6 + legendReservedW + 64);
  const vx = Math.floor(minX - PAD);
  const vy = Math.floor(minY - PAD - TOP_BAR_H);
  const vw = Math.max(460, minTitleBarW, Math.ceil((maxX - minX) + PAD * 2));
  const vh = Math.max(240, Math.ceil((maxY - minY) + PAD * 2 + TOP_BAR_H));

  // Render cards SVG
  const cardParts = [];
  for (const card of allCards) {
    const parts = [];
    parts.push(`<g class="block" data-node="${escapeXml(card.node.id)}" data-ref="${escapeXml(card.ref)}">`);
    parts.push(
      `<rect x="${fmt(card.x)}" y="${fmt(card.y)}" width="${fmt(card.w)}" height="${fmt(card.h)}" ` +
      `rx="7" fill="${theme.cardFill}" stroke="${theme.cardStroke}" stroke-width="1.6"/>`
    );
    parts.push(
      `<path d="M ${fmt(card.x + 7)} ${fmt(card.y)} H ${fmt(card.x + card.w - 7)} ` +
      `Q ${fmt(card.x + card.w)} ${fmt(card.y)} ${fmt(card.x + card.w)} ${fmt(card.y + 7)} ` +
      `V ${fmt(card.y + card.headerH)} H ${fmt(card.x)} V ${fmt(card.y + 7)} ` +
      `Q ${fmt(card.x)} ${fmt(card.y)} ${fmt(card.x + 7)} ${fmt(card.y)} Z" ` +
      `fill="${theme.cardHeaderFill}" fill-opacity="${theme.cardHeaderOpacity}"/>`
    );

    if (showRefDesignators) {
      const bw = Math.max(24, card.ref.length * 6.8 + 10);
      parts.push(
        `<rect x="${fmt(card.x + 8)}" y="${fmt(card.y + 7)}" width="${fmt(bw)}" height="17" rx="4" ` +
        `fill="${theme.badgeBg}" stroke="${theme.badgeStroke}" stroke-width="1"/>` +
        `<text x="${fmt(card.x + 8 + bw / 2)}" y="${fmt(card.y + 19)}" text-anchor="middle" ` +
        `fill="${theme.badgeText}" font-family="ui-monospace, Consolas, monospace" font-size="10" font-weight="700">${escapeXml(card.ref)}</text>`
      );
      const titleX = card.x + 14 + bw;
      parts.push(
        `<text x="${fmt(titleX)}" y="${fmt(card.y + 20)}" text-anchor="start" ` +
        `fill="${theme.title}" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700">${escapeXml(card.displayTitle)}</text>`
      );
    } else {
      parts.push(
        `<text x="${fmt(card.x + card.w / 2)}" y="${fmt(card.y + 20)}" text-anchor="middle" ` +
        `fill="${theme.title}" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700">${escapeXml(card.displayTitle)}</text>`
      );
    }

    if (card.subtitle) {
      parts.push(
        `<text x="${fmt(card.x + 10)}" y="${fmt(card.y + card.headerH - 5)}" text-anchor="start" ` +
        `fill="${theme.subtitle}" font-family="ui-monospace, Consolas, monospace" font-size="9.5">${escapeXml(card.subtitle)}</text>`
      );
    }

    // Center schematic glyph box inside the clear space between left & right pin labels
    const glyphSize = 42;
    const freeLeft = card.x + card.leftTextW;
    const freeRight = card.x + card.w - card.rightTextW;
    const gcx = (freeLeft + freeRight) / 2;
    const gcy = card.y + card.headerH + (card.h - card.headerH) / 2;
    parts.push(
      `<rect x="${fmt(gcx - glyphSize / 2)}" y="${fmt(gcy - glyphSize / 2)}" width="${glyphSize}" height="${glyphSize}" rx="5" ` +
      `fill="${theme.glyphBoxFill}" stroke="${theme.glyphBoxStroke}" stroke-width="1"/>`
    );
    parts.push(renderComponentGlyph(gcx, gcy, card.def, theme));

    // Pins & labels
    card.pins.forEach((pin, idx) => {
      const pt = card.pinCoords.get(idx);
      if (!pt) return;
      const isWired = wiredPins.has(`${card.node.id}:${idx}`);
      const role = pinRoleFromKind(pin.kind, pin.name);
      const padColor = isWired ? (theme.wireColors[role] || theme.wireColors.signal) : theme.padIdle;
      const textColor = pin.kind === 'reserved'
        ? theme.pinTextReserved
        : (isWired ? theme.pinTextWired : theme.pinTextIdle);

      parts.push(
        `<rect x="${fmt(pt.padX)}" y="${fmt(pt.padY)}" width="${PAD_W}" height="${PAD_H}" rx="1.5" ` +
        `fill="${padColor}" stroke="${theme.wireCasing}" stroke-width="0.9"/>`
      );
      const isRight = pt.side === 1;
      const tx = isRight ? pt.padX - 5 : pt.padX + PAD_W + 5;
      const ty = pt.anchorY + 3.5;
      parts.push(
        `<text x="${fmt(tx)}" y="${fmt(ty)}" text-anchor="${isRight ? 'end' : 'start'}" ` +
        `fill="${textColor}" font-family="ui-monospace, Consolas, monospace" font-size="10.5"` +
        `${isWired ? ' font-weight="600"' : ''}>${escapeXml(pin.name)}</text>`
      );
    });

    parts.push('</g>');
    cardParts.push(parts.join(''));
  }

  // Render wires SVG
  const wireParts = [];
  for (const entry of visibleEntries) {
    const pts = entry.points;
    if (resolvedView === 'pcb') {
      const segs = [];
      const vias = [];
      let prevOrient = null;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
        if (dx < 0.25 && dy < 0.25) continue;
        const orient = dx >= dy ? 'h' : 'v';
        if (prevOrient && prevOrient !== orient) vias.push(a);
        prevOrient = orient;
        const layerColor = orient === 'h' ? theme.pcbColors.fcu : theme.pcbColors.bcu;
        const line = `M ${fmt(a[0])} ${fmt(a[1])} L ${fmt(b[0])} ${fmt(b[1])}`;
        segs.push(
          `<path d="${line}" fill="none" stroke="${theme.wireCasing}" stroke-width="5.5" stroke-linecap="round"/>` +
          `<path d="${line}" fill="none" stroke="${layerColor}" stroke-width="2.8" stroke-linecap="round"/>`
        );
      }
      for (const pt of vias) {
        segs.push(
          `<circle cx="${fmt(pt[0])}" cy="${fmt(pt[1])}" r="3.9" fill="${theme.pcbColors.viaFill}" stroke="${theme.pcbColors.viaStroke}" stroke-width="1.4"/>` +
          `<circle cx="${fmt(pt[0])}" cy="${fmt(pt[1])}" r="1.5" fill="${theme.pcbColors.viaHole}"/>`
        );
      }
      wireParts.push(`<g class="wire"><title>${escapeXml(entry.routeTitle)}</title>${segs.join('')}</g>`);
    } else {
      const d = svgRoundedPath(pts, entry.hops);
      if (!d) continue;
      wireParts.push(
        `<g class="wire"><title>${escapeXml(entry.routeTitle)}</title>` +
        `<path d="${d}" fill="none" stroke="${theme.wireCasing}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="${d}" fill="none" stroke="${escapeXml(entry.color)}" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round"/>` +
        `</g>`
      );
    }
  }

  if (resolvedView !== 'pcb') {
    for (const dot of junctions) {
      wireParts.push(
        `<circle cx="${fmt(dot.x)}" cy="${fmt(dot.y)}" r="3.6" fill="${escapeXml(dot.color)}" stroke="${theme.junctionStroke}" stroke-width="1.5"/>`
      );
    }
  }

  for (const flag of powerFlagList) {
    const dir = flag.side ? 1 : -1;
    const sx = flag.x + dir * 16;
    const anchor = dir > 0 ? 'start' : 'end';
    if (flag.role === 'ground') {
      const gy = flag.y + 8;
      wireParts.push(
        `<g class="power-flag">` +
        `<path d="M ${fmt(flag.x)} ${fmt(flag.y)} L ${fmt(sx)} ${fmt(flag.y)} L ${fmt(sx)} ${fmt(gy)} ` +
        `M ${fmt(sx - 7)} ${fmt(gy)} L ${fmt(sx + 7)} ${fmt(gy)} ` +
        `M ${fmt(sx - 4.5)} ${fmt(gy + 3.5)} L ${fmt(sx + 4.5)} ${fmt(gy + 3.5)} ` +
        `M ${fmt(sx - 2)} ${fmt(gy + 7)} L ${fmt(sx + 2)} ${fmt(gy + 7)}" ` +
        `fill="none" stroke="${escapeXml(flag.color)}" stroke-width="2" stroke-linecap="round"/>` +
        `<text x="${fmt(sx + dir * 9)}" y="${fmt(flag.y + 3)}" text-anchor="${anchor}" ` +
        `fill="${escapeXml(flag.color)}" font-family="ui-monospace, Consolas, monospace" font-size="9.5" font-weight="700">${escapeXml(flag.label)}</text>` +
        `</g>`
      );
    } else {
      const py = flag.y - 7;
      wireParts.push(
        `<g class="power-flag">` +
        `<path d="M ${fmt(flag.x)} ${fmt(flag.y)} L ${fmt(sx)} ${fmt(flag.y)} L ${fmt(sx)} ${fmt(py)} ` +
        `M ${fmt(sx - 6)} ${fmt(py)} L ${fmt(sx + 6)} ${fmt(py)}" ` +
        `fill="none" stroke="${escapeXml(flag.color)}" stroke-width="2" stroke-linecap="round"/>` +
        `<text x="${fmt(sx + dir * 8)}" y="${fmt(py + 3)}" text-anchor="${anchor}" ` +
        `fill="${escapeXml(flag.color)}" font-family="ui-monospace, Consolas, monospace" font-size="9.5" font-weight="700">${escapeXml(flag.label)}</text>` +
        `</g>`
      );
    }
  }

  for (const lbl of netLabels) {
    const lw = lbl.halfW * 2;
    wireParts.push(
      `<g class="net-label">` +
      `<rect x="${fmt(lbl.x - lw / 2)}" y="${fmt(lbl.y - 7)}" width="${fmt(lw)}" height="14" rx="3" ` +
      `fill="${theme.netLabelBg}" fill-opacity="0.94" stroke="${escapeXml(lbl.color)}" stroke-width="1"/>` +
      `<text x="${fmt(lbl.x)}" y="${fmt(lbl.y + 3)}" text-anchor="middle" fill="${theme.netLabelText}" ` +
      `font-family="ui-monospace, Consolas, monospace" font-size="9" font-weight="700">${escapeXml(lbl.text)}</text>` +
      `</g>`
    );
  }

  const legendY = vy + 26;
  const legendX = vx + vw - 22;
  const legendMarkup = resolvedView === 'pcb'
    ? `<circle cx="${legendX - 224}" cy="${legendY - 4}" r="4" fill="${theme.pcbColors.fcu}"/><text x="${legendX - 216}" y="${legendY}">F.Cu (Horiz)</text>` +
      `<circle cx="${legendX - 124}" cy="${legendY - 4}" r="4" fill="${theme.pcbColors.bcu}"/><text x="${legendX - 116}" y="${legendY}">B.Cu (Vert)</text>` +
      `<circle cx="${legendX - 36}" cy="${legendY - 4}" r="4" fill="${theme.pcbColors.viaFill}" stroke="${theme.pcbColors.viaStroke}" stroke-width="1.2"/><text x="${legendX - 28}" y="${legendY}">Via</text>`
    : `<circle cx="${legendX - 188}" cy="${legendY - 4}" r="4" fill="${theme.wireColors.signal}"/><text x="${legendX - 180}" y="${legendY}">Signal</text>` +
      `<circle cx="${legendX - 118}" cy="${legendY - 4}" r="4" fill="${theme.wireColors.power}"/><text x="${legendX - 110}" y="${legendY}">Power</text>` +
      `<circle cx="${legendX - 54}" cy="${legendY - 4}" r="4" fill="${theme.wireColors.ground}"/><text x="${legendX - 46}" y="${legendY}">Ground</text>`;

  const svg = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="${vx} ${vy} ${vw} ${vh}">`,
    `<title>${escapeXml(title)}</title>`,
    `<desc>Generated by Microcontrollers Canvas MCP (${allCards.length} components, ${proj.wires.length} wires, ${nets.length} nets)</desc>`,
    `<defs>`,
    `<pattern id="mcc-grid" width="24" height="24" patternUnits="userSpaceOnUse">`,
    `<circle cx="1" cy="1" r="1" fill="${theme.gridDot}" fill-opacity="${theme.gridOpacity}"/>`,
    `</pattern>`,
    `</defs>`,
    `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${theme.bg}"/>`,
    `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="url(#mcc-grid)"/>`,
    `<text x="${vx + 22}" y="${legendY}" fill="${theme.title}" font-family="system-ui, -apple-system, sans-serif" font-size="15" font-weight="700">${escapeXml(title)}</text>`,
    `<g font-family="ui-monospace, Consolas, monospace" font-size="11" fill="${theme.legendText}">`,
    legendMarkup,
    `</g>`,
    `<g id="blocks">${cardParts.join('')}</g>`,
    `<g id="wires">${wireParts.join('')}</g>`,
    `</svg>`
  ].join('\n');

  return {
    svg,
    width: vw,
    height: vh,
    view: resolvedView,
    theme: resolvedThemeName,
    name: title,
    nodeCount: allCards.length,
    wireCount: proj.wires.length,
    netCount: nets.length,
    nets: nets.map(n => ({ id: n.id, name: n.name, role: n.role, pinCount: n.pins.length })),
    erc,
    hasCustomParts,
    project: proj
  };
}

export { renderCircuitSvg, buildRenderContext, inferPinKind, svgRoundedPath };
