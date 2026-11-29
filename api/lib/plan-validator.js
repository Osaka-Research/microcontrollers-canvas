// @ts-check
'use strict';

const ComponentRegistry = require('../../dist/component-registry');
const RobotModel = require('../../dist/model');

/**
 * Validate an AI-generated build plan on the server using the same
 * ComponentRegistry and RobotModel rules enforced by the browser canvas.
 *
 * @param {any} plan
 * @param {any[]} existingComponents
 * @param {any[]} catalog
 * @returns {{ ok: boolean, plan?: any, error?: string }}
 */
function validateBuildPlan(plan, existingComponents, catalog) {
  if (!plan || typeof plan !== 'object' || typeof plan.summary !== 'string' ||
      !Array.isArray(plan.components) || !Array.isArray(plan.wires)) {
    return { ok: false, error: 'The AI build plan did not match the expected format.' };
  }
  if (plan.components.length > 20 || plan.wires.length > 60) {
    return { ok: false, error: 'The AI build plan exceeded component or wire limits.' };
  }

  const existing = Array.isArray(existingComponents) ? existingComponents.slice(0, 150) : [];
  if (existing.length + plan.components.length > 150) {
    return { ok: false, error: 'The AI build plan exceeds the 150-component workspace limit.' };
  }

  const previousDefs = ComponentRegistry.all();
  const validCatalog = catalog.filter(def => def && typeof def.id === 'string' && def.id !== 'board' && Array.isArray(def.pins));
  try {
    ComponentRegistry.replace(validCatalog);
    const byId = new Map(validCatalog.map(def => [def.id, def]));

    // Validate requested new components & their pinDirections
    const normalizedComponents = [];
    for (const part of plan.components) {
      if (!part || typeof part !== 'object' || typeof part.type !== 'string') {
        return { ok: false, error: 'The AI build plan referenced an invalid component.' };
      }
      const def = byId.get(part.type);
      if (!def || def.enabled === false) {
        return { ok: false, error: `The AI build plan used an unavailable component: ${part.type}.` };
      }
      const rawPack = typeof part.pack === 'string' ? part.pack : '';
      const hasVariants = Array.isArray(def.variants) && def.variants.length > 0;
      const pack = (!hasVariants && rawPack === 'none') ? '' : rawPack;
      if (hasVariants) {
        if (!def.variants.some(v => v.id === pack)) {
          return { ok: false, error: `Invalid variant "${pack}" for component ${part.type}.` };
        }
      }
      const directions = Array.isArray(part.pinDirections) ? part.pinDirections : [];
      const seenPins = new Set();
      for (const entry of directions) {
        if (!entry || !Number.isInteger(entry.pin) || entry.pin < 0 || entry.pin >= def.pins.length ||
            def.pins[entry.pin].kind !== 'bidirectional' || !['input', 'output'].includes(entry.direction) ||
            seenPins.has(entry.pin)) {
          return { ok: false, error: `Invalid pin direction in AI plan for ${part.type}.` };
        }
        seenPins.add(entry.pin);
      }
      normalizedComponents.push({ type: part.type, pack, pinDirections: directions });
    }

    // Build synthetic canvas state combining existing context components + newly planned parts
    const boards = [];
    const nodes = [];
    for (let i = 0; i < existing.length; i++) {
      const item = existing[i];
      if (!item || typeof item !== 'object') continue;
      const nodeId = typeof item.id === 'string' && /^[\w-]{1,80}$/.test(item.id) ? item.id : `existing_${i}`;
      if (item.type === 'board' || !byId.has(item.type)) {
        // Synthesize a custom board definition from the context pins so existing custom boards validate cleanly.
        const boardId = `ctx_board_${i}`;
        const rawPins = Array.isArray(item.pins) && item.pins.length ? item.pins : [{ id: 'p0', name: 'P0', kind: 'input' }];
        const validKinds = new Set(['output', 'input', 'drive-input', 'power', 'ground', 'power-input', 'ground-input', 'reserved', 'bidirectional']);
        const boardPins = rawPins.slice(0, 64).map((p, idx) => ({
          id: typeof p?.id === 'string' && /^[\w-]{1,80}$/.test(p.id) ? p.id : `p${idx}`,
          name: (typeof p?.name === 'string' && p.name.trim() ? p.name.trim() : `P${idx}`).slice(0, 32),
          kind: validKinds.has(p?.kind) ? p.kind : 'reserved',
          x: 0.5,
          y: 0.5
        }));
        boards.push({
          id: boardId,
          name: `Board ${i}`,
          image: 'data:image/png;base64,AA==',
          width: 100,
          height: 100,
          pins: boardPins
        });
        nodes.push({
          id: nodeId,
          type: 'board',
          boardId,
          x: i * 100,
          y: 0,
          modes: boardPins.map(() => 'low'),
          period: 1
        });
        continue;
      }
      const def = byId.get(item.type);
      const pinDirections = item.type === 'esp8266'
        ? def.pins.map((p, idx) => (p.gpio != null && ['input', 'output'].includes(item.pins?.[idx]?.kind) ? item.pins[idx].kind : p.kind))
        : def.pins.some(p => p.kind === 'bidirectional')
          ? def.pins.map((p, idx) => (p.kind === 'bidirectional' ? (['input', 'output'].includes(item.pins?.[idx]?.kind) ? item.pins[idx].kind : 'input') : p.kind))
          : undefined;
      nodes.push({
        id: nodeId,
        type: item.type,
        x: i * 100,
        y: 0,
        modes: item.type === 'esp8266' ? def.pins.map(() => 'low') : def.renderer === 'generic' ? def.pins.map(() => 'low') : ['low', 'low', 'low', 'low'],
        period: 1,
        ...(pinDirections ? { pinDirections } : {})
      });
    }

    for (let i = 0; i < normalizedComponents.length; i++) {
      const part = normalizedComponents[i];
      const def = byId.get(part.type);
      const pinDirections = def.pins.some(p => p.kind === 'bidirectional')
        ? def.pins.map((p, idx) => p.kind === 'bidirectional'
          ? (part.pinDirections.find(d => d.pin === idx)?.direction || 'input')
          : p.kind)
        : undefined;
      nodes.push({
        id: `added_${i}`,
        type: part.type,
        ...(def.variants?.length ? { pack: part.pack } : {}),
        x: (existing.length + i) * 100,
        y: 200,
        modes: part.type === 'esp8266' ? def.pins.map(() => 'low') : def.renderer === 'generic' ? def.pins.map(() => 'low') : ['low', 'low', 'low', 'low'],
        period: 1,
        ...(pinDirections ? { pinDirections } : {}),
        ...(part.type === 'esp8266' ? { firmware: { preset: 'blink' } } : {})
      });
    }

    const firmwareCount = nodes.filter(n => RobotModel.firmwareTarget({ boards, nodes }, n)).length;
    if (firmwareCount > 4) {
      return { ok: false, error: 'The AI build plan exceeds the limit of four firmware boards.' };
    }

    const state = { name: 'Plan check', boards, nodes, wires: [] };
    const validatedWires = [];
    const seenKeys = new Set();

    for (const w of plan.wires) {
      if (!w || ![w.aComponent, w.aPin, w.bComponent, w.bPin].every(Number.isInteger) ||
          w.aComponent < 0 || w.bComponent < 0 || w.aComponent >= nodes.length || w.bComponent >= nodes.length) {
        return { ok: false, error: 'The AI build plan referenced an out-of-range component or pin.' };
      }
      const wire = RobotModel.connection(
        state,
        { id: nodes[w.aComponent].id, pin: w.aPin },
        { id: nodes[w.bComponent].id, pin: w.bPin }
      );
      if (!wire) {
        return { ok: false, error: 'The AI build plan included an incompatible pin connection or conflicting conductor driver.' };
      }
      const key = RobotModel.attachmentKey(state, wire);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      state.wires.push(wire);
      validatedWires.push({ aComponent: w.aComponent, aPin: w.aPin, bComponent: w.bComponent, bPin: w.bPin });
    }

    if (!RobotModel.valid(state)) {
      console.error('[plan-validator] RobotModel.valid(state) failed:', JSON.stringify({
        nodes: state.nodes.map((/** @type {any} */ n) => ({ id: n.id, type: n.type, modesLen: n.modes?.length, hasPinDirections: !!n.pinDirections, pinDirLen: n.pinDirections?.length })),
        wires: state.wires
      }));
      return { ok: false, error: 'The AI build plan failed circuit model validation.' };
    }

    return {
      ok: true,
      plan: {
        summary: plan.summary,
        components: normalizedComponents,
        wires: validatedWires
      }
    };
  } finally {
    try { ComponentRegistry.replace(previousDefs); } catch {}
  }
}

