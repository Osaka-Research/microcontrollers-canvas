/* Pinout plans use Canvas node and pin IDs so duplicate pad labels stay distinct. */
(function (root) {
  'use strict';

  function makeNode(id, type, registry, pack, ohms) {
    const def = registry.get(type);
    if (!def || def.enabled === false || type === 'board') throw Error('Part is unavailable in the Canvas catalog.');
    const node = { id, type, x: 0, y: 0, period: 1, modes: Array(['esp8266', 'generic'].includes(def.renderer) || type === 'esp8266' ? def.pins.length : 4).fill('low') };
    if (def.variants?.length) {
      if (pack && !def.variants.some(item => item.id === pack)) throw Error('Codex picked an unknown part variant.');
      node.pack = pack || def.variants.find(item => item.id === 'eneloop4')?.id || def.variants[0].id;
    }
    if (ohms !== undefined) {
      if (type !== 'resistor' || !Number.isFinite(ohms) || ohms < 1 || ohms > 10000000) {
        throw Error('Codex picked an invalid resistance value.');
      }
      node.ohms = ohms;
    } else if (type === 'resistor') {
      node.ohms = 220;
    }
    return node;
  }

  function applyPlan(base, target, plan, registry, model) {
    if (!plan || typeof plan.summary !== 'string' || plan.summary.length > 1600 ||
        (plan.example !== undefined && (typeof plan.example !== 'string' || plan.example.length > 200)) ||
        !Array.isArray(plan.parts) || plan.parts.length > 6 || !Array.isArray(plan.wires) || plan.wires.length > 36 ||
        !Array.isArray(plan.directions) || plan.directions.length > 24) throw Error('Codex returned an incomplete plan.');
    const project = structuredClone(base);
    const ids = new Map(project.nodes.map(node => [node.id, node]));
    const additions = plan.parts.map(part => {
      if (!part || !/^support[1-6]$/.test(part.id) || ids.has(part.id)) throw Error('Codex used an invalid support block ID.');
      const node = makeNode(part.id, part.type, registry, part.pack, part.ohms);
      project.nodes.push(node);
      ids.set(node.id, node);
      return node;
    });
    // Plan IDs are short-lived aliases. Persist distinct IDs across successive clicks.
    for (const node of additions) {
      let number = base.nodes.length + 1;
      while (ids.has('part' + number)) number++;
      node.id = 'part' + number;
      ids.set(node.id, node);
    }

    function endpoint(ref) {
      if (!ref || typeof ref.node !== 'string' || typeof ref.pin !== 'string') throw Error('Codex omitted a wire endpoint.');
      const node = ids.get(ref.node);
      const pins = model.pins(project, node);
      const index = pins.findIndex(pin => pin.id === ref.pin);
      if (index < 0) throw Error(`${ref.node.slice(0, 80)}.${ref.pin.slice(0, 80)} is missing from the catalog.`);
      return { id: node.id, pin: index, node, label: `${ref.node}.${ref.pin} (${pins[index].kind})` };
    }

    const changed = new Set();
    for (const direction of plan.directions) {
      const { id, pin, node } = endpoint(direction);
      const definition = registry.get(node.type)?.pins[pin];
      const key = id + ':' + pin;
      if (!['input', 'output'].includes(direction.kind) || changed.has(key) ||
          !(definition?.kind === 'bidirectional' || (node.type === 'esp8266' && definition?.gpio != null && definition.kind !== 'reserved')) ||
          base.wires.some(w => (w.from === id && w.pin === pin) || (w.to === id && (w.toPin ?? 0) === pin))) {
        throw Error(`Pin direction cannot change for ${id}.${definition.id}.`);
      }
      node.pinDirections ??= model.pins(project, node).map(item => item.kind);
      node.pinDirections[pin] = direction.kind;
      changed.add(key);
    }

    const addedWires = [];
    for (const edge of plan.wires) {
      const from = endpoint(edge?.from);
      const to = endpoint(edge?.to);
      const wire = model.connection(project, from, to);
      if (!wire) throw Error(`Incompatible pins: ${from.label} → ${to.label}.`);
      const key = model.attachmentKey(project, wire);
      if (project.wires.some(w => model.attachmentKey(project, w) === key)) {
        if (project.wires.some(w => w.from === wire.from && w.pin === wire.pin && w.to === wire.to && (w.toPin ?? 0) === wire.toPin)) continue;
        const destination = wire.to === to.id ? to : from;
        throw Error(`${destination.label} already has a different connection.`);
      }
      project.wires.push(wire);
      addedWires.push(wire);
    }
    if (!addedWires.length) {
      if (additions.length || changed.size) throw Error('Codex suggested blocks without a complete wire route.');
      return { project: base, additions: [], addedWires: [] };
    }

    const controller = base.nodes[0]?.id;
    const branch = new Set([target]);
    for (const id of branch) {
      for (const wire of addedWires) {
        if (wire.from === id) branch.add(wire.to);
        if (wire.to === id) branch.add(wire.from);
      }
    }
    if (!branch.has(controller) || additions.some(node => !branch.has(node.id)) || addedWires.some(wire => !branch.has(wire.from))) {
      throw Error('The new wires do not form a complete route between this block and the controller.');
    }
    if ([...changed].some(key => !addedWires.some(wire => key === wire.from + ':' + wire.pin || key === wire.to + ':' + (wire.toPin ?? 0)))) {
      throw Error('Codex tried to reconfigure a pin outside the new route.');
    }
    function isAlternatePowerInput(pin, wiredPowerNames) {
      if (pin.kind !== 'power-input' || !wiredPowerNames.size) return false;
      const text = `${pin.id || ''} ${pin.name || ''}`;
      if (/stemma|qwiic|\bqt\d*\b|^qt\d*[_-]/i.test(text)) return true;
      if (/\b(?:vbat|vbackup|vdd_b|vb|rtc|backup|aref|vref)\b/i.test(text)) return true;
      const normalized = String(pin.name || pin.id || '').replace(/\s*\([^)]*\)/g, '').replace(/^\d+\s+/, '').trim().toLowerCase();
      return Boolean(normalized && wiredPowerNames.has(normalized));
    }

    const affected = new Set([target, ...additions.map(node => node.id)]);
    for (const id of affected) {
      const pins = model.pins(project, ids.get(id));
      const attached = (pin) => project.wires.some(wire =>
        (wire.from === id && wire.pin === pin) || (wire.to === id && (wire.toPin ?? 0) === pin));
      const grounds = pins.flatMap((pin, index) => pin.kind === 'ground-input' && !pin.optional ? [index] : []);
      if (grounds.length && !grounds.some(attached)) throw Error('Codex left a part without a ground return.');
      const wiredPowerNames = new Set(
        pins.flatMap((pin, index) => pin.kind === 'power-input' && attached(index)
          ? [String(pin.name || pin.id || '').replace(/\s*\([^)]*\)/g, '').replace(/^\d+\s+/, '').trim().toLowerCase()]
          : [])
      );
      const unpowered = pins.find((pin, index) =>
        !pin.optional && ['power-input', 'drive-input'].includes(pin.kind) &&
        !attached(index) && !isAlternatePowerInput(pin, wiredPowerNames));
      if (unpowered) throw Error(`Required terminal ${id}.${unpowered.id} (${unpowered.kind}) is unwired.`);
    }
    if (!model.valid(project)) throw Error('The new route did not pass Canvas circuit validation.');

    const previousWarnings = new Set(model.diagnostics(base).map(issue => issue.nodeId + ':' + issue.title));
    const issue = model.diagnostics(project).find(item =>
      !previousWarnings.has(item.nodeId + ':' + item.title) &&
      (item.severity === 'warning' || item.title === 'Remember a series resistor on real hardware'));
    if (issue) throw Error(issue.detail);
    return { project, additions, addedWires };
  }

  const api = { makeNode, applyPlan };
  root.BlockcraftPinout = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
