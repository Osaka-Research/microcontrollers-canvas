/* Industry-standard EDA engine for Blockcraft Pinout:
 * - Netlist extraction & KiCad S-expression (.net) export
 * - Electrical / Design Rule Check (ERC / DRC)
 * - Bill of Materials (BOM) CSV export
 * - Placement & Routing (P&R) floorplan optimizer
 */
(function (root) {
  'use strict';

  function refPrefixFor(def) {
    const text = `${def?.id || ''} ${def?.name || ''} ${def?.category || ''}`.toLowerCase();
    if (def?.id === 'resistor' || /\bresistor\b/.test(text)) return 'R';
    if (/\bcapacitor\b/.test(text)) return 'C';
    if (/\bled\b|neopixel|filament|diode/.test(text)) return 'D';
    if (/\bmotor\b|servo|gearmotor|solenoid|fan/.test(text)) return 'M';
    if (/\bbattery\b|power supply|wall power|adapter|barrel|usb|jack|connector/.test(text)) return 'J';
    if (/\bbutton\b|switch|keypad|encoder/.test(text)) return 'SW';
    if (/\bbuzzer\b|speaker|piezo/.test(text)) return 'LS';
    if (/\bdisplay\b|tft|oled|lcd|e-?ink|epaper|matrix/.test(text)) return 'DS';
    return 'U';
  }

  function assignRefDesignators(project, registry) {
    const counts = new Map();
    const map = new Map();
    for (const node of project?.nodes || []) {
      const def = registry.get(node.type);
      const prefix = refPrefixFor(def);
      const next = (counts.get(prefix) || 0) + 1;
      counts.set(prefix, next);
      map.set(node.id, prefix + next);
    }
    return map;
  }

  function inferPinVoltage(def, pin) {
    const pinText = `${pin?.id || ''} ${pin?.name || ''} ${pin?.note || ''}`;
    const explicit = /(\d+(?:\.\d+)?)\s*v\b/i.exec(pinText);
    if (explicit) return Number(explicit[1]);
    if (/\b3v3\b|\b3\.3v\b/i.test(pinText)) return 3.3;
    if (/\b5v\b|\bvbus\b|\bvu\b/i.test(pinText)) return 5;
    if (def?.id === 'esp8266') return 3.3;
    const defText = `${def?.name || ''} ${def?.subtitle || ''}`;
    if (/esp32|esp8266|rp2040|stm32|feather|samd|pico|3\.3\s*v/i.test(defText)) return 3.3;
    if (/arduino uno|mega 2560|atmega328|hc-sr04|ultrasonic|5\s*v\b/i.test(defText)) return 5;
    return null;
  }

  function isAlternatePowerPin(pin) {
    if (!pin) return false;
    if (pin.optional) return true;
    const text = `${pin.id || ''} ${pin.name || ''} ${pin.note || ''}`.toLowerCase();
    return /\b(stemma|qwiic|vbat|vbackup|vref|aref|i2c_vcc|qt_)\b/.test(text);
  }

  function chooseNetName(pins, role, index) {
    if (role === 'ground') return 'GND';
    const names = pins.map(p => String(p.pinName || p.pinId || '').trim()).filter(Boolean);
    if (role === 'power') {
      const rail = names.find(n => /^(\+?3\.?3v|3v3|\+?5v|vbus|vin|vcc|vdd|\+?12v|\+?9v|\+?6v)$/i.test(n));
      if (rail) {
        const up = rail.toUpperCase();
        if (/^3\.?3V$|^3V3$/.test(up)) return '+3V3';
        if (/^5V$|^VBUS$/.test(up)) return '+5V';
        if (/^12V$/.test(up)) return '+12V';
        if (/^9V$/.test(up)) return '+9V';
        return up;
      }
      return 'VCC_' + (index + 1);
    }
    const bus = names.find(n => /^(sda|scl|mosi|miso|sck|sclk|cs|ss|tx|rx|txd|rxd|trig|echo|pwm|ain1|ain2|bin1|bin2|pwma|pwmb|int|rst|reset|dc|bl|a0|a1|a2|a3)$/i.test(n));
    if (bus) return bus.toUpperCase();
    const peripheralPin = pins.find(p => p.nodeId !== 'controller') || pins[0];
    const clean = String(peripheralPin?.pinName || peripheralPin?.pinId || 'SIG')
      .replace(/[^A-Za-z0-9_+-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toUpperCase()
      .slice(0, 14);
    return clean || ('NET_' + (index + 1));
  }

  function extractNetlist(project, registry, model) {
    const wires = project?.wires || [];
    const nodesById = new Map((project?.nodes || []).map(n => [n.id, n]));
    const refs = assignRefDesignators(project, registry);
    if (!wires.length) return { refs, nets: [], wireNetMap: new Map() };

    const parent = wires.map((_, idx) => idx);
    const find = x => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    const unite = (a, b) => { parent[find(a)] = find(b); };

    const byPin = new Map();
    let firstGround = -1;
    wires.forEach((w, idx) => {
      const role = model.wireRole(project, w);
      if (role === 'ground') {
        if (firstGround >= 0) unite(firstGround, idx);
        else firstGround = idx;
      }
      for (const key of [`${w.from}:${w.pin}`, `${w.to}:${w.toPin ?? 0}`]) {
        if (byPin.has(key)) unite(byPin.get(key), idx);
        else byPin.set(key, idx);
      }
    });

    // Unite wires joined through internal passive conductors (e.g. breadboard rows, headers).
    for (const node of project.nodes) {
      const def = registry.get(node.type);
      if (!def?.conductors?.length || node.type === 'resistor') continue;
      const idxById = new Map(def.pins.map((p, i) => [p.id, i]));
      for (const group of def.conductors) {
        let firstWire = -1;
        for (const pinId of group) {
          const pinIdx = idxById.get(pinId);
          if (pinIdx === undefined) continue;
          const wireIdx = byPin.get(`${node.id}:${pinIdx}`);
          if (wireIdx === undefined) continue;
          if (firstWire >= 0) unite(firstWire, wireIdx);
          else firstWire = wireIdx;
        }
      }
    }

    const groups = new Map();
    wires.forEach((w, idx) => {
      const rootIdx = find(idx);
      if (!groups.has(rootIdx)) groups.set(rootIdx, []);
      groups.get(rootIdx).push(idx);
    });

    const nets = [];
    const wireNetMap = new Map();
    const usedNames = new Map();
    let netCounter = 0;

    for (const wireIndices of groups.values()) {
      const pinMap = new Map();
      let role = 'signal';
      for (const idx of wireIndices) {
        const w = wires[idx];
        const wRole = model.wireRole(project, w);
        if (wRole === 'ground') role = 'ground';
        else if (wRole === 'power' && role !== 'ground') role = 'power';

        for (const [nodeId, pinIndex] of [[w.from, w.pin], [w.to, w.toPin ?? 0]]) {
          const key = `${nodeId}:${pinIndex}`;
          if (pinMap.has(key)) continue;
          const node = nodesById.get(nodeId);
          const def = node ? registry.get(node.type) : null;
          const pin = node ? model.pins(project, node)[pinIndex] : null;
          pinMap.set(key, {
            nodeId,
            ref: refs.get(nodeId) || nodeId,
            nodeType: node?.type || '',
            nodeName: def?.label || def?.name || nodeId,
            pinIndex,
            pinId: pin?.id || String(pinIndex),
            pinName: pin?.name || pin?.id || String(pinIndex),
            kind: pin?.kind || 'unknown'
          });
        }
      }

      const pins = [...pinMap.values()];
      let baseName = chooseNetName(pins, role, netCounter);
      const count = usedNames.get(baseName) || 0;
      usedNames.set(baseName, count + 1);
      const name = count === 0 ? baseName : `${baseName}_${count + 1}`;
      netCounter++;
      const net = { id: netCounter, name, role, pins, wireIndices };
      nets.push(net);
      for (const idx of wireIndices) wireNetMap.set(idx, net);
    }

    return { refs, nets, wireNetMap };
  }

  function runErcDrc(project, registry, model) {
    const items = [];
    const seen = new Set();
    const push = item => {
      const key = `${item.code}:${item.nodeId || ''}:${item.pinIndex ?? ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      items.push(item);
    };

    if (!project?.nodes?.length) return { errors: 0, warnings: 0, items: [] };

    // 1. Include core RobotModel electrical safety diagnostics.
    for (const diag of model.diagnostics(project)) {
      push({
        severity: diag.severity === 'error' ? 'error' : 'warning',
        code: 'MODEL_DIAG',
        title: diag.title,
        detail: diag.detail,
        nodeId: diag.nodeId,
        pinIndex: undefined
      });
    }

    const wiredPins = new Set();
    const wiredNodeIds = new Set();
    for (const w of project.wires || []) {
      wiredPins.add(`${w.from}:${w.pin}`);
      wiredPins.add(`${w.to}:${w.toPin ?? 0}`);
      wiredNodeIds.add(w.from);
      wiredNodeIds.add(w.to);
    }

    // 2. Floating required power / ground inputs on active or placed components.
    const nodesById = new Map(project.nodes.map(n => [n.id, n]));
    for (let ni = 0; ni < project.nodes.length; ni++) {
      const node = project.nodes[ni];
      const def = registry.get(node.type);
      if (!def) continue;
      const pins = model.pins(project, node);
      const hasAnyWire = wiredNodeIds.has(node.id);
      if (!hasAnyWire && ni > 0) continue;

      const powerInputs = pins.map((p, idx) => ({ p, idx })).filter(({ p }) => p.kind === 'power-input');
      const requiredPower = powerInputs.filter(({ p }) => !isAlternatePowerPin(p));
      const hasWiredPower = powerInputs.some(({ idx }) => wiredPins.has(`${node.id}:${idx}`));
      if (requiredPower.length && !hasWiredPower) {
        const isMain = ni === 0;
        if (!isMain || project.wires.length > 0) {
          push({
            severity: isMain ? 'warning' : 'error',
            code: 'FLOATING_POWER',
            title: `${def.label || def.name} has unconnected power (${requiredPower[0].p.name})`,
            detail: `Connect a compatible supply rail to ${requiredPower[0].p.name} so this part is powered.`,
            nodeId: node.id,
            pinIndex: requiredPower[0].idx
          });
        }
      }

      const groundInputs = pins.map((p, idx) => ({ p, idx })).filter(({ p }) => p.kind === 'ground-input');
      const requiredGnd = groundInputs.filter(({ p }) => !p.optional);
      const hasWiredGnd = pins.some((p, idx) =>
        (p.kind === 'ground-input' || p.kind === 'ground' || p.kind === 'passive-ground') &&
        wiredPins.has(`${node.id}:${idx}`));
      if (requiredGnd.length && !hasWiredGnd) {
        push({
          severity: 'error',
          code: 'FLOATING_GROUND',
          title: `${def.label || def.name} is missing a GND return`,
          detail: `Tie ${requiredGnd[0].p.name} to the common ground rail so current and logic signals have a return path.`,
          nodeId: node.id,
          pinIndex: requiredGnd[0].idx
        });
      }
    }

    // 3. Direct 5 V signal output into 3.3 V-only input mismatch (beyond HC-SR04/ESP8266 covered in model).
    const { nets } = extractNetlist(project, registry, model);
    for (const w of project.wires || []) {
      const role = model.wireRole(project, w);
      if (role !== 'signal') continue;
      const fromNode = nodesById.get(w.from);
      const toNode = nodesById.get(w.to);
      if (!fromNode || !toNode) continue;
      const fromDef = registry.get(fromNode.type);
      const toDef = registry.get(toNode.type);
      const fromPin = model.pins(project, fromNode)[w.pin];
      const toPin = model.pins(project, toNode)[w.toPin ?? 0];
      if (fromPin?.kind !== 'output' || (toPin?.kind !== 'input' && toPin?.kind !== 'drive-input')) continue;
      const vOut = inferPinVoltage(fromDef, fromPin);
      const vIn = inferPinVoltage(toDef, toPin);
      if (vOut && vIn && vOut >= 4.8 && vIn <= 3.4 && !(fromNode.type === 'ultrasonic' && toNode.type === 'esp8266')) {
        const toText = `${toDef?.name || ''} ${toDef?.help || ''}`;
        if (!/5\s*v[\s-]*(?:safe|tolerant|compliant|level)/i.test(toText)) {
          push({
            severity: 'error',
            code: 'LOGIC_VOLTAGE_MISMATCH',
            title: `${vOut} V signal (${fromPin.name}) into ${vIn} V pin (${toPin.name})`,
            detail: `${fromDef?.label || fromNode.type}.${fromPin.name} outputs ~${vOut} V while ${toDef?.label || toNode.type}.${toPin.name} expects ${vIn} V logic. Add a logic level shifter or voltage divider.`,
            nodeId: toNode.id,
            pinIndex: w.toPin ?? 0
          });
        }
      }
    }

    // 4. Net-level ERC: multiple active drivers on one signal net, or I2C bus pull-up reminder.
    for (const net of nets) {
      if (net.role === 'signal') {
        const drivers = net.pins.filter(p => p.kind === 'output');
        if (drivers.length > 1) {
          push({
            severity: 'error',
            code: 'BUS_CONTENTION',
            title: `Two outputs driving net ${net.name}`,
            detail: `${drivers.map(d => `${d.nodeName}.${d.pinName}`).join(' and ')} are both outputs on the same net, which can cause a short.`,
            nodeId: drivers[0].nodeId,
            pinIndex: drivers[0].pinIndex
          });
        }
      }
      if (/^(SDA|SCL)(_\d+)?$/.test(net.name)) {
        const hasPullupOrBreakout = net.pins.some(p => {
          const def = registry.get(p.nodeType);
          return p.nodeType === 'resistor' || /stemma|qwiic|breakout|featherwing|shield/i.test(`${def?.name || ''} ${def?.help || ''}`);
        });
        if (!hasPullupOrBreakout) {
          push({
            severity: 'warning',
            code: 'I2C_PULLUP',
            title: `Check pull-up resistor on I²C ${net.name}`,
            detail: 'Open-drain I²C lines (SDA/SCL) require pull-up resistors (typically 4.7 kΩ–10 kΩ) to the logic rail if not built into the breakout.',
            nodeId: net.pins[0]?.nodeId,
            pinIndex: net.pins[0]?.pinIndex
          });
        }
      }
    }

    const errors = items.filter(i => i.severity === 'error').length;
    const warnings = items.filter(i => i.severity === 'warning').length;
    return { errors, warnings, items };
  }

  function buildBom(project, registry) {
    const refs = assignRefDesignators(project, registry);
    const groups = new Map();
    for (const node of project?.nodes || []) {
      const def = registry.get(node.type);
      const ref = refs.get(node.id) || node.id;
      const value = node.type === 'resistor' && Number.isFinite(node.ohms)
        ? `${node.ohms} ohm`
        : (def?.variants?.find(v => v.id === node.pack)?.name || '');
      const key = `${node.type}|${value}`;
      let entry = groups.get(key);
      if (!entry) {
        entry = {
          refs: [],
          qty: 0,
          partId: node.type,
          name: def?.name || def?.label || node.type,
          value,
          category: def?.category || '',
          productUrl: def?.productUrl || ''
        };
        groups.set(key, entry);
      }
      entry.refs.push(ref);
      entry.qty++;
    }
    return [...groups.values()];
  }

  function csvCell(value) {
    const str = String(value ?? '');
    return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  }

  function formatBomCsv(bom) {
    const header = ['Designators', 'Qty', 'Part ID', 'Component', 'Value', 'Category', 'Product URL'];
    const rows = [header.map(csvCell).join(',')];
    for (const row of bom) {
      rows.push([
        row.refs.join(' '),
        row.qty,
        row.partId,
        row.name,
        row.value,
        row.category,
        row.productUrl
      ].map(csvCell).join(','));
    }
    return rows.join('\n') + '\n';
  }

  function sexpStr(value) {
    return `"${String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }

  function formatKiCadNetlist(project, registry, model) {
    const { refs, nets } = extractNetlist(project, registry, model);
    const now = new Date().toISOString();
    const lines = [
      '(export (version "E")',
      '  (design',
      `    (source ${sexpStr((project?.name || 'Blockcraft') + '.pinout')})`,
      `    (date ${sexpStr(now)})`,
      '    (tool "Blockcraft Pinout Lab (Microcontrollers Canvas)")',
      '  )',
      '  (components'
    ];
    for (const node of project?.nodes || []) {
      const def = registry.get(node.type);
      const ref = refs.get(node.id) || node.id;
      const val = node.type === 'resistor' && Number.isFinite(node.ohms)
        ? `${node.ohms}R`
        : (def?.label || def?.name || node.type);
      lines.push(`    (comp (ref ${sexpStr(ref)})`);
      lines.push(`      (value ${sexpStr(val)})`);
      lines.push(`      (libsource (lib "MCC_Catalog") (part ${sexpStr(node.type)}))`);
      if (def?.productUrl) lines.push(`      (property (name "Datasheet") (value ${sexpStr(def.productUrl)}))`);
      lines.push('    )');
    }
    lines.push('  )');
    lines.push('  (nets');
    for (const net of nets) {
      lines.push(`    (net (code ${sexpStr(net.id)}) (name ${sexpStr(net.name)})`);
      for (const pin of net.pins) {
        lines.push(`      (node (ref ${sexpStr(pin.ref)}) (pin ${sexpStr(pin.pinIndex + 1)}) (pinfunction ${sexpStr(pin.pinName)}) (pintype ${sexpStr(pin.kind)}))`);
      }
      lines.push('    )');
    }
    lines.push('  )');
    lines.push(')');
    return lines.join('\n') + '\n';
  }

  // Placement & Routing (P&R) floorplan optimizer:
  // Places peripherals in bank 0 (left) or bank 2 (right) matching the side of the main board
  // their wires attach to, and sorts each bank vertically by average connected pin position
  // to minimize wire length and 90° crossings.
  function computeOptimalFloorplan(project, registry, model) {
    const nodes = project?.nodes || [];
    if (!nodes.length) return { banks: new Map(), order: [] };
    const ctrl = nodes[0];
    const ctrlPins = model.pins(project, ctrl);
    const totalCtrlPins = Math.max(1, ctrlPins.length);
    const pinSide = (pin, idx) => {
      if (pin?.side === 'left') return 0;
      if (pin?.side === 'right') return 1;
      return idx >= Math.ceil(totalCtrlPins / 2) ? 1 : 0;
    };
    const pinOrder = (pin, idx) => (pin?.position ?? idx);

    const banks = new Map([[ctrl.id, 1]]);
    const leftGroup = [];
    const rightGroup = [];
    const unassigned = [];

    for (const node of nodes.slice(1)) {
      let sideScore = 0;
      let ySum = 0;
      let yCount = 0;
      for (const w of project.wires || []) {
        let ctrlPinIdx = -1;
        if (w.from === ctrl.id && w.to === node.id) ctrlPinIdx = w.pin;
        else if (w.to === ctrl.id && w.from === node.id) ctrlPinIdx = w.toPin ?? 0;
        if (ctrlPinIdx < 0) continue;
        const p = ctrlPins[ctrlPinIdx];
        const side = pinSide(p, ctrlPinIdx);
        sideScore += side === 0 ? -1 : 1;
        ySum += pinOrder(p, ctrlPinIdx);
        yCount++;
      }
      if (node.id === 'power') {
        leftGroup.push({ id: node.id, y: yCount ? ySum / yCount : -1 });
      } else if (yCount > 0) {
        const entry = { id: node.id, y: ySum / yCount };
        if (sideScore <= 0) leftGroup.push(entry);
        else rightGroup.push(entry);
      } else {
        unassigned.push({ id: node.id, y: Number.MAX_SAFE_INTEGER });
      }
    }

    for (const item of unassigned) {
      if (leftGroup.length <= rightGroup.length) leftGroup.push(item);
      else rightGroup.push(item);
    }

    leftGroup.sort((a, b) => a.y - b.y);
    rightGroup.sort((a, b) => a.y - b.y);

    for (const item of leftGroup) banks.set(item.id, 0);
    for (const item of rightGroup) banks.set(item.id, 2);

    const order = [ctrl.id, ...leftGroup.map(i => i.id), ...rightGroup.map(i => i.id)];
    return { banks, order };
  }

  const PROJECT_ID_RE = /^[a-z0-9]{6,16}$/;
  const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

  function isValidProjectId(id) {
    return typeof id === 'string' && PROJECT_ID_RE.test(id);
  }

  function generateProjectId(length = 9) {
    const bytes = new Uint8Array(length);
    if (globalThis.crypto?.getRandomValues) {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    let out = '';
    for (let i = 0; i < length; i++) out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
    return out;
  }

  function bytesToBase64Url(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    const b64 = typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(str) {
    const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
    if (typeof atob === 'function') {
      const binary = atob(b64);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }

  function packShareSnapshot(snapshot) {
    const project = snapshot?.project;
    if (!project || !Array.isArray(project.nodes) || !Array.isArray(project.wires)) {
      throw new Error('Invalid diagram snapshot.');
    }
    const id = isValidProjectId(snapshot.projectId) ? snapshot.projectId : generateProjectId();
    const nodes = project.nodes.map(n => {
      const compact = { i: n.id, t: n.type };
      if (n.pack) compact.p = n.pack;
      if (Number.isFinite(n.ohms)) compact.o = n.ohms;
      if (Array.isArray(n.pinDirections) && n.pinDirections.length) compact.d = n.pinDirections;
      if (Number.isFinite(n.value)) compact.v = n.value;
      if (Number.isFinite(n.distanceCm)) compact.c = n.distanceCm;
      return compact;
    });
    const wires = project.wires.map(w => [w.from, w.pin, w.to, w.toPin ?? 0]);
    const pos = {};
    for (const [k, v] of Object.entries(snapshot.positions || {})) {
      if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) {
        pos[k] = [Math.round(v.x), Math.round(v.y)];
      }
    }
    const packed = {
      v: 1,
      id,
      n: String(snapshot.name || project.name || 'Shared circuit').slice(0, 80),
      nodes,
      wires
    };
    if (Object.keys(pos).length) packed.pos = pos;
    if (snapshot.assignedBanks && Object.keys(snapshot.assignedBanks).length) packed.b = snapshot.assignedBanks;
    if (snapshot.wireColors && Object.keys(snapshot.wireColors).length) packed.col = snapshot.wireColors;
    return packed;
  }

  function unpackShareSnapshot(packed, registry, makeNode) {
    if (!packed || typeof packed !== 'object' || !Array.isArray(packed.nodes) || !Array.isArray(packed.wires)) {
      throw new Error('Unreadable shared project data.');
    }
    if (!packed.nodes.length || packed.nodes.length > 150 || packed.wires.length > 600) {
      throw new Error('Shared project exceeds size limits.');
    }
    const nodes = packed.nodes.map(item => {
      if (!item || typeof item.i !== 'string' || typeof item.t !== 'string') {
        throw new Error('Invalid component in shared project.');
      }
      const node = makeNode(item.i, item.t, registry);
      if (typeof item.p === 'string') node.pack = item.p;
      if (Number.isFinite(item.o)) node.ohms = item.o;
      if (Array.isArray(item.d)) node.pinDirections = item.d.slice();
      if (Number.isFinite(item.v)) node.value = item.v;
      if (Number.isFinite(item.c)) node.distanceCm = item.c;
      return node;
    });
    const wires = packed.wires.map(tuple => {
      if (!Array.isArray(tuple) || tuple.length < 4) throw new Error('Invalid wire in shared project.');
      return { from: String(tuple[0]), pin: Number(tuple[1]), to: String(tuple[2]), toPin: Number(tuple[3]) };
    });
    const positions = {};
    for (const [k, pair] of Object.entries(packed.pos || {})) {
      if (Array.isArray(pair) && Number.isFinite(pair[0]) && Number.isFinite(pair[1])) {
        positions[k] = { x: pair[0], y: pair[1] };
      }
    }
    const projectId = isValidProjectId(packed.id) ? packed.id : generateProjectId();
    const name = typeof packed.n === 'string' && packed.n.trim() ? packed.n.trim().slice(0, 80) : 'Shared circuit';
    return {
      projectId,
      name,
      sequence: nodes.length,
      project: { name: 'Blockcraft', boards: [], nodes, wires },
      positions,
      assignedBanks: packed.b && typeof packed.b === 'object' ? packed.b : {},
      remarks: {},
      wireColors: packed.col && typeof packed.col === 'object' ? packed.col : {}
    };
  }

  async function compressBytes(bytes) {
    if (typeof CompressionStream !== 'function') return null;
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function decompressBytes(bytes) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('This browser cannot decompress shared links.');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function encodeSharePayload(snapshot) {
    const packed = packShareSnapshot(snapshot);
    const jsonBytes = new TextEncoder().encode(JSON.stringify(packed));
    try {
      const zipped = await compressBytes(jsonBytes);
      if (zipped && zipped.length < jsonBytes.length) {
        return { projectId: packed.id, token: 'z.' + bytesToBase64Url(zipped) };
      }
    } catch { /* fall back to uncompressed base64url */ }
    return { projectId: packed.id, token: 'j.' + bytesToBase64Url(jsonBytes) };
  }

  async function decodeSharePayload(token, registry, makeNode) {
    if (typeof token !== 'string' || token.length < 4 || token.length > 65536) {
      throw new Error('Invalid share link.');
    }
    const prefix = token.slice(0, 2);
    const body = token.slice(2);
    let rawBytes;
    if (prefix === 'z.') {
      rawBytes = await decompressBytes(base64UrlToBytes(body));
    } else if (prefix === 'j.') {
      rawBytes = base64UrlToBytes(body);
    } else {
      throw new Error('Unsupported share link format.');
    }
    const packed = JSON.parse(new TextDecoder().decode(rawBytes));
    return unpackShareSnapshot(packed, registry, makeNode);
  }

  const api = {
    assignRefDesignators,
    extractNetlist,
    runErcDrc,
    buildBom,
    formatBomCsv,
    formatKiCadNetlist,
    computeOptimalFloorplan,
    isValidProjectId,
    generateProjectId,
    packShareSnapshot,
    unpackShareSnapshot,
    encodeSharePayload,
    decodeSharePayload
  };
  root.BlockcraftEDA = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