/**
 * Build synthetic canvas nodes/boards from existing browser context components.
 * @param {any[]} existing
 * @param {Map<string, any>} byId
 */
function buildExistingNodes(existing, byId) {
  const boards = [];
  const nodes = [];
  for (let i = 0; i < existing.length; i++) {
    const item = existing[i];
    if (!item || typeof item !== 'object') continue;
    const nodeId = typeof item.id === 'string' && /^[\w-]{1,80}$/.test(item.id) ? item.id : `existing_${i}`;
    if (item.type === 'board' || !byId.has(item.type)) {
      const boardId = `ctx_board_${i}`;
      const rawPins = Array.isArray(item.pins) && item.pins.length ? item.pins : [{ id: 'p0', name: 'P0', kind: 'input' }];
      const validKinds = new Set(['output', 'input', 'drive-input', 'power', 'ground', 'power-input', 'ground-input', 'reserved', 'bidirectional']);
      const seenPinIds = new Set();
      const seenPinNames = new Set();
      const boardPins = rawPins.slice(0, 64).map((p, idx) => {
        let pinId = typeof p?.id === 'string' && /^[\w-]{1,80}$/.test(p.id) ? p.id : `p${idx}`;
        if (seenPinIds.has(pinId)) pinId = `${pinId.slice(0, 70)}_${idx}`;
        seenPinIds.add(pinId);
        let pinName = (typeof p?.name === 'string' && p.name.trim() ? p.name.trim() : `P${idx}`).slice(0, 32);
        if (seenPinNames.has(pinName.toLowerCase())) pinName = `${pinName.slice(0, 26)}_${idx}`;
        seenPinNames.add(pinName.toLowerCase());
        return {
          id: pinId,
          name: pinName,
          kind: validKinds.has(p?.kind) ? p.kind : 'reserved',
          x: 0.5,
          y: 0.5
        };
      });
      boards.push({
        id: boardId,
        name: `Board ${i}`,
        image: 'data:image/png;base64,AA==',
        width: 100,
        height: 100,
        pins: boardPins
      });
      nodes.push({
        id: nodeId,
        type: 'board',
        boardId,
        x: i * 100,
        y: 0,
        modes: boardPins.map(() => 'low'),
        period: 1
      });
      continue;
    }
    const def = byId.get(item.type);
    const pinDirections = item.type === 'esp8266'
      ? def.pins.map((p, idx) => (p.gpio != null && ['input', 'output'].includes(item.pins?.[idx]?.kind) ? item.pins[idx].kind : p.kind))
      : def.pins.some(p => p.kind === 'bidirectional')
        ? def.pins.map((p, idx) => (p.kind === 'bidirectional' ? (['input', 'output'].includes(item.pins?.[idx]?.kind) ? item.pins[idx].kind : 'input') : p.kind))
        : undefined;
    nodes.push({
      id: nodeId,
      type: item.type,
      x: i * 100,
      y: 0,
      modes: item.type === 'esp8266' ? def.pins.map(() => 'low') : def.renderer === 'generic' ? def.pins.map(() => 'low') : ['low', 'low', 'low', 'low'],
      period: 1,
      ...(pinDirections ? { pinDirections } : {})
    });
  }
  return { boards, nodes };
}

/**
 * Incremental circuit validator for streaming builds: validates and commits one
 * component or wire at a time against RobotModel so parts can stream live to the canvas.
 * Call `close()` in a finally block to restore ComponentRegistry.
 *
 * @param {any[]} existingComponents
 * @param {any[]} catalog
 */
function createIncrementalValidator(existingComponents, catalog) {
  const existing = Array.isArray(existingComponents) ? existingComponents.slice(0, 150) : [];
  const validCatalog = catalog.filter(def => def && typeof def.id === 'string' && def.id !== 'board' && Array.isArray(def.pins));
  const byId = new Map(validCatalog.map(def => [def.id, def]));
  const { boards, nodes } = buildExistingNodes(existing, byId);
  /** @type {any[]} */
  const stateWires = [];
  const seenKeys = new Set();
  /** @type {any[]} */
  const addedComponents = [];
  /** @type {any[]} */
  const addedWires = [];

  /**
   * Synchronously bind validCatalog to ComponentRegistry for the duration of a
   * single validation step so concurrent streaming requests never clobber each other.
   * @template T
   * @param {() => T} fn
   * @returns {T}
   */
  function withCatalog(fn) {
    const prev = ComponentRegistry.all();
    ComponentRegistry.replace(validCatalog);
    try {
      return fn();
    } finally {
      try { ComponentRegistry.replace(prev); } catch {}
    }
  }

  /**
   * @param {any} part
   * @returns {{ ok: boolean, component?: any, definition?: any, index?: number, error?: string }}
   */
  function addComponent(part) {
    if (addedComponents.length >= 20) {
      return { ok: false, error: 'The AI build plan exceeded the 20-component per-turn limit.' };
    }
    if (nodes.length >= 150) {
      return { ok: false, error: 'The AI build plan exceeds the 150-component workspace limit.' };
    }
    if (!part || typeof part !== 'object' || typeof part.type !== 'string') {
      return { ok: false, error: 'The AI build plan referenced an invalid component.' };
    }
    const def = byId.get(part.type);
    if (!def || def.enabled === false) {
      return { ok: false, error: `The AI build plan used an unavailable component: ${part.type}.` };
    }
    const rawPack = typeof part.pack === 'string' ? part.pack : '';
    const hasVariants = Array.isArray(def.variants) && def.variants.length > 0;
    const pack = (!hasVariants && rawPack === 'none') ? '' : rawPack;
    if (hasVariants && !def.variants.some(v => v.id === pack)) {
      return { ok: false, error: `Invalid variant "${pack}" for component ${part.type}.` };
    }
    const directions = Array.isArray(part.pinDirections) ? part.pinDirections : [];
    const seenPins = new Set();
    for (const entry of directions) {
      if (!entry || !Number.isInteger(entry.pin) || entry.pin < 0 || entry.pin >= def.pins.length ||
          def.pins[entry.pin].kind !== 'bidirectional' || !['input', 'output'].includes(entry.direction) ||
          seenPins.has(entry.pin)) {
        return { ok: false, error: `Invalid pin direction in AI plan for ${part.type}.` };
      }
      seenPins.add(entry.pin);
    }
    const pinDirections = def.pins.some(p => p.kind === 'bidirectional')
      ? def.pins.map((p, idx) => p.kind === 'bidirectional'
        ? (directions.find(d => d.pin === idx)?.direction || 'input')
        : p.kind)
      : undefined;
    const node = {
      id: `added_${addedComponents.length}`,
      type: part.type,
      ...(hasVariants ? { pack } : {}),
      x: nodes.length * 100,
      y: 200,
      modes: part.type === 'esp8266' ? def.pins.map(() => 'low') : def.renderer === 'generic' ? def.pins.map(() => 'low') : ['low', 'low', 'low', 'low'],
      period: 1,
      ...(pinDirections ? { pinDirections } : {}),
      ...(part.type === 'esp8266' ? { firmware: { preset: 'blink' } } : {})
    };
    const nextNodes = [...nodes, node];
    const nextState = { name: 'Plan check', boards, nodes: nextNodes, wires: stateWires };
    /** @type {{ ok: boolean, error?: string }} */
    const check = withCatalog(() => {
      const firmwareCount = nextNodes.filter(n => RobotModel.firmwareTarget(nextState, n)).length;
      if (firmwareCount > 4) {
        return { ok: false, error: 'The AI build plan exceeds the limit of four firmware boards.' };
      }
      if (!RobotModel.valid(nextState)) {
        console.error('[plan-validator] incremental addComponent failed RobotModel.valid:', JSON.stringify({ id: node.id, type: node.type, modesLen: node.modes?.length, existingCount: nodes.length }));
        return { ok: false, error: `Component ${part.type} failed circuit model validation.` };
      }
      return { ok: true };
    });
    if (!check.ok) return { ok: false, error: check.error };
    nodes.push(node);
    const normalized = { type: part.type, pack, pinDirections: directions };
    addedComponents.push(normalized);
    return { ok: true, component: normalized, definition: def, index: nodes.length - 1 };
  }

  /**
   * @param {any} w
   * @returns {{ ok: boolean, duplicate?: boolean, wire?: any, error?: string }}
   */
  function addWire(w) {
    if (addedWires.length >= 60) {
      return { ok: false, error: 'The AI build plan exceeded the 60-wire limit.' };
    }
    if (!w || ![w.aComponent, w.aPin, w.bComponent, w.bPin].every(Number.isInteger) ||
        w.aComponent < 0 || w.bComponent < 0 || w.aComponent >= nodes.length || w.bComponent >= nodes.length) {
      return { ok: false, error: 'The AI build plan referenced an out-of-range component or pin.' };
    }
    return withCatalog(() => {
      const state = { name: 'Plan check', boards, nodes, wires: stateWires };
      const wire = RobotModel.connection(
        state,
        { id: nodes[w.aComponent].id, pin: w.aPin },
        { id: nodes[w.bComponent].id, pin: w.bPin }
      );
      if (!wire) {
        return { ok: false, error: 'The AI build plan included an incompatible pin connection or conflicting conductor driver.' };
      }
      const key = RobotModel.attachmentKey(state, wire);
      if (seenKeys.has(key)) {
        return { ok: true, duplicate: true };
      }
      const nextWires = [...stateWires, wire];
      if (!RobotModel.valid({ name: 'Plan check', boards, nodes, wires: nextWires })) {
        return { ok: false, error: 'Wire failed circuit model validation.' };
      }
      seenKeys.add(key);
      stateWires.push(wire);
      const normalized = { aComponent: w.aComponent, aPin: w.aPin, bComponent: w.bComponent, bPin: w.bPin };
      addedWires.push(normalized);
      return { ok: true, duplicate: false, wire: normalized };
    });
  }

  function close() {}

  return {
    addComponent,
    addWire,
    close,
    counts: () => ({ added: addedComponents.length, connected: addedWires.length }),
    components: () => addedComponents,
    wires: () => addedWires
  };
}

module.exports = { validateBuildPlan, createIncrementalValidator };
