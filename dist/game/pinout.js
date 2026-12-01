/* Blockcraft's 2D workbench. All wire endpoints come from the Canvas model. */
(() => {
  'use strict';
  const pinoutDataUrl = document.currentScript?.src
    ? new URL('pinout-data.json', document.currentScript.src).href
    : 'game/pinout-data.json';
  const $ = id => document.getElementById(id);
  const registry = window.ComponentRegistry;
  const model = RobotModel;
  const { makeNode, applyPlan } = window.BlockcraftPinout;
  const { pitch, clearance, planCrossings, crossingHeight, allocateTracks, createFreeRouter, computeSchematicTopology } = window.BlockcraftRouting;
  const { extractNetlist, runErcDrc, buildBom, formatBomCsv, formatKiCadNetlist, computeOptimalFloorplan, isValidProjectId, generateProjectId, encodeSharePayload, decodeSharePayload } = window.BlockcraftEDA;
  const gutterStyles = ['--wire-left', '--wire-middle', '--wire-right'];
  const hotbar = $('hotbar');
  const blocks = $('blocks');
  const surface = $('scene');
  const sceneSizer = $('sceneSizer');
  const viewport = $('viewport');
  const canvas = $('wires');
  const pen = canvas.getContext('2d');
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  const workbench = 'codex';
  const isRealCatalogPart = def => Boolean(def && /^(adafruit|pololu)-/.test(def.id) && def.enabled !== false && (def.pins?.length || 0) >= 2);
  const wireColors = { signal: '#ffca6c', power: '#ff8a7d', ground: '#82cffa' };
  const uniqueWirePalette = ['#ff4fd8', '#22f5e6', '#a6ff3d', '#c084fc', '#ff7b29', '#38f9a5', '#ff6b9d', '#f5f240', '#70a1ff', '#00e5ff'];
  const MIN_ZOOM = 0.55;
  const MAX_ZOOM = 1.65;
  let catalog = [];
  let demos = [];
  let missions = new Map();
  let savedDiagrams = new Map();
  let initialAutosave = null;
  let currentProjectId = '';
  let autosaveTimer = 0;
  const AUTOSAVE_KEY = 'mcc-blockcraft-pinout-autosave-v1';
  const SAVED_LIST_KEY = 'mcc-blockcraft-pinout-saved-v1';
  const LLM_KEY = 'mcc-blockcraft-pinout-llm-v1';
  const LLM_PROVIDER_META = {
    openai: { label: 'OpenAI', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4.1-mini' },
    anthropic: { label: 'Claude', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-sonnet-4-20250514' },
    gemini: { label: 'Gemini', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', defaultModel: 'gemini-2.5-flash' },
    openrouter: { label: 'OpenRouter', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'openai/gpt-4.1-mini' },
    groq: { label: 'Groq', protocol: 'openai', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'llama-3.3-70b-versatile' },
    xai: { label: 'xAI', protocol: 'openai', baseUrl: 'https://api.x.ai/v1', defaultModel: 'grok-3-mini' },
    deepseek: { label: 'DeepSeek', protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat' },
    mistral: { label: 'Mistral', protocol: 'openai', baseUrl: 'https://api.mistral.ai/v1', defaultModel: 'mistral-small-latest' },
    together: { label: 'Together', protocol: 'openai', baseUrl: 'https://api.together.xyz/v1', defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo' },
    fireworks: { label: 'Fireworks', protocol: 'openai', baseUrl: 'https://api.fireworks.ai/inference/v1', defaultModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct' },
    custom: { label: 'Custom LLM', protocol: 'openai', baseUrl: '', defaultModel: 'gpt-4o-mini' }
  };
  let llmConfig = null;
  let localLlmProxyAvailable = false;
  let bridgeVersion = '';
  let project;
  let mission;
  let activeMissionKey = workbench;
  let selection;
  let selectedPin;
  let bridgeReady = false;
  let useImagesAvailable = false;
  let useImageUnavailableReason = '';
  let scraperAvailable = false;
  let missingHistoryAvailable = false;
  let searchLogTimer = 0;
  const recordedSearches = new Set();
  let catalogEtag = '';
  let catalogRefresh = null;
  let starterDefinitions = new Map();
  let missing = null;
  let boardSuggestion = null;
  let lookup = null;
  let message = '';
  let revealed = new Set();
  let proposal = null;
  let waiting = null;
  let sequence = 0;
  let hotbarVersion = '';
  let frame = 0;
  let routes = [];
  const gutterMinimums = [0, 0, 0];
  const pads = new Map();
  const cards = new Map();
  const pinControls = new Map();
  const cardRecords = new Map();
  const assignedBanks = new Map();
  const nodeRemarks = new Map();
  let bankEls = [];
  const positions = new Map();
  const useImages = new WeakMap();
  let useImageRequest = null;
  const transforms = new WeakMap();
  let drag = null;
  let dragFrame = 0;
  let clickAfterDrag = null;
  let pan = null;
  let panFrame = 0;
  let inertiaFrame = 0;
  let zoom = 1;
  let zoomAnimFrame = 0;
  const activeTouches = new Map();
  let pinch = null;
  let viewWidth = 0;
  let viewHeight = 0;
  let canvasPixelWidth = 0;
  let canvasPixelHeight = 0;
  let canvasLogicalWidth = 0;
  let canvasLogicalHeight = 0;
  let canvasScale = 1;
  let renderedPaths = [];
  let renderedJunctions = [];
  let renderedPowerFlags = [];
  let renderedNetLabels = [];
  let pcbLayerMode = false;
  let showNetLabels = true;
  let powerRailFlagsMode = false;
  let animFrame = 0;
  const wireAnimations = new WeakMap();
  const snakeBursts = new WeakMap();
  const wireCustomColors = new Map();
  let wireColorCursor = 0;
  let wireTap = null;
  let wireDrag = null;
  let wireDragFrame = 0;
  let ignorePinClickUntil = 0;
  let longPress = null;
  let activeMenu = null;

  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function button(label, className, click) {
    const el = element('button', '', className);
    el.type = 'button';
    el.addEventListener('click', click);
    el.append(element('span', label));
    return el;
  }

  function formatOhms(ohms) {
    if (!Number.isFinite(ohms)) return '';
    if (ohms >= 1000000) return Number((ohms / 1000000).toPrecision(3)) + ' MΩ';
    if (ohms >= 1000) return Number((ohms / 1000).toPrecision(3)) + ' kΩ';
    return Number(ohms.toPrecision(3)) + ' Ω';
  }

  function caption(node, short = false) {
    const def = registry.get(node.type);
    if (node.type === 'resistor' && Number.isFinite(node.ohms)) return formatOhms(node.ohms) + ' Resistor';
    const variant = def?.variants?.find(item => item.id === node.pack);
    return variant?.name || (short ? def?.label : def?.name) || def?.name || node.type;
  }

  function titleFor(node) {
    const label = caption(node, true);
    const peers = project.nodes.filter(item => item.type === node.type && item.pack === node.pack && item.ohms === node.ohms);
    return peers.length > 1 ? label + ' ' + (peers.findIndex(item => item.id === node.id) + 1) : label;
  }

  function shape(node) {
    const def = registry.get(node.type);
    return def?.renderer === 'generic' ? 'chip' : def?.renderer || node.type;
  }

  function partArt(node, lazy = false) {
    const art = element('span', '', 'block-art');
    art.setAttribute('aria-hidden', 'true');
    art.append(element('i', '', 'glyph'));

    const def = registry.get(node.type);
    const variant = def?.variants?.find(item => item.id === node.pack);
    const asset = variant?.assetUrl || def?.visual?.assetUrl;
    if (typeof asset !== 'string' || !asset) return art;

    let url;
    try { url = new URL(asset, document.baseURI); }
    catch { return art; }
    if (url.origin !== location.origin && url.protocol !== 'https:') return art;

    const img = element('img', '', 'part-photo');
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    if (lazy) img.loading = 'lazy';
    img.addEventListener('load', () => art.classList.add('photo-ready'), { once: true });
    img.addEventListener('error', () => {
      // Older Adafruit entries can store a named path for a photo served by product number.
      const product = /^https:\/\/www\.adafruit\.com\/product\/(\d+)\/?$/.exec(def?.visual?.imageSource || '');
      if (product && url.origin === location.origin && url.pathname.startsWith('/local-assets/')) {
        const canonical = new URL('/local-assets/' + product[1] + '.jpg', url).href;
        if (img.src !== canonical) {
          img.src = canonical;
          return;
        }
      }
      img.remove();
    });
    img.src = url.href;
    art.append(img);
    return art;
  }

  function colorOf(pin) {
    if (pin.kind.includes('ground')) return 'ground';
    if (pin.kind.includes('power')) return 'power';
    return 'signal';
  }

  function wiresFor(id, pin) {
    const matches = (node, index) => node === id && (pin === undefined || pin === index);
    return project.wires.filter(wire => matches(wire.from, wire.pin) || matches(wire.to, wire.toPin ?? 0));
  }

  function queueWireSnakes(wires, originNode) {
    if (!wires.length) return;
    const now = performance.now();
    let freshIndex = 0;
    let burstIndex = 0;
    for (const wire of wires) {
      const reverse = Boolean(originNode && wire.to === originNode && wire.from !== originNode);
      if (!wireAnimations.has(wire)) {
        wireAnimations.set(wire, { start: now + freshIndex * 90, reverse });
        freshIndex++;
      } else {
        snakeBursts.set(wire, { start: now + burstIndex * 55, reverse });
        burstIndex++;
      }
    }
  }

  function reveal(id, pin) {
    const matched = wiresFor(id, pin);
    const newlyAdded = [];
    for (const wire of matched) {
      if (!revealed.has(wire)) {
        revealed.add(wire);
        newlyAdded.push(wire);
      }
    }
    queueWireSnakes(newlyAdded.length ? newlyAdded : matched, id);
  }

  function choose(id, pin, ask = true) {
    if (missing && missing.target !== id && !lookup) missing = null;
    selection = id;
    selectedPin = pin;
    message = '';
    reveal(id, pin);
    updateView();
    if (pin !== undefined) {
      $('buildUses').open = false;
      $('pinDetails').open = true;
    }
    if (mission !== workbench || !ask || pin !== undefined || wiresFor(id).length || id === project.nodes[0].id) return;
    if (proposal || waiting) return;
    void requestPinout(id);
  }

  function addFromHotbar(type) {
    const previous = project.nodes.find(node => node.type === type && !wiresFor(node.id).length);
    if (previous) {
      choose(previous.id);
      return;
    }
    if (waiting || proposal) {
      message = '';
      updateStatus();
      return;
    }
    if (project.nodes.length >= 150) {
      message = 'Workbench is full. Reset it to start another circuit.';
      updateStatus();
      return;
    }
    const id = 'block' + (++sequence);
    const node = makeNode(id, type, registry);
    project.nodes.push(node);
    const adjustable = registry.get(type)?.adjustableOutput;
    choose(id, undefined, !adjustable);
    if (adjustable) {
      $('buildUses').open = false;
      $('pinDetails').open = true;
    }
    const added = cards.get(id);
    if (added) added.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    scheduleAutosave();
  }

  function slot(node, label, action, badge = '') {
    const el = button(label, 'slot', action);
    el.dataset.shape = shape(node);
    el.title = badge === 'ADD NEXT' ? 'Add required part: ' + caption(node) : caption(node);
    el.prepend(partArt(node, !badge));
    if (badge) {
      el.classList.add('recommended');
      el.prepend(element('small', badge));
    }
    if (node.id) el.classList.toggle('selected', node.id === selection);
    return el;
  }

  function matchingParts(query) {
    return query ? catalog.filter(def => [def.name, def.label, def.id, def.category, def.partNumber]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(query))) : catalog;
  }

  function renderHotbar() {
    const scroll = hotbar.scrollLeft;
    const items = [];
    if (mission === workbench) {
      const next = proposal?.result.additions[proposal.approved];
      const parsed = parseOmniInput($('partSearch').value);
      const query = parsed.mode === 'search' ? parsed.query.toLowerCase() : '';
      const found = lookup?.part;
      const rec = activeBoardRecommendation();
      const swapDef = rec ? registry.get(rec.boardId) : null;
      const version = JSON.stringify([query, next?.id, next?.type, found?.id, swapDef?.id, rec?.targetId || '']);
      if (hotbarVersion === version) return;
      hotbarVersion = version;
      if (swapDef) {
        const swapSlot = slot(
          { type: swapDef.id },
          swapDef.label || swapDef.name,
          () => swapMainBoard(swapDef.id, { autoWireTarget: rec?.targetId || null }),
          'SWAP BOARD'
        );
        if (rec?.reason) swapSlot.title = 'Swap main board: ' + rec.reason;
        items.push(swapSlot);
      }
      if (next) items.push(slot(next, caption(next, true), acceptSupport, 'ADD NEXT'));
      if (found) items.push(slot({ type: found.id }, found.label || found.name, useFoundPart, 'SCRAPED PART'));
      for (const def of matchingParts(query)) {
        const controller = project.nodes[0];
        const action = controller.type === def.id ? () => choose(controller.id) : () => addFromHotbar(def.id);
        items.push(slot({ type: def.id }, def.label || def.name, action));
      }
    } else {
      for (const node of project.nodes) items.push(slot(node, titleFor(node), () => choose(node.id)));
    }
    if (!items.length) items.push(element('p', 'No matching blocks.'));
    hotbar.replaceChildren(...items);
    hotbar.scrollLeft = proposal || lookup?.part || activeBoardRecommendation() ? 0 : scroll;
  }

  function pinSide(pin, index, total, singleSide = 0) {
    if (pin.side === 'left' || pin.side === 'right') return Number(pin.side === 'right');
    if (Number.isFinite(pin.x)) return Number(pin.x >= 0.5);
    return total > 1 ? Number(index >= Math.ceil(total / 2)) : singleSide;
  }

  function workbenchBanks(nodes) {
    const circuit = proposal?.result.project || project;
    const controller = nodes[0];
    const pins = model.pins(circuit, controller);
    const surrounding = new Set(nodes.slice(1).map(node => node.id));
    const placement = new Map([[controller.id, 1]]);
    const counts = [0, 0, 0];
    function assign(id, bank) {
      placement.set(id, bank);
      assignedBanks.set(id, bank);
      counts[bank]++;
    }
    // Keep already-mounted blocks in their current bank so adding a part never reshuffles the board.
    for (const id of surrounding) {
      if (assignedBanks.has(id)) assign(id, assignedBanks.get(id));
    }
    const sideVotes = new Map();
    const neighbors = new Map();
    for (const wire of circuit.wires) {
      const fromController = wire.from === controller.id;
      if (fromController || wire.to === controller.id) {
        const id = fromController ? wire.to : wire.from;
        if (!surrounding.has(id) || placement.has(id)) continue;
        const index = fromController ? wire.pin : wire.toPin ?? 0;
        const pin = pins[index];
        if (!pin) continue;
        const side = pinSide(pin, index, pins.length);
        const weight = ['ground', 'power', 'power-input'].includes(pin.kind) ? 1 : 2;
        sideVotes.set(id, (sideVotes.get(id) || 0) + (side ? weight : -weight));
      } else if (surrounding.has(wire.from) && surrounding.has(wire.to)) {
        for (const [id, neighbor] of [[wire.from, wire.to], [wire.to, wire.from]]) {
          if (!neighbors.has(id)) neighbors.set(id, new Set());
          neighbors.get(id).add(neighbor);
        }
      }
    }
    for (const [id, votes] of sideVotes) if (votes && !placement.has(id)) assign(id, votes > 0 ? 2 : 0);
    for (const [id, bank] of placement) {
      for (const neighbor of neighbors.get(id) || []) {
        if (!placement.has(neighbor)) assign(neighbor, bank);
      }
    }
    for (const id of surrounding) {
      if (!placement.has(id)) assign(id, counts[2] <= counts[0] ? 2 : 0);
    }
    return placement;
  }

  function rebuildRoutes(centered) {
    routes = [];
    const branches = new Map();
    for (const wire of revealed) {
      const from = pads.get(wire.from)?.[wire.pin];
      const to = pads.get(wire.to)?.[wire.toPin ?? 0];
      if (!from || !to) continue;
      const route = { wire, from: { ...from }, to: { ...to } };
      routes.push(route);
      for (const endpoint of [route.from, route.to]) {
        if (!branches.has(endpoint.pad)) branches.set(endpoint.pad, []);
        branches.get(endpoint.pad).push(endpoint);
      }
    }
    for (const endpoints of branches.values()) {
      const step = Math.min(5, 14 / Math.max(1, endpoints.length - 1));
      endpoints.forEach((endpoint, index) => {
        endpoint.branch = (index - (endpoints.length - 1) / 2) * step;
      });
    }
    for (const card of cards.values()) card.style.marginBlockStart = '';
    const crossings = centered ? new Map() : planCrossings(routes);
    surface.style.setProperty('--wire-top', (crossings.get(null) || 0) * pitch + 'px');
    for (const [card, count] of crossings) {
      if (card) card.style.marginBlockStart = (2 * count + 1) * pitch + 'px';
    }
  }

  function buildCardRecord(node, bank, staged, wired, animateIn) {
    const card = element('article', '', animateIn ? 'block block-enter' : 'block');
    card.dataset.node = node.id;
    card.dataset.shape = shape(node);
    card.classList.toggle('movable', !staged);
    card.classList.toggle('selected', node.id === selection);
    card.classList.toggle('staged', staged);
    const label = staged ? caption(node, true) : titleFor(node);
    const header = button(label, 'block-title', () => choose(node.id));
    header.disabled = staged;
    header.title = 'Drag to move or use arrow keys';
    header.setAttribute('aria-label', 'Select or move ' + label);
    card.append(header);
    const picture = element('button', '', 'block-main');
    picture.type = 'button';
    picture.disabled = staged;
    picture.title = label;
    picture.setAttribute('aria-label', 'Select ' + label);
    picture.setAttribute('aria-pressed', String(node.id === selection));
    picture.addEventListener('click', () => choose(node.id));
    picture.append(partArt(node));
    const pins = model.pins(project, node);
    const rails = [element('div', '', 'rail left'), element('div', '', 'rail right')];
    const rows = element('div', '', 'rails');
    const entries = pins.map((pin, idx) => ({ pin, index: idx }));
    entries.sort((a, b) => (a.pin.position ?? a.index) - (b.pin.position ?? b.index));
    const nodePads = [];
    const nodeControls = [];
    for (const entry of entries) {
      const { pin, index: pinIndex } = entry;
      const side = pinSide(pin, pinIndex, pins.length, Number(bank === 0));
      const pinLabel = pin.gpio == null ? pin.name : pin.name + ' · GPIO' + pin.gpio;
      const control = button(pin.name, 'pin ' + colorOf(pin), () => choose(node.id, pinIndex));
      control.dataset.node = node.id;
      control.dataset.pin = String(pinIndex);
      control.disabled = staged;
      control.title = pinLabel + (pin.note ? ' · ' + pin.note : '');
      control.setAttribute('aria-label', caption(node) + ', ' + pinLabel + (pin.id !== pin.name ? ' (' + pin.id + ')' : ''));
      control.lastChild.className = 'pin-name';
      const pad = element('i');
      control.prepend(pad);
      control.classList.toggle('wired', !staged && wired.has(node.id + ':' + pinIndex));
      control.classList.toggle('reserved', pin.kind === 'reserved');
      control.classList.toggle('active', node.id === selection && pinIndex === selectedPin);
      rails[side].append(control);
      nodePads[pinIndex] = { pad, card, bank, side, lane: bank + side };
      nodeControls[pinIndex] = control;
    }
    rows.append(rails[0], picture, rails[1]);
    card.append(rows);
    return { card, bank, header, picture, nodePads, nodeControls };
  }

  function updateCardRecord(record, node, staged, wired) {
    const { card, header, picture, nodeControls } = record;
    const isSelected = node.id === selection;
    const label = staged ? caption(node, true) : titleFor(node);
    card.classList.toggle('movable', !staged);
    card.classList.toggle('staged', staged);
    card.classList.toggle('selected', isSelected);
    header.disabled = staged;
    if (header.firstChild && header.firstChild.textContent !== label) header.firstChild.textContent = label;
    header.setAttribute('aria-label', 'Select or move ' + label);
    picture.disabled = staged;
    picture.title = label;
    picture.setAttribute('aria-label', 'Select ' + label);
    picture.setAttribute('aria-pressed', String(isSelected));
    for (let pinIndex = 0; pinIndex < nodeControls.length; pinIndex++) {
      const control = nodeControls[pinIndex];
      if (!control) continue;
      control.disabled = staged;
      control.classList.toggle('wired', !staged && wired.has(node.id + ':' + pinIndex));
      control.classList.toggle('active', isSelected && pinIndex === selectedPin);
    }
  }

  function renderScene() {
    const centered = mission === workbench;
    const bankCount = centered ? 3 : 2;
    const hadMountedCards = cardRecords.size > 0;
    if (bankEls.length !== bankCount) {
      bankEls = Array.from({ length: bankCount }, () => element('div', '', 'bank'));
      blocks.replaceChildren(...bankEls);
      cardRecords.clear();
      cards.clear();
      pads.clear();
      pinControls.clear();
    }

    const nodes = [...project.nodes, ...(proposal?.result.additions.slice(0, proposal.approved) || [])];
    const placement = centered ? workbenchBanks(nodes) : null;
    const wired = new Set([...revealed].flatMap(wire => [wire.from + ':' + wire.pin, wire.to + ':' + (wire.toPin ?? 0)]));
    const activeIds = new Set(nodes.map(node => node.id));

    // Remove only cards that are no longer in the circuit.
    for (const [id, record] of cardRecords) {
      if (activeIds.has(id)) continue;
      record.card.remove();
      cardRecords.delete(id);
      cards.delete(id);
      pads.delete(id);
      pinControls.delete(id);
      assignedBanks.delete(id);
    }

    let structureChanged = false;
    const newlyMounted = [];
    nodes.forEach((node, index) => {
      const bank = placement?.get(node.id) ?? index % 2;
      const staged = index >= project.nodes.length;
      const key = JSON.stringify([node.type, node.pack || '', bank, node.pinDirections || null]);
      const existing = cardRecords.get(node.id);
      if (existing && existing.key === key) {
        updateCardRecord(existing, node, staged, wired);
        return;
      }
      structureChanged = true;
      const isFresh = !existing;
      const record = buildCardRecord(node, bank, staged, wired, hadMountedCards && isFresh);
      record.key = key;
      if (existing) {
        existing.card.replaceWith(record.card);
      } else {
        bankEls[bank].append(record.card);
        if (!positions.has(node.id)) newlyMounted.push(node.id);
      }
      cardRecords.set(node.id, record);
      cards.set(node.id, record.card);
      pads.set(node.id, record.nodePads);
      pinControls.set(node.id, record.nodeControls);
    });

    rebuildRoutes(centered);
    if (structureChanged) {
      syncSceneScale();
      applySavedPositions();
      if (newlyMounted.length && (hadMountedCards || positions.size)) avoidOverlapForNewCards(newlyMounted);
    }
    scheduleDraw();
  }

  function pinDescription(node, index) {
    const pin = model.pins(project, node)[index];
    return (pin?.name || 'Pin') + (pin?.gpio != null ? ' / GPIO' + pin.gpio : '');
  }

  function shortReason(summary) {
    const line = summary.trim().split(/\r?\n|(?<=[.!?])\s+/)[0];
    return line.length <= 100 ? line : line.slice(0, 99).replace(/\s+\S*$/, '') + '…';
  }

  function renderDetails() {
    const details = $('detail');
    const node = project.nodes.find(item => item.id === selection);
    details.replaceChildren();
    if (!node) {
      details.append(element('p', 'Click a component or a pin to inspect its connections.'));
      const note = missions.get(mission)?.realWorldNotes;
      if (note) details.append(element('p', note));
      return;
    }
    details.append(element('h3', caption(node)));
    const def = registry.get(node.type);
    if (mission === workbench && selectedPin === undefined) {
      if (node.id === project.nodes[0]?.id) {
        const boards = controllerBoards();
        if (boards.length > 1) {
          const boardPicker = element('select');
          boardPicker.setAttribute('aria-label', 'Main board');
          for (const board of boards) {
            const option = element('option', board.label || board.name);
            option.value = board.id;
            boardPicker.append(option);
          }
          boardPicker.value = node.type;
          boardPicker.disabled = Boolean(waiting || proposal);
          boardPicker.addEventListener('change', () => {
            if (waiting || proposal || boardPicker.value === project.nodes[0]?.type) return;
            swapMainBoard(boardPicker.value);
          });
          details.append(boardPicker);
        }
      } else if (isControllerBoard(def) && node.type !== project.nodes[0]?.type) {
        const promote = button('Use as main board', '', () => swapMainBoard(node.type, { removeNodeId: node.id }));
        promote.disabled = Boolean(waiting || proposal);
        details.append(promote);
      }
      const rec = activeBoardRecommendation();
      if (rec && (node.id === project.nodes[0]?.id || rec.targetId === node.id)) {
        const swapDef = registry.get(rec.boardId);
        if (swapDef) {
          if (rec.reason) details.append(element('p', 'Recommended board: ' + rec.reason));
          const swapBtn = button('Swap main board to ' + (swapDef.label || swapDef.name), '', () =>
            swapMainBoard(swapDef.id, { autoWireTarget: rec.targetId || null }));
          swapBtn.disabled = Boolean(waiting || proposal);
          details.append(swapBtn);
        }
      }
    }
    if (mission === workbench && node.type === 'resistor' && selectedPin === undefined) {
      const ohmsInput = element('input');
      ohmsInput.type = 'number';
      ohmsInput.min = '1';
      ohmsInput.max = '10000000';
      ohmsInput.step = 'any';
      ohmsInput.value = String(node.ohms ?? 220);
      ohmsInput.setAttribute('aria-label', 'Resistance in ohms');
      ohmsInput.placeholder = 'Ohms (e.g. 560)';
      ohmsInput.disabled = Boolean(waiting || proposal);
      ohmsInput.addEventListener('change', () => {
        const value = Number(ohmsInput.value);
        if (!Number.isFinite(value) || value < 1 || value > 10000000) return;
        node.ohms = value;
        updateView();
        scheduleAutosave();
      });
      details.append(ohmsInput);
    } else if (mission === workbench && def?.variants?.length > 1 && selectedPin === undefined) {
      const picker = element('select');
      picker.setAttribute('aria-label', def.adjustableOutput ? 'Output voltage' : 'Variant');
      for (const variant of def.variants) {
        const option = element('option', def.adjustableOutput ? variant.voltage : (variant.name || variant.voltage || variant.id));
        option.value = variant.id;
        picker.append(option);
      }
      picker.value = node.pack || def.variants[0].id;
      const locked = Boolean(waiting || proposal || wiresFor(node.id).length);
      picker.disabled = locked;
      picker.addEventListener('change', () => {
        if (waiting || proposal || wiresFor(node.id).length) return;
        node.pack = picker.value;
        updateView();
        scheduleAutosave();
      });
      if (def.adjustableOutput) {
        const draw = button('Draw pinout', '', () => void requestPinout(node.id));
        draw.disabled = locked;
        details.append(picker, draw);
      } else {
        details.append(picker);
      }
    }
    const pin = model.pins(project, node)[selectedPin];
    const savedRemark = proposal?.target === node.id ? proposal.summary : nodeRemarks.get(node.id);
    if (savedRemark) details.append(element('p', 'Codex: ' + savedRemark));
    if (pin) {
      details.append(element('p', pinDescription(node, selectedPin) + ' · ' + pin.kind));
      if (pin.note) details.append(element('p', pin.note));
    }
    const connected = wiresFor(node.id, selectedPin).filter(wire => revealed.has(wire));
    const list = element('ul');
    for (const wire of connected) {
      const source = project.nodes.find(item => item.id === wire.from);
      const target = project.nodes.find(item => item.id === wire.to);
      const labels = [titleFor(source) + ' ' + pinDescription(source, wire.pin), titleFor(target) + ' ' + pinDescription(target, wire.toPin ?? 0)];
      const item = element('li', '', model.wireRole(project, wire));
      const row = element('span', '', 'wire-item-row');
      row.append(element('span', labels.join(' ↔ ')));
      if (mission === workbench) {
        const rm = button('×', 'wire-remove', event => {
          event.stopPropagation();
          removeWire(wire);
        });
        rm.title = 'Remove wire';
        rm.setAttribute('aria-label', 'Remove wire ' + labels.join(' to '));
        row.append(rm);
      }
      item.append(row);
      list.append(item);
    }
    if (list.childElementCount) details.append(list);
    else details.append(element('p', pin?.kind === 'reserved' ? 'Reserved terminal.' : 'No route drawn for this selection.'));
    const notes = missions.get(mission)?.realWorldNotes || def?.help;
    if (notes) details.append(element('p', notes));
    for (const source of [def?.source, ...(def?.sources || [])]) {
      if (typeof source?.url !== 'string' || !source.url.startsWith('https://')) continue;
      const link = element('a', source.label || 'Part documentation');
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      details.append(link);
    }
  }

  function updateStatus() {
    const progress = $('progress');
    const tally = revealed.size + (revealed.size === 1 ? ' wire' : ' wires');
    const complete = mission !== workbench && revealed.size === project.wires.length;
    let text = complete ? 'Circuit complete · ' + tally : revealed.size + ' / ' + project.wires.length + ' wires found';
    if (mission === workbench) {
      const onlyStarterPower = project.nodes.length === 2 && project.nodes[1]?.id === 'power';
      const boardName = caption(project.nodes[0], true);
      text = onlyStarterPower
        ? boardName + ' powered · Tap a part below or drag pins to wire'
        : revealed.size ? tally + ' drawn · Drag between pins to wire' : 'Tap a part below or drag between pins to wire';
    }
    if (waiting) {
      const planner = llmConfig ? (LLM_PROVIDER_META[llmConfig.provider]?.label || 'AI') : 'Codex';
      text = planner + ' is finding pins for ' + caption(project.nodes.find(node => node.id === waiting.id), true) + '…';
    }
    if (proposal) {
      const next = proposal.result.additions[proposal.approved];
      text = caption(next, true) + (proposal.summary ? ' · ' + proposal.summary : ' · Add from the first slot.');
    }
    const rec = activeBoardRecommendation();
    if (rec && !proposal && !waiting) {
      const swapDef = registry.get(rec.boardId);
      if (swapDef && (boardSuggestion || !message)) {
        text = 'Recommended board: ' + (swapDef.label || swapDef.name) + ' · ' + rec.reason;
      }
    }
    const part = missingComponent();
    const scraping = Boolean(lookup && ['queued', 'scraping'].includes(lookup.status));
    const lookupNote = scraping ? 'Scraping product link…'
      : lookup?.part ? 'Scraped part ready · tap the first block below'
      : lookup?.message || '';
    progress.textContent = part?.reason ? 'Part needed' : message || lookupNote || text;
    progress.classList.toggle('complete', complete);
    $('supplierSearch').hidden = !part;
    if (part) {
      $('missingPart').textContent = part.name;
      $('missingReason').textContent = part.reason || (scraperAvailable ? 'Paste product URL above to import' : '');
      $('missingReason').hidden = !$('missingReason').textContent;
      for (const [id, filter] of [['searchWeb', ''], ['searchAdafruit', ' site:adafruit.com/product'], ['searchPololu', ' site:pololu.com/product']]) {
        const url = new URL('https://www.google.com/search');
        url.searchParams.set('q', part.name + filter);
        $(id).href = url.href;
      }
    }
    syncOmniBar();
    renderErcPanel();
  }

  function renderErcPanel() {
    const badge = $('edaBadge');
    const summary = $('ercSummary');
    const listEl = $('ercList');
    if (!badge || !summary || !listEl || !project) return;
    const erc = runErcDrc(project, registry, model);
    const total = erc.errors + erc.warnings;
    if (total === 0) {
      badge.hidden = project.wires.length === 0;
      badge.textContent = '✓';
      badge.className = 'eda-badge';
      summary.textContent = '0 errors · 0 warnings';
      summary.className = 'erc-summary';
      listEl.replaceChildren(element('div', project.wires.length ? 'All ERC / DRC checks passed.' : 'Wire components to run live ERC / DRC checks.', 'erc-ok'));
    } else {
      badge.hidden = false;
      badge.textContent = String(total);
      badge.className = 'eda-badge ' + (erc.errors ? 'err' : 'warn');
      summary.textContent = `${erc.errors} err · ${erc.warnings} warn`;
      summary.className = 'erc-summary ' + (erc.errors ? 'err' : 'warn');
      const frag = document.createDocumentFragment();
      for (const item of erc.items) {
        const btn = element('button', '', 'erc-item' + (item.severity === 'error' ? ' error' : ''));
        btn.type = 'button';
        btn.append(element('strong', (item.severity === 'error' ? '✕ ' : '⚠ ') + item.title), element('span', item.detail));
        btn.addEventListener('click', () => {
          $('edaPanel').open = false;
          if (item.nodeId && project.nodes.some(n => n.id === item.nodeId)) {
            choose(item.nodeId, item.pinIndex, false);
            $('pinDetails').open = true;
          }
        });
        frag.append(btn);
      }
      listEl.replaceChildren(frag);
    }
    const hasNodes = Boolean(project.nodes?.length);
    if ($('cleanLayout')) $('cleanLayout').disabled = mission !== workbench || project.nodes.length < 2;
    if ($('exportBom')) $('exportBom').disabled = !hasNodes;
    if ($('exportNetlist')) $('exportNetlist').disabled = !project.wires?.length;
  }

  function renderUseImage() {
    if (!$('buildUses').open || !project) return;
    const result = useImages.get(project);
    const image = $('useImage');
    const status = $('useImageStatus');
    const generate = $('generateUseImage');
    const connected = project.wires.length > 0;
    const generating = useImageRequest === project;
    $('usePreview').hidden = !result?.url;
    generate.hidden = !connected || !useImagesAvailable || generating || Boolean(result?.url);
    generate.disabled = Boolean(useImageRequest);
    generate.textContent = result?.error ? 'Try again' : 'Imagine this circuit';
    if (result?.url) {
      image.alt = mission === workbench ? 'Concept of a finished device built from this circuit' : 'Concept of ' + project.name;
      if (image.getAttribute('src') !== result.url) image.src = result.url;
      status.textContent = '';
    } else if (!connected) {
      status.textContent = 'Connect parts to imagine what the whole circuit could become.';
    } else if (!useImagesAvailable) {
      status.textContent = useImageUnavailableReason || 'Open this circuit in the local Canvas server to generate an image.';
    } else if (generating) {
      status.textContent = 'Imagining the finished device…';
    } else if (useImageRequest) {
      status.textContent = 'Waiting for another circuit image…';
    } else {
      status.textContent = result?.error || '';
    }
    if (!result?.url) image.removeAttribute('src');
    status.hidden = !status.textContent;
  }

  async function requestUseImage() {
    const circuit = project;
    if (!circuit?.wires.length || useImageRequest || !useImagesAvailable) return;
    useImages.delete(circuit);
    useImageRequest = circuit;
    renderUseImage();
    try {
      const { imageUrl } = await getJSON('/api/codex/pinout-image', {
        ...timeout(250000), method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: { ...circuit, nodes: circuit.nodes.map(({ firmware, ...node }) => node) } })
      });
      if (!/^\/api\/codex\/pinout-image\/[a-f0-9]{64}\.(png|jpg)$/.test(imageUrl)) throw Error('The image is unavailable.');
      useImages.set(circuit, { url: imageUrl });
    } catch (error) {
      useImages.set(circuit, { error: error.message });
    } finally {
      useImageRequest = null;
      renderUseImage();
    }
  }

  function updateView() {
    renderScene();
    renderDetails();
    renderUseImage();
    renderHotbar();
    updateStatus();
  }

  function scheduleDraw() {
    if (!frame) frame = requestAnimationFrame(() => drawWires(false));
  }

  function syncSceneScale() {
    surface.style.transform = zoom === 1 ? '' : `scale(${zoom})`;
    const width = surface.offsetWidth;
    const height = surface.offsetHeight;
    if (width && height) {
      sceneSizer.style.width = Math.ceil(width * zoom) + 'px';
      sceneSizer.style.height = Math.ceil(height * zoom) + 'px';
    }
    const label = $('zoomReset');
    if (label) label.textContent = Math.round(zoom * 100) + '%';
  }

  function cancelZoomAnimation() {
    if (zoomAnimFrame) {
      cancelAnimationFrame(zoomAnimFrame);
      zoomAnimFrame = 0;
    }
  }

  function cancelPanInertia() {
    if (inertiaFrame) {
      cancelAnimationFrame(inertiaFrame);
      inertiaFrame = 0;
    }
  }

  function setZoomAt(nextZoom, clientX, clientY) {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    if (Math.abs(clamped - zoom) < 0.001) return;
    const view = viewport.getBoundingClientRect();
    const relX = (clientX ?? (view.left + view.width / 2)) - view.left;
    const relY = (clientY ?? (view.top + view.height / 2)) - view.top;
    const anchorX = (viewport.scrollLeft + relX) / zoom;
    const anchorY = (viewport.scrollTop + relY) / zoom;
    zoom = clamped;
    syncSceneScale();
    viewport.scrollLeft = Math.max(0, anchorX * zoom - relX);
    viewport.scrollTop = Math.max(0, anchorY * zoom - relY);
    scheduleDraw();
  }

  function centerView(smooth = false) {
    const targetLeft = mission === workbench
      ? Math.max(0, (viewport.scrollWidth - viewport.clientWidth) / 2)
      : Math.max(0, ((blocks.offsetLeft + blocks.offsetWidth / 2) * zoom) - viewport.clientWidth / 2);
    const targetTop = Math.max(0, Math.min(
      Math.max(0, viewport.scrollHeight - viewport.clientHeight),
      (blocks.offsetTop * zoom) - 18
    ));
    if (smooth && typeof viewport.scrollTo === 'function') {
      viewport.scrollTo({ left: targetLeft, top: targetTop, behavior: 'smooth' });
    } else {
      viewport.scrollLeft = targetLeft;
      viewport.scrollTop = targetTop;
    }
  }

  function animateZoomTo(targetZoom, recenter = false) {
    cancelZoomAnimation();
    cancelPanInertia();
    const startZoom = zoom;
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom));
    if (Math.abs(clamped - startZoom) < 0.001) {
      if (recenter) centerView(true);
      return;
    }
    const start = performance.now();
    const duration = 160;
    function step(now) {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setZoomAt(startZoom + (clamped - startZoom) * eased);
      if (t < 1) {
        zoomAnimFrame = requestAnimationFrame(step);
      } else {
        zoomAnimFrame = 0;
        if (recenter) centerView(true);
      }
    }
    zoomAnimFrame = requestAnimationFrame(step);
  }

  function placeCard(card, point) {
    const width = surface.offsetWidth;
    const height = surface.offsetHeight;
    if (!width || !height) return;
    const scene = surface.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const previous = transforms.get(card) || { x: 0, y: 0 };
    const inset = clearance + 5;
    const cardW = box.width / zoom;
    const cardH = box.height / zoom;
    const x = Math.max(inset, Math.min(point.x, width - cardW - inset));
    const y = Math.max(inset, Math.min(point.y, height - cardH - inset));
    const dx = x - (box.left - scene.left) / zoom + previous.x;
    const dy = y - (box.top - scene.top) / zoom + previous.y;
    if (Math.abs(dx - previous.x) > 0.01 || Math.abs(dy - previous.y) > 0.01) {
      card.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      transforms.set(card, { x: dx, y: dy });
    }
    card.classList.add('moved');
  }

  function ensureSceneHeight(minHeight) {
    const needed = Math.ceil(minHeight);
    if (needed > surface.offsetHeight) {
      surface.style.setProperty('--scene-min-height', needed + 'px');
      syncSceneScale();
    }
  }

  function rectsOverlap(a, b, gap = 24) {
    return a.left < b.right + gap && a.right + gap > b.left &&
      a.top < b.bottom + gap && a.bottom + gap > b.top;
  }

  function avoidOverlapForNewCards(newIds) {
    if (!newIds.length) return;
    const width = surface.offsetWidth;
    if (!width) return;
    const scene = surface.getBoundingClientRect();
    const invZoom = 1 / zoom;
    const newSet = new Set(newIds);
    const placed = [];
    for (const [id, card] of cards) {
      if (newSet.has(id)) continue;
      const box = card.getBoundingClientRect();
      placed.push({
        left: (box.left - scene.left) * invZoom,
        top: (box.top - scene.top) * invZoom,
        right: (box.right - scene.left) * invZoom,
        bottom: (box.bottom - scene.top) * invZoom
      });
    }
    const gap = 28;
    const inset = clearance + 5;
    for (const id of newIds) {
      const card = cards.get(id);
      if (!card) continue;
      const box = card.getBoundingClientRect();
      const w = box.width * invZoom;
      const h = box.height * invZoom;
      let x = Math.max(inset, Math.min((box.left - scene.left) * invZoom, width - w - inset));
      let y = Math.max(inset, (box.top - scene.top) * invZoom);
      let candidate = { left: x, top: y, right: x + w, bottom: y + h };
      let shifted = false;
      for (let tries = 0; tries < 40; tries++) {
        const blocker = placed.find(other => rectsOverlap(candidate, other, gap));
        if (!blocker) break;
        shifted = true;
        y = blocker.bottom + gap;
        candidate = { left: x, top: y, right: x + w, bottom: y + h };
      }
      if (shifted) {
        ensureSceneHeight(y + h + 160);
        placeCard(card, { x, y });
        positions.set(id, { x, y });
      }
      placed.push(candidate);
    }
  }

  function applySavedPositions() {
    if (!positions.size) return;
    let maxNeededHeight = 0;
    for (const [id, point] of positions) {
      const card = cards.get(id);
      if (!card) continue;
      const h = card.getBoundingClientRect().height / zoom;
      if (point.y + h + 120 > maxNeededHeight) maxNeededHeight = point.y + h + 120;
    }
    if (maxNeededHeight > surface.offsetHeight) ensureSceneHeight(maxNeededHeight);
    const width = surface.offsetWidth;
    const height = surface.offsetHeight;
    if (!width || !height) return;
    const scene = surface.getBoundingClientRect();
    const inset = clearance + 5;
    // Batch all layout reads before any transform writes to prevent layout thrashing.
    const updates = [];
    for (const [id, point] of positions) {
      const card = cards.get(id);
      if (!card) continue;
      const box = card.getBoundingClientRect();
      const previous = transforms.get(card) || { x: 0, y: 0 };
      const cardW = box.width / zoom;
      const cardH = box.height / zoom;
      const x = Math.max(inset, Math.min(point.x, width - cardW - inset));
      const y = Math.max(inset, Math.min(point.y, height - cardH - inset));
      const dx = x - (box.left - scene.left) / zoom + previous.x;
      const dy = y - (box.top - scene.top) / zoom + previous.y;
      updates.push({ card, dx, dy, previous });
    }
    for (const { card, dx, dy, previous } of updates) {
      if (Math.abs(dx - previous.x) > 0.01 || Math.abs(dy - previous.y) > 0.01) {
        card.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        transforms.set(card, { x: dx, y: dy });
      }
      card.classList.add('moved');
    }
  }

  function movableCard(event) {
    const handle = event.target.closest('.block-title, .block-main');
    return handle?.closest('.block.movable');
  }

  function runDragFrame(now) {
    dragFrame = 0;
    if (!drag || !drag.moving) return;
    const card = cards.get(drag.node);
    if (!card) return;

    const dt = drag.lastFrame ? Math.min(48, now - drag.lastFrame) : 16.67;
    drag.lastFrame = now;
    const view = viewport.getBoundingClientRect();
    const edgeZone = 44;
    const edgeVelocity = (point, low, high) => {
      if (point > high - edgeZone) return Math.min(1, (point - (high - edgeZone)) / edgeZone) * 14;
      if (point < low + edgeZone) return -Math.min(1, ((low + edgeZone) - point) / edgeZone) * 14;
      return 0;
    };
    const scrollX = edgeVelocity(drag.clientX, view.left, view.right) * (dt / 16.67);
    const scrollY = edgeVelocity(drag.clientY, view.top, view.bottom) * (dt / 16.67);
    let autoScrolled = false;
    if (scrollX) {
      const prev = viewport.scrollLeft;
      viewport.scrollLeft += scrollX;
      if (viewport.scrollLeft !== prev) autoScrolled = true;
    }
    if (scrollY) {
      const prev = viewport.scrollTop;
      viewport.scrollTop += scrollY;
      if (viewport.scrollTop !== prev) autoScrolled = true;
    }

    const scene = surface.getBoundingClientRect();
    const inset = clearance + 5;
    const rawX = (drag.clientX - scene.left) / zoom - drag.offsetX;
    const rawY = (drag.clientY - scene.top) / zoom - drag.offsetY;
    const x = Math.max(inset, Math.min(rawX, drag.sceneWidth - drag.cardW - inset));
    const y = Math.max(inset, Math.min(rawY, drag.sceneHeight - drag.cardH - inset));
    const dx = x - drag.baseLeft;
    const dy = y - drag.baseTop;
    positions.set(drag.node, { x, y });
    card.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    transforms.set(card, { x: dx, y: dy });
    card.classList.add('moved');

    // Redraw wires in the exact same frame so card and traces stay locked 1:1.
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    drawWires(true);

    if (autoScrolled) {
      dragFrame = requestAnimationFrame(runDragFrame);
    }
  }

  function scheduleDragFrame() {
    if (!dragFrame) dragFrame = requestAnimationFrame(runDragFrame);
  }

  function svgIcon(paths) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const [tag, attrs] of paths) {
      const node = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      svg.append(node);
    }
    return svg;
  }

  function closeBlockMenu() {
    if (!activeMenu) return;
    activeMenu.card.classList.remove('menu-open');
    activeMenu.menu.remove();
    activeMenu = null;
  }

  function cancelLongPress() {
    if (!longPress) return;
    clearTimeout(longPress.timer);
    longPress = null;
  }

  function deleteComponent(nodeId) {
    closeBlockMenu();
    if (mission !== workbench) return;
    const index = project.nodes.findIndex(node => node.id === nodeId);
    if (index <= 0) return;
    const removed = project.nodes[index];
    const label = caption(removed, true);
    const removedWires = project.wires.filter(w => w.from === nodeId || w.to === nodeId);
    const nextNodes = project.nodes.filter(node => node.id !== nodeId);
    const nextWires = project.wires.filter(w => w.from !== nodeId && w.to !== nodeId);
    project = { ...project, nodes: nextNodes, wires: nextWires };
    waiting = null;
    proposal = null;
    for (const wire of removedWires) {
      revealed.delete(wire);
      wireCustomColors.delete(wire);
    }
    positions.delete(nodeId);
    assignedBanks.delete(nodeId);
    nodeRemarks.delete(nodeId);
    if (selection === nodeId) {
      selection = undefined;
      selectedPin = undefined;
    }
    if (missing?.target === nodeId) missing = null;
    if (boardSuggestion?.targetId === nodeId) boardSuggestion = null;
    hotbarVersion = '';
    message = 'Removed ' + label;
    updateView();
    scheduleAutosave();
  }

  const partFamilies = [
    /ultrasonic|sonar|distance|tof|vl53|hc-sr04|rcwl-1601/i,
    /tft|oled|lcd|display|e-?ink|epaper|matrix|7-segment|neopixel/i,
    /motor driver|h-bridge|tb6612|drv88|mp6550|l293|l298|stepper/i,
    /servo|pca9685/i,
    /\bmotor\b|gearmotor/i,
    /microsd|sd card|\bsd\b/i,
    /level shift|level convert|level translat|txb010|bss138|74lvc245/i,
    /buck|boost|regulator|power supply|wall power|battery|lipo|converter/i,
    /capacitor/i,
    /resistor|potentiometer/i,
    /accelerometer|gyro|imu|magnetometer|compass|bme|bmp|temperature|humidity|pressure|lux|light|color|ir receiver|infrared|gps|rtc|timer/i,
    /liquid|etape|moisture|water|soil|fsr|force|flex|strain|load cell/i,
    /button|switch|encoder|joystick|keypad|trellis/i,
    /\bled\b|filament|sequin|buzzer|speaker|piezo/i
  ];

  function findSimilarCompatibleParts(node) {
    const def = registry.get(node.type);
    if (!def) return [];
    const ctrl = project?.nodes?.[0];
    const ctrlDef = ctrl ? registry.get(ctrl.type) : null;
    const is3v3Board = ctrl?.type === 'esp8266' || /esp32|rp2040|stm32|feather|3\.3\s*v/i.test(`${ctrlDef?.name || ''} ${ctrlDef?.subtitle || ''}`);
    const isArduinoBoard = ['adafruit-4806', 'adafruit-191', 'adafruit-193', 'adafruit-883', 'adafruit-1498'].includes(ctrl?.type);
    const srcText = `${def.name || ''} ${def.label || ''} ${def.subtitle || ''} ${def.help || ''}`;
    const srcFamilies = partFamilies.map((rx, idx) => rx.test(srcText) ? idx : -1).filter(idx => idx >= 0);
    const stopWords = new Set(['adafruit', 'pololu', 'with', 'for', 'and', 'the', 'from', 'pack', 'board', 'breakout', 'module', 'extras', 'headers', 'assembled', 'compatible', 'digital', 'analog']);
    const words = new Set(
      `${def.name || ''} ${def.label || ''}`.toLowerCase().split(/[^a-z0-9]+/)
        .filter(w => w.length >= 3 && !stopWords.has(w))
    );

    const scored = [];
    for (const cand of catalog) {
      if (cand.id === def.id || isControllerBoard(cand)) continue;
      const text = `${cand.name || ''} ${cand.label || ''} ${cand.subtitle || ''} ${cand.help || ''}`;
      let score = 0;
      for (const fam of srcFamilies) if (partFamilies[fam].test(text)) score += 14;
      if (cand.category && def.category && cand.category.toLowerCase() === def.category.toLowerCase()) score += 4;
      const candWords = `${cand.name || ''} ${cand.label || ''}`.toLowerCase().split(/[^a-z0-9]+/);
      for (const w of candWords) if (words.has(w)) score += 3;
      if (score <= 0) continue;

      // Boost parts compatible with the current main board and penalize mismatched shields/bare flex panels.
      const isArduinoShield = /\bshield\b/i.test(cand.name || '') && /arduino|uno|tft touch shield/i.test(text);
      const isFeatherWing = /featherwing/i.test(cand.name || '');
      const isBareFlex = /fine-pitch|fpc|bare.*panel|without headers/i.test(text);
      if (is3v3Board) {
        if (/3\.3\s*v|3v\b|3v\s+or\s+5v|stemma qt|qwiic|breakout/i.test(text)) score += 6;
        if (isArduinoShield || isBareFlex) score -= 12;
        if (isFeatherWing && !/feather/i.test(ctrlDef?.name || '')) score -= 10;
      } else if (isArduinoBoard) {
        if (/5\s*v|arduino|uno/i.test(text)) score += 5;
        if (isFeatherWing || isBareFlex) score -= 10;
      }
      if (score > 2) scored.push({ cand, score });
    }
    scored.sort((a, b) => b.score - a.score || (a.cand.label || a.cand.name).localeCompare(b.cand.label || b.cand.name));
    return scored.slice(0, 6).map(item => item.cand);
  }

  function replaceComponent(nodeId, nextType) {
    closeBlockMenu();
    if (mission !== workbench) return;
    const index = project.nodes.findIndex(node => node.id === nodeId);
    if (index <= 0) return;
    const oldNode = project.nodes[index];
    const oldPos = positions.get(nodeId);
    const oldBank = assignedBanks.get(nodeId);
    const removedWires = project.wires.filter(w => w.from === nodeId || w.to === nodeId);
    const replacement = makeNode(nodeId, nextType, registry);
    const nextNodes = project.nodes.slice();
    nextNodes[index] = replacement;
    const nextWires = project.wires.filter(w => w.from !== nodeId && w.to !== nodeId);
    project = { ...project, nodes: nextNodes, wires: nextWires };
    waiting = null;
    proposal = null;
    for (const wire of removedWires) {
      revealed.delete(wire);
      wireCustomColors.delete(wire);
    }
    if (oldBank !== undefined) assignedBanks.set(nodeId, oldBank);
    if (oldPos) positions.set(nodeId, oldPos);
    nodeRemarks.delete(nodeId);
    if (missing?.target === nodeId) missing = null;
    if (boardSuggestion?.targetId === nodeId) boardSuggestion = null;
    hotbarVersion = '';
    selection = nodeId;
    selectedPin = undefined;
    message = 'Replaced ' + caption(oldNode, true) + ' with ' + caption(replacement, true);
    updateView();
    scheduleAutosave();
    const adjustable = registry.get(nextType)?.adjustableOutput;
    if (adjustable) {
      $('buildUses').open = false;
      $('pinDetails').open = true;
    } else {
      void requestPinout(nodeId);
    }
  }

  function openBlockMenu(nodeId) {
    closeBlockMenu();
    const card = cards.get(nodeId);
    const node = project?.nodes.find(item => item.id === nodeId);
    if (!card || !node) return;
    const menu = element('div', '', 'block-menu');
    menu.setAttribute('role', 'toolbar');
    menu.setAttribute('aria-label', caption(node, true) + ' actions');
    menu.addEventListener('pointerdown', event => event.stopPropagation());
    menu.addEventListener('click', event => event.stopPropagation());

    const infoBtn = element('button', '', 'info-btn');
    infoBtn.type = 'button';
    infoBtn.title = 'Component info';
    infoBtn.setAttribute('aria-label', 'Info for ' + caption(node, true));
    infoBtn.append(svgIcon([
      ['circle', { cx: '12', cy: '12', r: '9' }],
      ['line', { x1: '12', y1: '16', x2: '12', y2: '12' }],
      ['line', { x1: '12', y1: '8', x2: '12.01', y2: '8' }]
    ]));
    infoBtn.addEventListener('click', event => {
      event.stopPropagation();
      closeBlockMenu();
      choose(nodeId, undefined, false);
      $('buildUses').open = false;
      $('pinDetails').open = true;
    });
    menu.append(infoBtn);

    const isMainBoard = mission === workbench && nodeId === project.nodes[0]?.id;
    const isPeripheral = mission === workbench && nodeId !== project.nodes[0]?.id;
    if (isPeripheral || isMainBoard) {
      const replaceBtn = element('button', '', 'replace-btn');
      replaceBtn.type = 'button';
      replaceBtn.title = isMainBoard ? 'Replace main board' : 'Replace with similar compatible component';
      replaceBtn.setAttribute('aria-label', 'Replace ' + caption(node, true));
      replaceBtn.append(svgIcon([
        ['polyline', { points: '17 1 21 5 17 9' }],
        ['path', { d: 'M3 11V9a4 4 0 0 1 4-4h14' }],
        ['polyline', { points: '7 23 3 19 7 15' }],
        ['path', { d: 'M21 13v2a4 4 0 0 1-4 4H3' }]
      ]));
      replaceBtn.addEventListener('click', event => {
        event.stopPropagation();
        const existingPicker = menu.querySelector('.replace-picker');
        if (existingPicker) { existingPicker.remove(); return; }
        const alternatives = isMainBoard
          ? controllerBoards().filter(b => b.id !== node.type).slice(0, 6)
          : findSimilarCompatibleParts(node);
        const picker = element('div', '', 'replace-picker');
        picker.append(element('div', alternatives.length
          ? (isMainBoard ? 'Swap main board to:' : 'Replace with compatible part:')
          : 'No similar compatible parts found.', 'replace-picker-title'));
        for (const alt of alternatives) {
          const opt = element('button', '', 'replace-option');
          opt.type = 'button';
          opt.dataset.shape = shape({ type: alt.id });
          opt.append(partArt({ type: alt.id }), element('span', alt.label || alt.name));
          opt.addEventListener('click', e => {
            e.stopPropagation();
            if (isMainBoard) {
              closeBlockMenu();
              swapMainBoard(alt.id);
            } else {
              replaceComponent(nodeId, alt.id);
            }
          });
          picker.append(opt);
        }
        menu.append(picker);
      });
      menu.append(replaceBtn);
    }

    if (isPeripheral) {
      const delBtn = element('button', '', 'delete-btn');
      delBtn.type = 'button';
      delBtn.title = 'Delete component';
      delBtn.setAttribute('aria-label', 'Delete ' + caption(node, true));
      delBtn.append(svgIcon([
        ['polyline', { points: '3 6 5 6 21 6' }],
        ['path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }],
        ['path', { d: 'M10 11v6' }],
        ['path', { d: 'M14 11v6' }],
        ['path', { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' }]
      ]));
      delBtn.addEventListener('click', event => {
        event.stopPropagation();
        deleteComponent(nodeId);
      });
      menu.append(delBtn);
    }

    card.classList.add('menu-open');
    card.append(menu);
    activeMenu = { nodeId, card, menu };
  }

  function canTogglePinDirection(node, pinIndex) {
    if (!node) return false;
    if (project.wires.some(w => (w.from === node.id && w.pin === pinIndex) || (w.to === node.id && (w.toPin ?? 0) === pinIndex))) {
      return false;
    }
    const defPin = registry.get(node.type)?.pins?.[pinIndex];
    if (!defPin || defPin.kind === 'reserved') return false;
    return defPin.kind === 'bidirectional' || (node.type === 'esp8266' && defPin.gpio != null);
  }

  function tryConnectionWithChanges(from, to, changes) {
    if (!changes.length) {
      const wire = model.connection(project, from, to);
      return wire ? { wire, existing: false, changes: [] } : null;
    }
    const overrides = new Map();
    for (const change of changes) {
      const baseNode = project.nodes.find(n => n.id === change.nodeId);
      if (!baseNode) return null;
      const clone = overrides.get(change.nodeId) || {
        ...baseNode,
        pinDirections: (baseNode.pinDirections || model.pins(project, baseNode).map(p => p.kind)).slice()
      };
      clone.pinDirections[change.pinIndex] = change.kind;
      overrides.set(change.nodeId, clone);
    }
    const testProject = {
      ...project,
      nodes: project.nodes.map(n => overrides.get(n.id) || n)
    };
    const wire = model.connection(testProject, from, to);
    return wire ? { wire, existing: false, changes } : null;
  }

  function planManualConnection(from, to) {
    if (!project || !from || !to || from.id === to.id) return null;
    if (mission !== workbench) {
      const match = project.wires.find(w =>
        (w.from === from.id && w.pin === from.pin && w.to === to.id && (w.toPin ?? 0) === to.pin) ||
        (w.from === to.id && w.pin === to.pin && w.to === from.id && (w.toPin ?? 0) === from.pin));
      if (match) return { wire: match, existing: true, changes: [] };
    }
    const direct = tryConnectionWithChanges(from, to, []);
    if (direct) return direct;
    const nodeA = project.nodes.find(n => n.id === from.id);
    const nodeB = project.nodes.find(n => n.id === to.id);
    const toggleA = canTogglePinDirection(nodeA, from.pin);
    const toggleB = canTogglePinDirection(nodeB, to.pin);
    const flip = k => k === 'input' ? 'output' : 'input';
    if (toggleA) {
      const nextA = flip(model.kind(project, nodeA, from.pin));
      const res = tryConnectionWithChanges(from, to, [{ nodeId: from.id, pinIndex: from.pin, kind: nextA }]);
      if (res) return res;
    }
    if (toggleB) {
      const nextB = flip(model.kind(project, nodeB, to.pin));
      const res = tryConnectionWithChanges(from, to, [{ nodeId: to.id, pinIndex: to.pin, kind: nextB }]);
      if (res) return res;
    }
    if (toggleA && toggleB) {
      const nextA = flip(model.kind(project, nodeA, from.pin));
      const nextB = flip(model.kind(project, nodeB, to.pin));
      const res = tryConnectionWithChanges(from, to, [
        { nodeId: from.id, pinIndex: from.pin, kind: nextA },
        { nodeId: to.id, pinIndex: to.pin, kind: nextB }
      ]);
      if (res) return res;
    }
    return null;
  }

  function clearWireHighlights() {
    viewport.classList.remove('wire-dragging');
    for (const controls of pinControls.values()) {
      for (const control of controls) {
        if (!control) continue;
        control.classList.remove('wire-source', 'wire-compatible', 'wire-target', 'wire-invalid');
      }
    }
  }

  function highlightCompatiblePins(from) {
    clearWireHighlights();
    viewport.classList.add('wire-dragging');
    const sourceControl = pinControls.get(from.id)?.[from.pin];
    sourceControl?.classList.add('wire-source');
    for (const [nodeId, controls] of pinControls) {
      if (nodeId === from.id) continue;
      for (let pinIndex = 0; pinIndex < controls.length; pinIndex++) {
        const control = controls[pinIndex];
        if (!control || control.disabled || control.classList.contains('reserved')) continue;
        if (planManualConnection(from, { id: nodeId, pin: pinIndex })) {
          control.classList.add('wire-compatible');
        }
      }
    }
  }

  function findPinTarget(clientX, clientY, from, pointerType) {
    const hit = document.elementFromPoint?.(clientX, clientY);
    const direct = hit?.closest('.pin:not(:disabled)');
    if (direct && direct.dataset.node && direct.dataset.pin !== undefined) {
      const id = direct.dataset.node;
      const pin = Number(direct.dataset.pin);
      if (id !== from.id || pin !== from.pin) {
        const plan = direct.classList.contains('reserved') ? null : planManualConnection(from, { id, pin });
        return { id, pin, control: direct, plan };
      }
      return null;
    }
    const radius = pointerType === 'touch' ? 30 : 20;
    let best = null;
    let bestDist = radius;
    for (const [nodeId, controls] of pinControls) {
      if (nodeId === from.id) continue;
      const nodePads = pads.get(nodeId);
      for (let pinIndex = 0; pinIndex < controls.length; pinIndex++) {
        const control = controls[pinIndex];
        if (!control || control.disabled || control.classList.contains('reserved')) continue;
        const anchor = nodePads?.[pinIndex]?.pad || control;
        const r = anchor.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dist = Math.hypot(clientX - cx, clientY - cy);
        if (dist >= bestDist) continue;
        const plan = planManualConnection(from, { id: nodeId, pin: pinIndex });
        if (!plan) continue;
        bestDist = dist;
        best = { id: nodeId, pin: pinIndex, control, plan };
      }
    }
    return best;
  }

  function removeWire(wire) {
    if (!project || !wire) return;
    const label = wireRouteLabel(wire);
    project = { ...project, wires: project.wires.filter(item => item !== wire) };
    revealed.delete(wire);
    wireCustomColors.delete(wire);
    wireAnimations.delete(wire);
    snakeBursts.delete(wire);
    message = 'Removed ' + label;
    updateView();
    scheduleAutosave();
  }

  function commitManualConnection(plan) {
    if (!plan || !plan.wire) return;
    if (plan.existing) {
      const wasHidden = !revealed.has(plan.wire);
      revealed.add(plan.wire);
      if (wasHidden) queueWireSnakes([plan.wire]);
      else snakeBursts.set(plan.wire, { start: performance.now(), reverse: false });
      message = wireRouteLabel(plan.wire);
      updateView();
      return;
    }
    const previousWarnings = new Set(model.diagnostics(project).map(item => item.nodeId + ':' + item.title));
    for (const change of plan.changes) {
      const node = project.nodes.find(n => n.id === change.nodeId);
      if (!node) continue;
      node.pinDirections ??= model.pins(project, node).map(item => item.kind);
      node.pinDirections[change.pinIndex] = change.kind;
    }
    const wire = plan.wire;
    const same = project.wires.find(w =>
      w.from === wire.from && w.pin === wire.pin && w.to === wire.to && (w.toPin ?? 0) === (wire.toPin ?? 0));
    if (same) {
      revealed.add(same);
      snakeBursts.set(same, { start: performance.now(), reverse: false });
      message = 'Already connected: ' + wireRouteLabel(same);
      updateView();
      return;
    }
    if (project.wires.length >= 600) {
      message = 'Maximum 600 wires reached.';
      updateStatus();
      return;
    }
    const key = model.attachmentKey(project, wire);
    const replaced = project.wires.filter(w => model.attachmentKey(project, w) === key);
    for (const old of replaced) {
      revealed.delete(old);
      wireCustomColors.delete(old);
      wireAnimations.delete(old);
      snakeBursts.delete(old);
    }
    project = {
      ...project,
      wires: [...project.wires.filter(w => model.attachmentKey(project, w) !== key), wire]
    };
    revealed.add(wire);
    queueWireSnakes([wire]);
    const newIssue = model.diagnostics(project).find(item =>
      !previousWarnings.has(item.nodeId + ':' + item.title) && item.severity === 'warning');
    selection = wire.to;
    selectedPin = undefined;
    message = newIssue ? '⚠ ' + newIssue.title + ' — ' + newIssue.detail : 'Connected ' + wireRouteLabel(wire);
    updateView();
    scheduleAutosave();
  }

  function cancelWireDrag() {
    if (wireDragFrame) {
      cancelAnimationFrame(wireDragFrame);
      wireDragFrame = 0;
    }
    if (!wireDrag) return;
    const current = wireDrag;
    wireDrag = null;
    try { current.control?.releasePointerCapture?.(current.id); } catch {}
    clearWireHighlights();
    paintWires(performance.now());
    if (!renderedPaths.length) stopAnimLoop();
  }

  function runWireDragFrame(now) {
    wireDragFrame = 0;
    if (!wireDrag || !wireDrag.moved) return;
    const dt = wireDrag.lastFrame ? Math.min(48, now - wireDrag.lastFrame) : 16.67;
    wireDrag.lastFrame = now;
    const view = viewport.getBoundingClientRect();
    const edgeZone = 44;
    const edgeVelocity = (point, low, high) => {
      if (point > high - edgeZone) return Math.min(1, (point - (high - edgeZone)) / edgeZone) * 14;
      if (point < low + edgeZone) return -Math.min(1, ((low + edgeZone) - point) / edgeZone) * 14;
      return 0;
    };
    const scrollX = edgeVelocity(wireDrag.clientX, view.left, view.right) * (dt / 16.67);
    const scrollY = edgeVelocity(wireDrag.clientY, view.top, view.bottom) * (dt / 16.67);
    let scrolled = false;
    if (scrollX) {
      const prev = viewport.scrollLeft;
      viewport.scrollLeft += scrollX;
      if (viewport.scrollLeft !== prev) scrolled = true;
    }
    if (scrollY) {
      const prev = viewport.scrollTop;
      viewport.scrollTop += scrollY;
      if (viewport.scrollTop !== prev) scrolled = true;
    }
    updateWireDragTarget();
    paintWires(now);
    if (scrolled) wireDragFrame = requestAnimationFrame(runWireDragFrame);
  }

  function updateWireDragTarget() {
    if (!wireDrag) return;
    for (const controls of pinControls.values()) {
      for (const control of controls) {
        control?.classList.remove('wire-target', 'wire-invalid');
      }
    }
    const target = findPinTarget(wireDrag.clientX, wireDrag.clientY, wireDrag.from, wireDrag.pointerType);
    wireDrag.target = target;
    wireDrag.valid = Boolean(target?.plan);
    wireDrag.plan = target?.plan || null;
    if (target?.control) {
      target.control.classList.add(wireDrag.valid ? 'wire-target' : 'wire-invalid');
    }
  }

  function endWireDrag(event) {
    if (!wireDrag || event.pointerId !== wireDrag.id) return;
    if (wireDragFrame) {
      cancelAnimationFrame(wireDragFrame);
      wireDragFrame = 0;
    }
    const current = wireDrag;
    wireDrag = null;
    try { current.control?.releasePointerCapture?.(current.id); } catch {}
    clearWireHighlights();
    if (event.type === 'pointerup') {
      ignorePinClickUntil = performance.now() + 450;
      if (current.moved) {
        if (current.valid && current.plan) {
          commitManualConnection(current.plan);
          return;
        }
        message = 'Drop onto a highlighted compatible pin to connect.';
        updateStatus();
      } else {
        choose(current.from.id, current.from.pin);
        return;
      }
    }
    paintWires(performance.now());
    if (!renderedPaths.length) stopAnimLoop();
  }

  blocks.addEventListener('pointerdown', event => {
    if (event.target.closest('.block-menu')) return;
    if (activeMenu && activeMenu.card !== event.target.closest('.block')) closeBlockMenu();
    const pinEl = event.target.closest('.pin:not(:disabled)');
    if (pinEl && pinEl.dataset.node && pinEl.dataset.pin !== undefined &&
        !pinEl.classList.contains('reserved') && (event.pointerType === 'touch' || event.button === 0) &&
        !pinch && !drag && !waiting && !proposal) {
      event.preventDefault();
      event.stopPropagation();
      cancelPanInertia();
      cancelZoomAnimation();
      cancelLongPress();
      closeBlockMenu();
      cancelWireDrag();
      const from = { id: pinEl.dataset.node, pin: Number(pinEl.dataset.pin) };
      wireDrag = {
        id: event.pointerId,
        pointerType: event.pointerType,
        from,
        control: pinEl,
        startX: event.clientX,
        startY: event.clientY,
        clientX: event.clientX,
        clientY: event.clientY,
        moved: false,
        lastFrame: 0,
        target: null,
        valid: false,
        plan: null
      };
      try { pinEl.setPointerCapture?.(event.pointerId); } catch {}
      highlightCompatiblePins(from);
      return;
    }
    const anyCard = event.target.closest('.block:not(.staged)');
    if (anyCard && (event.pointerType === 'touch' || event.button === 0) && !pinch) {
      cancelLongPress();
      const nodeId = anyCard.dataset.node;
      const startX = event.clientX;
      const startY = event.clientY;
      const pointerId = event.pointerId;
      longPress = {
        id: pointerId, nodeId, startX, startY,
        timer: setTimeout(() => {
          if (!longPress || longPress.id !== pointerId) return;
          longPress = null;
          if (drag?.moving) return;
          drag = null;
          clickAfterDrag = { node: nodeId, expires: performance.now() + 500 };
          navigator.vibrate?.(18);
          openBlockMenu(nodeId);
        }, 450)
      };
    }
    const card = movableCard(event);
    if (!card || event.button !== 0 || drag || pinch) return;
    cancelPanInertia();
    cancelZoomAnimation();
    drag = {
      id: event.pointerId, node: card.dataset.node, handle: event.target.closest('button'),
      startX: event.clientX, startY: event.clientY,
      clientX: event.clientX, clientY: event.clientY,
      moving: false, lastFrame: 0,
      offsetX: 0, offsetY: 0, baseLeft: 0, baseTop: 0,
      cardW: 0, cardH: 0, sceneWidth: 0, sceneHeight: 0
    };
  });

  blocks.addEventListener('contextmenu', event => {
    const card = event.target.closest('.block:not(.staged)');
    if (!card) return;
    event.preventDefault();
    cancelLongPress();
    if (activeMenu && activeMenu.nodeId === card.dataset.node) return;
    openBlockMenu(card.dataset.node);
  });

  window.addEventListener('pointermove', event => {
    if (wireDrag && event.pointerId === wireDrag.id) {
      wireDrag.clientX = event.clientX;
      wireDrag.clientY = event.clientY;
      if (!wireDrag.moved && Math.hypot(event.clientX - wireDrag.startX, event.clientY - wireDrag.startY) >= 5) {
        wireDrag.moved = true;
        if (!canvasLogicalWidth || !canvasLogicalHeight) drawWires(true);
        ensureAnimLoop();
      }
      if (wireDrag.moved) {
        event.preventDefault();
        if (!wireDragFrame) wireDragFrame = requestAnimationFrame(runWireDragFrame);
      }
      return;
    }
    if (longPress && event.pointerId === longPress.id) {
      if (Math.hypot(event.clientX - longPress.startX, event.clientY - longPress.startY) >= 6) {
        cancelLongPress();
      }
    }
    if (!drag || event.pointerId !== drag.id) return;
    const card = cards.get(drag.node);
    if (!card) return;
    drag.clientX = event.clientX;
    drag.clientY = event.clientY;
    if (!drag.moving && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
    if (!drag.moving) {
      cancelLongPress();
      closeBlockMenu();
      const scene = surface.getBoundingClientRect();
      const box = card.getBoundingClientRect();
      const prev = transforms.get(card) || { x: 0, y: 0 };
      drag.moving = true;
      drag.offsetX = (drag.startX - box.left) / zoom;
      drag.offsetY = (drag.startY - box.top) / zoom;
      drag.cardW = box.width / zoom;
      drag.cardH = box.height / zoom;
      drag.baseLeft = (box.left - scene.left) / zoom - prev.x;
      drag.baseTop = (box.top - scene.top) / zoom - prev.y;
      drag.sceneWidth = surface.offsetWidth;
      drag.sceneHeight = surface.offsetHeight;
      card.classList.add('dragging');
      if (drag.handle?.isConnected) drag.handle.setPointerCapture?.(event.pointerId);
    }
    event.preventDefault();
    scheduleDragFrame();
  }, { passive: false });

  function endDrag(event) {
    if (longPress && event.pointerId === longPress.id) cancelLongPress();
    if (!drag || event.pointerId !== drag.id) return;
    if (dragFrame) {
      cancelAnimationFrame(dragFrame);
      dragFrame = 0;
    }
    if (drag.moving) {
      const card = cards.get(drag.node);
      card?.classList.remove('dragging');
      clickAfterDrag = { node: drag.node, expires: performance.now() + 350 };
      scheduleDraw();
      scheduleAutosave();
    }
    drag = null;
  }

  window.addEventListener('pointerup', endWireDrag);
  window.addEventListener('pointercancel', endWireDrag);
  window.addEventListener('blur', cancelWireDrag);
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  blocks.addEventListener('click', event => {
    if (event.target.closest('.block-menu')) return;
    if (event.target.closest('.pin') && performance.now() < ignorePinClickUntil) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const clickedNode = event.target.closest('.block')?.dataset.node;
    if (!clickAfterDrag || clickAfterDrag.node !== clickedNode || performance.now() > clickAfterDrag.expires) return;
    clickAfterDrag = null;
    event.stopPropagation();
  }, true);

  blocks.addEventListener('keydown', event => {
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    const card = movableCard(event);
    if (!direction || !card || !event.target.closest('.block-title')) return;
    event.preventDefault();
    const scene = surface.getBoundingClientRect();
    const old = card.getBoundingClientRect();
    placeCard(card, {
      x: (old.left - scene.left) / zoom + direction[0] * pitch,
      y: (old.top - scene.top) / zoom + direction[1] * pitch
    });
    const moved = card.getBoundingClientRect();
    positions.set(card.dataset.node, {
      x: (moved.left - scene.left) / zoom,
      y: (moved.top - scene.top) / zoom
    });
    scheduleDraw();
    scheduleAutosave();
  });

  function applyPanFrame() {
    panFrame = 0;
    if (!pan) return;
    viewport.scrollLeft = pan.left - (pan.clientX - pan.x);
    viewport.scrollTop = pan.top - (pan.clientY - pan.y);
  }

  function startPanInertia(vx, vy) {
    cancelPanInertia();
    let speedX = vx;
    let speedY = vy;
    let last = performance.now();
    function tick(now) {
      const dt = Math.min(48, now - last);
      last = now;
      const factor = dt / 16.67;
      const prevLeft = viewport.scrollLeft;
      const prevTop = viewport.scrollTop;
      viewport.scrollLeft -= speedX * factor;
      viewport.scrollTop -= speedY * factor;
      const decay = Math.pow(0.92, factor);
      speedX *= decay;
      speedY *= decay;
      const moved = viewport.scrollLeft !== prevLeft || viewport.scrollTop !== prevTop;
      if (moved && Math.hypot(speedX, speedY) > 0.25) {
        inertiaFrame = requestAnimationFrame(tick);
      } else {
        inertiaFrame = 0;
      }
    }
    inertiaFrame = requestAnimationFrame(tick);
  }

  function distanceToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 0.0001 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function hitTestWire(clientX, clientY, radiusPx) {
    if (!renderedPaths.length) return null;
    const rect = surface.getBoundingClientRect();
    const sx = (clientX - rect.left) / zoom;
    const sy = (clientY - rect.top) / zoom;
    const maxDist = radiusPx / zoom;
    let best = null;
    let bestDist = maxDist;
    for (const entry of renderedPaths) {
      const pts = entry.metrics.points;
      for (let i = 1; i < pts.length; i++) {
        const d = distanceToSegment(sx, sy, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
        if (d < bestDist) {
          bestDist = d;
          best = entry;
        }
      }
    }
    return best;
  }

  function pickUniqueWireColor() {
    const used = new Set(wireCustomColors.values());
    for (let i = 0; i < uniqueWirePalette.length; i++) {
      const candidate = uniqueWirePalette[(wireColorCursor + i) % uniqueWirePalette.length];
      if (!used.has(candidate)) {
        wireColorCursor = (wireColorCursor + i + 1) % uniqueWirePalette.length;
        return candidate;
      }
    }
    const fallback = uniqueWirePalette[wireColorCursor % uniqueWirePalette.length];
    wireColorCursor = (wireColorCursor + 1) % uniqueWirePalette.length;
    return fallback;
  }

  function wireRouteLabel(wire) {
    const source = project?.nodes.find(item => item.id === wire.from);
    const target = project?.nodes.find(item => item.id === wire.to);
    if (!source || !target) return '';
    return titleFor(source) + ' ' + pinDescription(source, wire.pin) + ' ↔ ' + titleFor(target) + ' ' + pinDescription(target, wire.toPin ?? 0);
  }

  function toggleWireHighlight(wire) {
    if (wireCustomColors.has(wire)) {
      wireCustomColors.delete(wire);
      if (message && message === wireRouteLabel(wire)) message = '';
    } else {
      wireCustomColors.set(wire, pickUniqueWireColor());
      snakeBursts.set(wire, { start: performance.now(), reverse: false });
      message = wireRouteLabel(wire);
    }
    updateStatus();
    paintWires(performance.now());
    ensureAnimLoop();
    scheduleAutosave();
  }

  viewport.addEventListener('pointerdown', event => {
    cancelPanInertia();
    cancelZoomAnimation();
    if (!event.target.closest('.block-menu') && !event.target.closest('.block')) closeBlockMenu();
    if (!event.target.closest('.popover')) {
      $('buildUses').open = false;
      $('pinDetails').open = false;
      if ($('edaPanel')) $('edaPanel').open = false;
    }
    if (!event.target.closest('.block') && (event.pointerType === 'touch' || event.button === 0)) {
      wireTap = { id: event.pointerId, x: event.clientX, y: event.clientY, pointerType: event.pointerType, moved: false };
    }
    if (event.pointerType === 'touch') {
      activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (activeTouches.size === 2 && (!drag || !drag.moving)) {
        drag = null;
        cancelWireDrag();
        wireTap = null;
        const [a, b] = [...activeTouches.values()];
        pinch = {
          distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
          startZoom: zoom
        };
      }
      return;
    }
    if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('.block') || pan) return;
    pan = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      clientX: event.clientX, clientY: event.clientY,
      lastX: event.clientX, lastY: event.clientY, lastTime: performance.now(),
      vx: 0, vy: 0,
      left: viewport.scrollLeft, top: viewport.scrollTop
    };
    viewport.setPointerCapture?.(event.pointerId);
    viewport.classList.add('panning');
    event.preventDefault();
  });

  viewport.addEventListener('pointermove', event => {
    if (wireTap?.id === event.pointerId && !wireTap.moved) {
      if (Math.hypot(event.clientX - wireTap.x, event.clientY - wireTap.y) > 7) wireTap.moved = true;
    }
    if (event.pointerType === 'touch' && activeTouches.has(event.pointerId)) {
      activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch && activeTouches.size === 2) {
        event.preventDefault();
        const [a, b] = [...activeTouches.values()];
        const distance = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
        setZoomAt(pinch.startZoom * (distance / pinch.distance), (a.x + b.x) / 2, (a.y + b.y) / 2);
      }
      return;
    }
    if (pan?.id !== event.pointerId) {
      if (event.pointerType === 'mouse' && !drag && !event.target.closest('.block')) {
        viewport.classList.toggle('wire-hover', Boolean(hitTestWire(event.clientX, event.clientY, 10)));
      } else {
        viewport.classList.remove('wire-hover');
      }
      return;
    }
    const now = performance.now();
    const dt = Math.max(1, now - pan.lastTime);
    const instantVx = ((event.clientX - pan.lastX) / dt) * 16.67;
    const instantVy = ((event.clientY - pan.lastY) / dt) * 16.67;
    pan.vx = pan.vx * 0.55 + instantVx * 0.45;
    pan.vy = pan.vy * 0.55 + instantVy * 0.45;
    pan.lastX = event.clientX;
    pan.lastY = event.clientY;
    pan.lastTime = now;
    pan.clientX = event.clientX;
    pan.clientY = event.clientY;
    if (!panFrame) panFrame = requestAnimationFrame(applyPanFrame);
  }, { passive: false });

  function endPan(event) {
    if (wireTap?.id === event.pointerId) {
      const tap = wireTap;
      wireTap = null;
      if (event.type === 'pointerup' && !tap.moved && !pinch && !drag?.moving) {
        const hit = hitTestWire(event.clientX, event.clientY, tap.pointerType === 'touch' ? 18 : 11);
        if (hit) toggleWireHighlight(hit.wire);
      }
    }
    if (event.pointerType === 'touch') {
      activeTouches.delete(event.pointerId);
      if (activeTouches.size < 2) pinch = null;
    }
    if (pan?.id !== event.pointerId) return;
    if (panFrame) {
      cancelAnimationFrame(panFrame);
      panFrame = 0;
      viewport.scrollLeft = pan.left - (pan.clientX - pan.x);
      viewport.scrollTop = pan.top - (pan.clientY - pan.y);
    }
    const { vx, vy, lastTime } = pan;
    pan = null;
    viewport.classList.remove('panning');
    if (performance.now() - lastTime < 80 && Math.hypot(vx, vy) > 0.6) {
      startPanInertia(Math.max(-36, Math.min(36, vx)), Math.max(-36, Math.min(36, vy)));
    }
  }

  window.addEventListener('pointerup', endPan);
  window.addEventListener('pointercancel', endPan);
  viewport.addEventListener('lostpointercapture', endPan);
  viewport.addEventListener('wheel', event => {
    cancelPanInertia();
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    cancelZoomAnimation();
    const factor = Math.exp(-event.deltaY * 0.0022);
    setZoomAt(zoom * factor, event.clientX, event.clientY);
  }, { passive: false });

  function simplifyPoints(raw) {
    const clean = [];
    for (const pt of raw) {
      const last = clean[clean.length - 1];
      if (last && Math.abs(last[0] - pt[0]) < 0.25 && Math.abs(last[1] - pt[1]) < 0.25) continue;
      clean.push(pt);
    }
    if (clean.length <= 2) return clean;
    const out = [clean[0]];
    for (let i = 1; i < clean.length - 1; i++) {
      const a = out[out.length - 1];
      const b = clean[i];
      const c = clean[i + 1];
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(cross) > 0.5) out.push(b);
    }
    out.push(clean[clean.length - 1]);
    return out;
  }

  function buildPathMetrics(rawPoints) {
    const points = simplifyPoints(rawPoints);
    const cum = [0];
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      cum.push(total);
    }
    return { points, cum, total };
  }

  function pointAtDistance(metrics, dist) {
    const { points, cum, total } = metrics;
    if (!points.length) return { x: 0, y: 0, dx: 1, dy: 0 };
    if (points.length === 1 || total <= 0.001) return { x: points[0][0], y: points[0][1], dx: 1, dy: 0 };
    const d = Math.max(0, Math.min(total, dist));
    let lo = 0;
    let hi = cum.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = cum[lo + 1] - cum[lo];
    const t = segLen > 0.0001 ? (d - cum[lo]) / segLen : 0;
    const a = points[lo];
    const b = points[lo + 1];
    const vx = b[0] - a[0];
    const vy = b[1] - a[1];
    const len = Math.hypot(vx, vy) || 1;
    return { x: a[0] + vx * t, y: a[1] + vy * t, dx: vx / len, dy: vy / len };
  }

  function slicePoints(metrics, startDist, endDist) {
    const { points, cum, total } = metrics;
    if (points.length < 2 || total <= 0.001) return points;
    const a = Math.max(0, Math.min(total, startDist));
    const b = Math.max(0, Math.min(total, endDist));
    if (Math.abs(b - a) < 0.25) return [];
    const forward = b >= a;
    const loDist = forward ? a : b;
    const hiDist = forward ? b : a;
    const out = [];
    const pStart = pointAtDistance(metrics, loDist);
    out.push([pStart.x, pStart.y]);
    for (let i = 1; i < points.length - 1; i++) {
      if (cum[i] > loDist + 0.25 && cum[i] < hiDist - 0.25) out.push(points[i]);
    }
    const pEnd = pointAtDistance(metrics, hiDist);
    out.push([pEnd.x, pEnd.y]);
    return forward ? out : out.reverse();
  }

  function traceRoundedPath(pts, hops = null) {
    if (pts.length < 2) return false;
    pen.beginPath();
    pen.moveTo(pts[0][0], pts[0][1]);
    const emitSegmentHops = segIdx => {
      const list = hops?.get(segIdx);
      if (!list || !list.length) return;
      const a0 = pts[segIdx], a1 = pts[segIdx + 1];
      const ltr = a1[0] >= a0[0];
      for (const hop of list) {
        const entryX = ltr ? hop.x - hop.r : hop.x + hop.r;
        pen.lineTo(entryX, hop.y);
        // Semicircular IEEE 315 bridge hop arcing upward over the crossed vertical trace.
        pen.arc(hop.x, hop.y, hop.r, ltr ? Math.PI : 0, ltr ? 0 : Math.PI, !ltr);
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
        pen.lineTo(curr[0], curr[1]);
      } else {
        pen.lineTo(curr[0] + (dx1 / len1) * r, curr[1] + (dy1 / len1) * r);
        pen.quadraticCurveTo(curr[0], curr[1], curr[0] + (dx2 / len2) * r, curr[1] + (dy2 / len2) * r);
      }
    }
    emitSegmentHops(pts.length - 2);
    const last = pts[pts.length - 1];
    pen.lineTo(last[0], last[1]);
    return true;
  }

  function wireMatchesSelection(wire) {
    if (!selection) return true;
    const matchesEnd = (node, pin) => node === selection && (selectedPin === undefined || pin === selectedPin);
    return matchesEnd(wire.from, wire.pin) || matchesEnd(wire.to, wire.toPin ?? 0);
  }

  function strokePath(pts, color, focused, dimmed, highlighted = false, hops = null) {
    if (!traceRoundedPath(pts, hops)) return;
    pen.globalAlpha = dimmed ? 0.32 : 1;
    pen.strokeStyle = '#151e17';
    pen.lineWidth = highlighted ? 7.2 : (focused && selectedPin !== undefined ? 6.5 : 5.5);
    pen.stroke();
    pen.strokeStyle = color;
    pen.lineWidth = highlighted ? 3.8 : (focused && selectedPin !== undefined ? 3.25 : 2.75);
    pen.stroke();
    pen.globalAlpha = 1;
  }

  function drawJunctionDots() {
    if (!renderedJunctions.length || pcbLayerMode) return;
    for (const dot of renderedJunctions) {
      pen.fillStyle = '#0f1711';
      pen.beginPath();
      pen.arc(dot.x, dot.y, 5.2, 0, Math.PI * 2);
      pen.fill();
      pen.fillStyle = dot.color;
      pen.beginPath();
      pen.arc(dot.x, dot.y, 3.6, 0, Math.PI * 2);
      pen.fill();
    }
  }

  // 2-Layer PCB / Chip Metal-Layer rendering:
  // Horizontal segments on Front Copper (F.Cu / Metal 1, red), vertical on Back Copper (B.Cu / Metal 2, blue),
  // with plated gold vias at every 90-degree layer transition.
  function strokePcbPath(pts, focused, dimmed, highlighted) {
    if (pts.length < 2) return;
    const fCu = '#ff6358';
    const bCu = '#58a6ff';
    const haloW = highlighted ? 7.2 : (focused && selectedPin !== undefined ? 6.5 : 5.5);
    const traceW = highlighted ? 3.8 : (focused && selectedPin !== undefined ? 3.25 : 2.8);
    const vias = [];
    pen.globalAlpha = dimmed ? 0.3 : 1;
    let prevOrient = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
      if (dx < 0.25 && dy < 0.25) continue;
      const orient = dx >= dy ? 'h' : 'v';
      if (prevOrient && prevOrient !== orient) vias.push(a);
      prevOrient = orient;
      const layerColor = orient === 'h' ? fCu : bCu;
      pen.beginPath();
      pen.moveTo(a[0], a[1]);
      pen.lineTo(b[0], b[1]);
      pen.strokeStyle = '#151e17';
      pen.lineWidth = haloW;
      pen.stroke();
      pen.strokeStyle = layerColor;
      pen.lineWidth = traceW;
      pen.stroke();
    }
    for (const pt of vias) {
      pen.fillStyle = '#0e1610';
      pen.beginPath();
      pen.arc(pt[0], pt[1], 5.3, 0, Math.PI * 2);
      pen.fill();
      pen.fillStyle = '#f2c762';
      pen.beginPath();
      pen.arc(pt[0], pt[1], 3.9, 0, Math.PI * 2);
      pen.fill();
      pen.fillStyle = '#141d16';
      pen.beginPath();
      pen.arc(pt[0], pt[1], 1.6, 0, Math.PI * 2);
      pen.fill();
    }
    pen.globalAlpha = 1;
  }

  function drawPowerRailFlags() {
    if (!renderedPowerFlags.length) return;
    pen.save();
    pen.font = '700 9.5px ui-monospace, Consolas, monospace';
    pen.textBaseline = 'middle';
    for (const flag of renderedPowerFlags) {
      const dir = flag.side ? 1 : -1;
      const stubX = flag.x + dir * 16;
      pen.strokeStyle = '#151e17';
      pen.lineWidth = 5;
      pen.beginPath();
      pen.moveTo(flag.x, flag.y);
      pen.lineTo(stubX, flag.y);
      pen.stroke();
      pen.strokeStyle = flag.color;
      pen.lineWidth = 2.4;
      pen.beginPath();
      pen.moveTo(flag.x, flag.y);
      pen.lineTo(stubX, flag.y);
      pen.stroke();

      if (flag.role === 'ground') {
        // IEEE earth/ground 3-bar symbol dropping from stub end.
        const gx = stubX;
        const gy = flag.y + 8;
        pen.strokeStyle = flag.color;
        pen.lineWidth = 2;
        pen.beginPath();
        pen.moveTo(gx, flag.y);
        pen.lineTo(gx, gy);
        pen.moveTo(gx - 7, gy);
        pen.lineTo(gx + 7, gy);
        pen.moveTo(gx - 4.5, gy + 3.5);
        pen.lineTo(gx + 4.5, gy + 3.5);
        pen.moveTo(gx - 2, gy + 7);
        pen.lineTo(gx + 2, gy + 7);
        pen.stroke();
        pen.textAlign = dir > 0 ? 'left' : 'right';
        pen.fillStyle = flag.color;
        pen.fillText(flag.label, gx + dir * 9, flag.y);
      } else {
        // IEEE power rail T-bar symbol pointing upward.
        const px = stubX;
        const py = flag.y - 7;
        pen.strokeStyle = flag.color;
        pen.lineWidth = 2;
        pen.beginPath();
        pen.moveTo(px, flag.y);
        pen.lineTo(px, py);
        pen.moveTo(px - 6, py);
        pen.lineTo(px + 6, py);
        pen.stroke();
        pen.textAlign = dir > 0 ? 'left' : 'right';
        pen.fillStyle = flag.color;
        pen.fillText(flag.label, px + dir * 8, py);
      }
    }
    pen.restore();
  }

  function drawNetLabels() {
    if (!showNetLabels || !renderedNetLabels.length) return;
    pen.save();
    pen.font = '700 9px ui-monospace, Consolas, monospace';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    for (const lbl of renderedNetLabels) {
      const w = Math.max(20, pen.measureText(lbl.text).width + 10);
      const h = 14;
      const x = lbl.x - w / 2;
      const y = lbl.y - h / 2;
      pen.fillStyle = '#0f1812eb';
      pen.beginPath();
      pen.roundRect ? pen.roundRect(x, y, w, h, 3) : pen.rect(x, y, w, h);
      pen.fill();
      pen.strokeStyle = lbl.color;
      pen.lineWidth = 1;
      pen.stroke();
      pen.fillStyle = '#edf7e6';
      pen.fillText(lbl.text, lbl.x, lbl.y + 0.5);
    }
    pen.restore();
  }

  function drawWireEndpointCaps(metrics, color) {
    const start = metrics.points[0];
    const end = metrics.points[metrics.points.length - 1];
    if (!start || !end) return;
    for (const pt of [start, end]) {
      pen.fillStyle = '#0e1610';
      pen.beginPath();
      pen.arc(pt[0], pt[1], 6, 0, Math.PI * 2);
      pen.fill();
      pen.fillStyle = color;
      pen.beginPath();
      pen.arc(pt[0], pt[1], 4.2, 0, Math.PI * 2);
      pen.fill();
      pen.fillStyle = '#f8fff2';
      pen.beginPath();
      pen.arc(pt[0], pt[1], 1.7, 0, Math.PI * 2);
      pen.fill();
    }
  }

  function drawSnake(metrics, headDist, reverse, color, bright, alpha) {
    const { total } = metrics;
    if (total <= 1) return;
    const segments = bright ? 8 : 6;
    const spacing = bright ? 9 : 8.5;
    for (let i = segments - 1; i >= 0; i--) {
      const rawDist = headDist - i * spacing;
      if (rawDist < 0 || rawDist > total) continue;
      const dist = reverse ? total - rawDist : rawDist;
      const pos = pointAtDistance(metrics, dist);
      const ratio = 1 - i / segments;
      const size = (bright ? 5.2 : 4.4) + ratio * (bright ? 5.2 : 4.2);
      const half = size / 2;
      pen.globalAlpha = alpha * (0.35 + 0.65 * ratio);
      pen.fillStyle = '#0e1610';
      pen.fillRect(pos.x - half - 1.25, pos.y - half - 1.25, size + 2.5, size + 2.5);
      pen.fillStyle = i === 0 ? '#f6ffed' : color;
      pen.fillRect(pos.x - half, pos.y - half, size, size);
      if (i > 0) {
        const inner = Math.max(2, size * 0.45);
        pen.globalAlpha = alpha * (0.25 + 0.4 * ratio);
        pen.fillStyle = '#ffffff';
        pen.fillRect(pos.x - inner / 2, pos.y - inner / 2, inner, inner);
      } else {
        // Directional pixel eyes on the snake head so it visibly heads toward the terminal.
        const fx = reverse ? -pos.dx : pos.dx;
        const fy = reverse ? -pos.dy : pos.dy;
        const px = -fy;
        const py = fx;
        const eyeForward = size * 0.18;
        const eyeSpread = size * 0.24;
        pen.globalAlpha = alpha;
        pen.fillStyle = '#111a13';
        pen.fillRect(pos.x + fx * eyeForward + px * eyeSpread - 1.1, pos.y + fy * eyeForward + py * eyeSpread - 1.1, 2.2, 2.2);
        pen.fillRect(pos.x + fx * eyeForward - px * eyeSpread - 1.1, pos.y + fy * eyeForward - py * eyeSpread - 1.1, 2.2, 2.2);
      }
    }
    pen.globalAlpha = 1;
  }

  function drawTargetBeacon(pos, color, now, alpha) {
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.015);
    const size = 6 + pulse * 3.5;
    pen.globalAlpha = alpha * (0.55 + 0.4 * pulse);
    pen.fillStyle = '#0e1610';
    pen.fillRect(pos.x - size / 2 - 1, pos.y - size / 2 - 1, size + 2, size + 2);
    pen.fillStyle = color;
    pen.fillRect(pos.x - size / 2, pos.y - size / 2, size, size);
    pen.globalAlpha = 1;
  }

  function drawTerminalPing(pos, color, progress, alpha) {
    if (progress <= 0 || progress >= 1) return;
    const eased = 1 - Math.pow(1 - progress, 3);
    const radius = 4 + eased * 14;
    pen.globalAlpha = alpha * (1 - progress) * 0.95;
    pen.strokeStyle = color;
    pen.lineWidth = 2.5;
    pen.beginPath();
    pen.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
    pen.stroke();
    pen.globalAlpha = alpha * (1 - progress) * 0.65;
    pen.strokeStyle = '#f6ffed';
    pen.lineWidth = 1.5;
    pen.beginPath();
    pen.arc(pos.x, pos.y, Math.max(2, radius * 0.6), 0, Math.PI * 2);
    pen.stroke();
    pen.globalAlpha = 1;
  }

  function stopAnimLoop() {
    if (animFrame) {
      cancelAnimationFrame(animFrame);
      animFrame = 0;
    }
  }

  function ensureAnimLoop() {
    if (animFrame || document.hidden || (!renderedPaths.length && !wireDrag?.moved)) return;
    animFrame = requestAnimationFrame(runAnimFrame);
  }

  function runAnimFrame() {
    animFrame = 0;
    if (document.hidden || (!renderedPaths.length && !wireDrag?.moved)) return;
    paintWires(performance.now());
    animFrame = requestAnimationFrame(runAnimFrame);
  }

  function drawWireDragPreview(now) {
    if (!wireDrag || !wireDrag.moved || !pen) return;
    const fromPad = pads.get(wireDrag.from.id)?.[wireDrag.from.pin];
    if (!fromPad?.pad) return;
    const rect = surface.getBoundingClientRect();
    const invZoom = 1 / zoom;
    const fromBox = fromPad.pad.getBoundingClientRect();
    const ax = (fromBox.left - rect.left + fromBox.width / 2) * invZoom;
    const ay = (fromBox.top - rect.top + fromBox.height / 2) * invZoom;
    let bx = (wireDrag.clientX - rect.left) * invZoom;
    let by = (wireDrag.clientY - rect.top) * invZoom;
    if (wireDrag.valid && wireDrag.target) {
      const toPad = pads.get(wireDrag.target.id)?.[wireDrag.target.pin];
      if (toPad?.pad) {
        const toBox = toPad.pad.getBoundingClientRect();
        bx = (toBox.left - rect.left + toBox.width / 2) * invZoom;
        by = (toBox.top - rect.top + toBox.height / 2) * invZoom;
      }
    }
    const sourceNode = project?.nodes.find(n => n.id === wireDrag.from.id);
    const sourcePin = sourceNode ? model.pins(project, sourceNode)[wireDrag.from.pin] : null;
    const roleColor = wireColors[sourcePin ? colorOf(sourcePin) : 'signal'] || wireColors.signal;
    const invalid = Boolean(wireDrag.target && !wireDrag.valid);
    const strokeColor = invalid ? '#ff6b6b' : roleColor;
    const dx = Math.max(36, Math.min(180, Math.abs(bx - ax) * 0.45));
    const c1x = ax + (fromPad.side ? dx : -dx);
    const c2x = wireDrag.valid && wireDrag.target
      ? bx + ((pads.get(wireDrag.target.id)?.[wireDrag.target.pin]?.side ? 1 : -1) * dx)
      : bx - (fromPad.side ? dx * 0.4 : -dx * 0.4);

    pen.save();
    pen.lineCap = 'round';
    pen.lineJoin = 'round';
    pen.beginPath();
    pen.moveTo(ax, ay);
    pen.bezierCurveTo(c1x, ay, c2x, by, bx, by);
    pen.strokeStyle = '#0e1711';
    pen.lineWidth = wireDrag.valid ? 6.5 : 5;
    pen.globalAlpha = 0.72;
    pen.stroke();

    pen.beginPath();
    pen.moveTo(ax, ay);
    pen.bezierCurveTo(c1x, ay, c2x, by, bx, by);
    pen.strokeStyle = strokeColor;
    pen.lineWidth = wireDrag.valid ? 3.4 : 2.6;
    pen.globalAlpha = 1;
    if (!wireDrag.valid) {
      pen.setLineDash([8, 6]);
      pen.lineDashOffset = -((now / 26) % 28);
    } else {
      pen.shadowColor = strokeColor;
      pen.shadowBlur = 10;
    }
    pen.stroke();

    pen.setLineDash([]);
    pen.shadowBlur = 0;
    pen.fillStyle = strokeColor;
    pen.beginPath();
    pen.arc(ax, ay, 4, 0, Math.PI * 2);
    pen.fill();
    pen.beginPath();
    pen.arc(bx, by, wireDrag.valid ? 5.5 : 3.5, 0, Math.PI * 2);
    pen.fill();
    if (wireDrag.valid) {
      const pulse = 8 + Math.sin(now / 140) * 2;
      pen.strokeStyle = strokeColor;
      pen.lineWidth = 2;
      pen.globalAlpha = 0.75;
      pen.beginPath();
      pen.arc(bx, by, pulse, 0, Math.PI * 2);
      pen.stroke();
    }
    pen.restore();
  }

  function paintWires(now) {
    if (!pen || !canvasLogicalWidth || !canvasLogicalHeight) return;
    pen.setTransform(canvasScale, 0, 0, canvasScale, 0, 0);
    pen.clearRect(0, 0, canvasLogicalWidth, canvasLogicalHeight);
    if (!renderedPaths.length && !renderedPowerFlags.length) {
      if (wireDrag?.moved) drawWireDragPreview(now);
      return;
    }
    pen.lineJoin = 'round';
    pen.lineCap = 'round';

    // Draw custom-highlighted wires last so they stand out cleanly on top of crossing bundles.
    const ordered = wireCustomColors.size
      ? [
        ...renderedPaths.filter(entry => !wireCustomColors.has(entry.wire)),
        ...renderedPaths.filter(entry => wireCustomColors.has(entry.wire))
      ]
      : renderedPaths;

    for (const entry of ordered) {
      const { wire, metrics, phase } = entry;
      const customColor = wireCustomColors.get(wire);
      const color = customColor || entry.color;
      const highlighted = Boolean(customColor);
      const focused = highlighted || wireMatchesSelection(wire);
      const dimmed = !highlighted && selectedPin !== undefined && !focused;
      const baseAlpha = dimmed ? 0.28 : 1;
      const revealAnim = wireAnimations.get(wire);

      if (revealAnim && !revealAnim.done) {
        const duration = Math.max(680, Math.min(1350, metrics.total * 1.45 + 320));
        const elapsed = now - revealAnim.start;
        const target = pointAtDistance(metrics, revealAnim.reverse ? 0 : metrics.total);
        if (elapsed < 0) {
          const origin = pointAtDistance(metrics, revealAnim.reverse ? metrics.total : 0);
          drawTargetBeacon(target, color, now, baseAlpha * 0.7);
          pen.globalAlpha = baseAlpha * 0.85;
          pen.fillStyle = '#f6ffed';
          pen.fillRect(origin.x - 4, origin.y - 4, 8, 8);
          pen.globalAlpha = 1;
          continue;
        }
        if (elapsed < duration) {
          // Faint guide track ahead of the snake so the corridor toward the terminal is readable.
          if (traceRoundedPath(metrics.points)) {
            pen.globalAlpha = baseAlpha * 0.16;
            pen.strokeStyle = color;
            pen.lineWidth = 2;
            pen.stroke();
            pen.globalAlpha = 1;
          }
          drawTargetBeacon(target, color, now, baseAlpha);
          const t = elapsed / duration;
          const headDist = t * metrics.total;
          const grown = revealAnim.reverse
            ? slicePoints(metrics, metrics.total, metrics.total - headDist)
            : slicePoints(metrics, 0, headDist);
          strokePath(grown, color, focused, dimmed, highlighted);
          drawSnake(metrics, headDist, revealAnim.reverse, color, true, baseAlpha);
          continue;
        }
        if (pcbLayerMode) strokePcbPath(metrics.points, focused, dimmed, highlighted);
        else strokePath(metrics.points, color, focused, dimmed, highlighted, entry.hops);
        if (highlighted) drawWireEndpointCaps(metrics, color);
        const pingElapsed = elapsed - duration;
        if (pingElapsed < 420) {
          drawTerminalPing(target, color, pingElapsed / 420, baseAlpha);
          continue;
        }
        revealAnim.done = true;
      } else {
        if (pcbLayerMode) strokePcbPath(metrics.points, focused, dimmed, highlighted);
        else strokePath(metrics.points, color, focused, dimmed, highlighted, entry.hops);
        if (highlighted) drawWireEndpointCaps(metrics, color);
      }

      if (metrics.total < 14) continue;

      const burst = snakeBursts.get(wire);
      if (burst) {
        const speed = 290;
        const tailLen = 72;
        const burstElapsed = now - burst.start;
        if (burstElapsed >= 0) {
          const headDist = (burstElapsed / 1000) * speed;
          if (headDist <= metrics.total + tailLen) {
            drawSnake(metrics, headDist, burst.reverse, color, true, baseAlpha);
            if (headDist >= metrics.total) {
              const target = pointAtDistance(metrics, burst.reverse ? 0 : metrics.total);
              drawTerminalPing(target, color, (headDist - metrics.total) / tailLen, baseAlpha);
            }
            continue;
          }
          snakeBursts.delete(wire);
        }
      }

      // Continuous Snake-style pin train gliding from source pin toward destination terminal.
      const strong = highlighted || (focused && selectedPin !== undefined);
      const speed = strong ? 185 : 135;
      const tailLen = 58;
      const restGap = strong ? 45 : 110;
      const cycle = metrics.total + tailLen + restGap;
      const headDist = ((now / 1000) * speed + phase * cycle) % cycle;
      if (headDist <= metrics.total + tailLen) {
        drawSnake(metrics, headDist, false, color, strong, baseAlpha * (strong ? 1 : (focused ? 0.96 : 0.82)));
        if (headDist >= metrics.total && headDist <= metrics.total + 34) {
          const target = pointAtDistance(metrics, metrics.total);
          drawTerminalPing(target, color, (headDist - metrics.total) / 34, baseAlpha * 0.72);
        }
      }
    }
    drawJunctionDots();
    drawPowerRailFlags();
    drawNetLabels();
    if (wireDrag?.moved) drawWireDragPreview(now);
  }

  function applySchematicTopology(list, endpointFn = null) {
    renderedPowerFlags = [];
    renderedNetLabels = [];
    if (!list.length) {
      renderedJunctions = [];
      return list;
    }
    const { wireNetMap } = extractNetlist(project, registry, model);
    const wireIndexByRef = new Map((project.wires || []).map((w, idx) => [w, idx]));
    const visibleList = [];
    const seenFlags = new Set();

    for (const entry of list) {
      const wIdx = wireIndexByRef.get(entry.wire);
      const net = wIdx !== undefined ? wireNetMap.get(wIdx) : null;
      entry.net = net;
      const role = model.wireRole(project, entry.wire);
      if (powerRailFlagsMode && (role === 'ground' || role === 'power') && endpointFn) {
        const fromPad = pads.get(entry.wire.from)?.[entry.wire.pin];
        const toPad = pads.get(entry.wire.to)?.[entry.wire.toPin ?? 0];
        const label = net?.name || (role === 'ground' ? 'GND' : '+V');
        for (const [nodeId, pinIdx, pad] of [[entry.wire.from, entry.wire.pin, fromPad], [entry.wire.to, entry.wire.toPin ?? 0, toPad]]) {
          const fKey = `${nodeId}:${pinIdx}`;
          if (!pad || seenFlags.has(fKey)) continue;
          seenFlags.add(fKey);
          const ep = endpointFn(pad);
          renderedPowerFlags.push({ x: ep.x, y: ep.y, side: ep.side, label, role, color: entry.color });
        }
        continue;
      }
      visibleList.push(entry);
    }

    if (!visibleList.length) {
      renderedJunctions = [];
      return visibleList;
    }

    const topoInput = visibleList.map((entry, idx) => ({
      points: entry.metrics.points,
      netId: entry.net?.id ?? ('u' + idx),
      color: wireCustomColors.get(entry.wire) || entry.color
    }));
    const { hopsByWire, junctions } = computeSchematicTopology(topoInput);
    visibleList.forEach((entry, idx) => { entry.hops = hopsByWire[idx]; });
    renderedJunctions = junctions;

    // Place non-overlapping net labels along each wire's longest clear straight segment.
    const placedLabels = [];
    for (const entry of visibleList) {
      const text = entry.net?.name;
      if (!text) continue;
      const pts = entry.metrics.points;
      let best = null;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 42) continue;
        // Prefer horizontal segments away from crossing hops.
        const isHoriz = Math.abs(a[1] - b[1]) < 1;
        const score = len + (isHoriz ? 18 : 0);
        if (!best || score > best.score) {
          best = { score, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 };
        }
      }
      if (!best) continue;
      const collides = placedLabels.some(p => Math.abs(p.x - best.x) < 38 && Math.abs(p.y - best.y) < 16);
      if (collides) continue;
      const color = wireCustomColors.get(entry.wire) || entry.color;
      placedLabels.push({ x: best.x, y: best.y, text, color });
    }
    renderedNetLabels = placedLabels;
    return visibleList;
  }

  function recordWire(list, wire, rawPoints, index) {
    const metrics = buildPathMetrics(rawPoints);
    if (metrics.points.length < 2) return;
    const color = wireColors[model.wireRole(project, wire)] || wireColors.signal;
    list.push({ wire, color, metrics, phase: (index * 0.37) % 1 });
  }

  function buildMovedWires(rect, width, height, endpoint) {
    const invZoom = 1 / zoom;
    const obstacles = [...cards.values()].map(card => {
      const box = card.getBoundingClientRect();
      return {
        left: (box.left - rect.left) * invZoom,
        right: (box.right - rect.left) * invZoom,
        top: (box.top - rect.top) * invZoom,
        bottom: (box.bottom - rect.top) * invZoom
      };
    });
    const routeAroundCards = createFreeRouter(width, height, obstacles);
    const list = [];
    routes.forEach(({ wire, from, to }, index) => {
      const a = endpoint(from), b = endpoint(to);
      const left = { x: a.elbow + (a.side ? 5 : -5), y: a.branchY, side: a.side };
      const right = { x: b.elbow + (b.side ? 5 : -5), y: b.branchY, side: b.side };
      const path = routeAroundCards(left, right);
      const bends = path
        ? [[path[0][0], left.y], ...path, [path.at(-1)[0], right.y]]
        : [[left.x, (left.y + right.y) / 2], [right.x, (left.y + right.y) / 2]];
      recordWire(list, wire, [
        [a.x, a.y], [a.elbow, a.y], [left.x, left.y], ...bends,
        [right.x, right.y], [b.elbow, b.y], [b.x, b.y]
      ], index);
    });
    return list;
  }

  function drawWires(skipReapply = false) {
    frame = 0;
    if (!pen) return;
    const width = surface.offsetWidth;
    const height = surface.offsetHeight;
    if (!width || !height) return;
    if (!skipReapply) applySavedPositions();
    const scale = Math.min((devicePixelRatio || 1) * Math.max(1, zoom), 2, 8192 / height, 8192 / width);
    const pxW = Math.max(1, Math.round(width * scale));
    const pxH = Math.max(1, Math.round(height * scale));
    if (pxW !== canvasPixelWidth || pxH !== canvasPixelHeight) {
      canvas.width = pxW;
      canvas.height = pxH;
      canvasPixelWidth = pxW;
      canvasPixelHeight = pxH;
    }
    canvasLogicalWidth = width;
    canvasLogicalHeight = height;
    canvasScale = scale;

    if (!routes.length) {
      renderedPaths = [];
      renderedJunctions = [];
      renderedPowerFlags = [];
      renderedNetLabels = [];
      if (wireDrag?.moved) {
        paintWires(performance.now());
        ensureAnimLoop();
      } else {
        stopAnimLoop();
        pen.setTransform(scale, 0, 0, scale, 0, 0);
        pen.clearRect(0, 0, width, height);
      }
      return;
    }
    const rect = surface.getBoundingClientRect();
    const invZoom = 1 / zoom;
    function endpoint(terminal) {
      const box = terminal.pad.getBoundingClientRect();
      const card = terminal.card.getBoundingClientRect();
      const y = (box.top - rect.top + box.height / 2) * invZoom;
      return {
        ...terminal,
        x: (box.left - rect.left + box.width / 2) * invZoom,
        y,
        elbow: ((terminal.side ? card.right : card.left) - rect.left) * invZoom + (terminal.side ? 4 : -4),
        branchY: y + terminal.branch
      };
    }
    if (mission === workbench || positions.size) {
      renderedPaths = applySchematicTopology(buildMovedWires(rect, width, height, endpoint), endpoint);
      paintWires(performance.now());
      ensureAnimLoop();
      return;
    }
    const banks = [...blocks.children].map(bank => bank.getBoundingClientRect());
    if (banks.length !== 2) return;
    const layout = blocks.getBoundingClientRect();
    const edges = [
      [(layout.left - rect.left) * invZoom, (banks[0].left - rect.left) * invZoom],
      [(banks[0].right - rect.left) * invZoom, (banks[1].left - rect.left) * invZoom],
      [(banks[1].right - rect.left) * invZoom, (layout.right - rect.left) * invZoom]
    ];
    const runs = [[], [], []];
    function run(lane, y1, y2) {
      const segment = { start: Math.min(y1, y2), end: Math.max(y1, y2) };
      runs[lane].push(segment);
      return segment;
    }
    const paths = routes.map(route => {
      const from = endpoint(route.from);
      const to = endpoint(route.to);
      if (!route.crossing) {
        from.run = to.run = run(from.lane, from.branchY, to.branchY);
        return { route, from, to };
      }
      const { card } = route.crossing;
      const crossY = crossingHeight(route.crossing, card ? (card.getBoundingClientRect().top - rect.top) * invZoom : 0);
      from.run = run(from.lane, from.branchY, crossY);
      to.run = run(to.lane, to.branchY, crossY);
      return { route, from, to, crossY };
    });
    const counts = runs.map(allocateTracks);

    let resized = false;
    edges.forEach(([left, right], lane) => {
      if (!counts[lane]) return;
      const needed = 2 * clearance + (counts[lane] - 1) * pitch;
      if (right - left + 0.1 < needed && needed > gutterMinimums[lane]) {
        gutterMinimums[lane] = needed;
        surface.style.setProperty(gutterStyles[lane], needed + 'px');
        resized = true;
      }
    });
    if (resized) {
      scheduleDraw();
      return;
    }
    function track(endpoint) {
      const [left, right] = edges[endpoint.lane];
      return (left + right) / 2 + (endpoint.run.track - (counts[endpoint.lane] - 1) / 2) * pitch;
    }
    const list = [];
    paths.forEach(({ route, from, to, crossY }, index) => {
      const x1 = track(from), x2 = track(to);
      const crossing = crossY === undefined ? [] : [[x1, crossY], [x2, crossY]];
      recordWire(list, route.wire, [
        [from.x, from.y], [from.elbow, from.y], [from.elbow + (from.side ? 5 : -5), from.branchY],
        [x1, from.branchY], ...crossing, [x2, to.branchY],
        [to.elbow + (to.side ? 5 : -5), to.branchY], [to.elbow, to.y], [to.x, to.y]
      ], index);
    });
    renderedPaths = applySchematicTopology(list, endpoint);
    paintWires(performance.now());
    ensureAnimLoop();
  }

  async function getJSON(url, options) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || 'The local Codex bridge is unavailable.');
    return data;
  }

  const timeout = milliseconds => ({ signal: AbortSignal.timeout?.(milliseconds) });

  function maskKey(key) {
    if (!key) return '';
    return key.length <= 10 ? '••••••' : key.slice(0, 6) + '…' + key.slice(-4);
  }

  function detectProviderFromKey(apiKey) {
    if (apiKey.startsWith('sk-ant-')) return 'anthropic';
    if (apiKey.startsWith('sk-or-v1-') || apiKey.startsWith('sk-or-')) return 'openrouter';
    if (/^AIza[0-9A-Za-z_-]{25,}$/.test(apiKey)) return 'gemini';
    if (/^gsk_[0-9A-Za-z_-]{20,}$/.test(apiKey)) return 'groq';
    if (/^xai-[0-9A-Za-z_-]{20,}$/.test(apiKey)) return 'xai';
    if (/^fw_[0-9A-Za-z_-]{16,}$/.test(apiKey)) return 'fireworks';
    if (/^sk-(?:proj-)?[0-9A-Za-z_-]{20,}$/.test(apiKey)) return 'openai';
    return null;
  }

  function parseOmniInput(rawValue) {
    const raw = String(rawValue || '').trim();
    if (!raw) return { mode: 'search', query: '' };

    // Explicit provider syntax: "provider:key", "provider:key|model", or "custom:https://...|key|model"
    const explicit = /^(openai|anthropic|claude|gemini|openrouter|groq|xai|deepseek|mistral|together|fireworks|custom)\s*[:=]\s*(.+)$/i.exec(raw);
    if (explicit) {
      let provider = explicit[1].toLowerCase();
      if (provider === 'claude') provider = 'anthropic';
      const rest = explicit[2].trim();
      if (provider === 'custom') {
        const [baseUrl = '', apiKey = '', model = ''] = rest.split('|').map(part => part.trim());
        if (baseUrl && apiKey.length >= 8 && !/\s/.test(apiKey)) {
          return { mode: 'key', provider, label: LLM_PROVIDER_META.custom.label, apiKey, baseUrl, model };
        }
      } else {
        const [apiKey = '', model = ''] = rest.split('|').map(part => part.trim());
        if (apiKey.length >= 8 && !/\s/.test(apiKey)) {
          return { mode: 'key', provider, label: LLM_PROVIDER_META[provider].label, apiKey, baseUrl: '', model };
        }
      }
    }

    // Auto-detected API key (single token with known LLM prefix)
    if (!/\s/.test(raw)) {
      const detected = detectProviderFromKey(raw);
      if (detected) {
        return { mode: 'key', provider: detected, label: LLM_PROVIDER_META[detected].label, apiKey: raw, baseUrl: '', model: '' };
      }
    }

    // Product URL (full https:// URL or bare adafruit.com / pololu.com link)
    if (!/\s/.test(raw) && (/^https?:\/\/\S+/i.test(raw) || /^(?:www\.)?(?:adafruit|pololu)\.com\/\S+/i.test(raw))) {
      const normalized = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
      try {
        const parsed = new URL(normalized);
        if (parsed.hostname.includes('.')) return { mode: 'url', url: parsed.href };
      } catch { /* fall through to search */ }
    }

    return { mode: 'search', query: raw };
  }

  function loadStoredLlmConfig() {
    try {
      const raw = window.localStorage?.getItem(LLM_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.apiKey !== 'string' || parsed.apiKey.length < 8) return null;
      const provider = LLM_PROVIDER_META[parsed.provider] ? parsed.provider : (detectProviderFromKey(parsed.apiKey) || 'openai');
      return {
        provider,
        apiKey: parsed.apiKey.trim(),
        model: typeof parsed.model === 'string' ? parsed.model.trim() : '',
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl.trim() : ''
      };
    } catch {
      return null;
    }
  }

  function saveLlmConfig(next) {
    const provider = LLM_PROVIDER_META[next.provider] ? next.provider : (detectProviderFromKey(next.apiKey) || 'openai');
    const clean = {
      provider,
      apiKey: String(next.apiKey || '').trim(),
      model: String(next.model || '').trim(),
      baseUrl: String(next.baseUrl || '').trim()
    };
    if (clean.apiKey.length < 8 || /\s/.test(clean.apiKey)) {
      throw Error('Enter a valid LLM API key.');
    }
    if (provider === 'custom' && !/^https?:\/\/\S+/i.test(clean.baseUrl)) {
      throw Error('Custom LLM requires an HTTPS base URL (e.g. https://api.example.com/v1).');
    }
    llmConfig = clean;
    try { window.localStorage?.setItem(LLM_KEY, JSON.stringify(clean)); } catch { /* ignore quota errors */ }
    syncAiUi();
  }

  function clearLlmConfig() {
    llmConfig = null;
    try { window.localStorage?.removeItem(LLM_KEY); } catch { /* ignore */ }
    syncAiUi();
  }

  function aiReady() {
    return Boolean(llmConfig || bridgeReady);
  }

  function syncAiUi() {
    const meta = llmConfig ? LLM_PROVIDER_META[llmConfig.provider] : null;
    const ready = aiReady();
    const aiBtn = $('aiSettings');
    aiBtn.classList.toggle('ready', ready);
    if ($('omniForm')) $('omniForm').dataset.ai = ready ? 'ready' : 'idle';
    aiBtn.title = llmConfig
      ? `AI ready · ${meta?.label || 'LLM'} (${llmConfig.model || meta?.defaultModel || 'default'})`
      : bridgeReady ? 'AI ready · Local Codex bridge' : 'AI settings';

    const statusEl = $('providerStatus');
    if (llmConfig) {
      const via = local && localLlmProxyAvailable ? 'via local server' : 'direct from browser';
      statusEl.textContent = `Using ${meta?.label || llmConfig.provider} (${llmConfig.model || meta?.defaultModel || 'default'}) · key ${maskKey(llmConfig.apiKey)} · ${via}`;
    } else if (bridgeReady) {
      statusEl.textContent = 'Connected · ' + (bridgeVersion || 'Local Codex bridge');
    } else if (!local) {
      statusEl.textContent = 'Paste any LLM API key in the bottom bar (or below) to enable AI auto-wiring.';
    } else {
      statusEl.textContent = 'Local Codex bridge not detected. Paste any LLM API key below or in the bottom bar.';
    }

    const providerSelect = $('llmProvider');
    const keyInput = $('llmApiKey');
    const modelInput = $('llmModel');
    const baseInput = $('llmBaseUrl');
    const clearBtn = $('clearLlmKey');
    if (providerSelect && document.activeElement !== providerSelect) {
      providerSelect.value = llmConfig ? llmConfig.provider : 'auto';
    }
    if (keyInput && document.activeElement !== keyInput) {
      keyInput.value = llmConfig ? llmConfig.apiKey : '';
    }
    if (modelInput && document.activeElement !== modelInput) {
      modelInput.value = llmConfig ? llmConfig.model : '';
      modelInput.placeholder = meta?.defaultModel || 'Default for provider';
    }
    if (baseInput && document.activeElement !== baseInput) {
      baseInput.value = llmConfig ? llmConfig.baseUrl : '';
    }
    if ($('llmBaseUrlField')) {
      const currentProv = providerSelect ? providerSelect.value : 'auto';
      $('llmBaseUrlField').hidden = currentProv !== 'custom';
    }
    if (clearBtn) clearBtn.hidden = !llmConfig;
  }

  function syncOmniBar() {
    const form = $('omniForm');
    const badge = $('omniMode');
    const action = $('omniAction');
    if (!form || !badge || !action) return;
    const parsed = parseOmniInput($('partSearch').value);
    const scraping = Boolean(lookup && ['queued', 'scraping'].includes(lookup.status));
    form.dataset.mode = parsed.mode;
    badge.dataset.mode = parsed.mode;
    if (parsed.mode === 'key') {
      badge.textContent = parsed.label + ' key';
      action.textContent = 'Use key';
      action.hidden = false;
      action.disabled = false;
    } else if (parsed.mode === 'url') {
      badge.textContent = 'URL';
      action.textContent = scraping ? 'Scraping…' : 'Add part';
      action.hidden = false;
      action.disabled = scraping;
    } else {
      badge.textContent = 'Search';
      action.textContent = 'Add';
      const hasMatches = mission === workbench && parsed.query.length > 0 && matchingParts(parsed.query.toLowerCase()).length > 0;
      action.hidden = !hasMatches;
      action.disabled = false;
    }
  }

  function missingComponent() {
    if (mission !== workbench) return null;
    const parsed = parseOmniInput($('partSearch').value);
    if (parsed.mode === 'search' && parsed.query.length >= 2 && !matchingParts(parsed.query.toLowerCase()).length) {
      return { name: parsed.query };
    }
    return missing;
  }

  async function followScraper(current) {
    try {
      while (lookup === current && ['queued', 'scraping'].includes(current.status)) {
        await new Promise(resolve => setTimeout(resolve, 2200));
        if (lookup !== current) return;
        const { job } = await getJSON('/api/catalog/scrape/' + current.id, timeout(5000));
        Object.assign(current, job);
      }
      if (lookup !== current) return;
      if (current.status === 'found') {
        await refreshLiveCatalog();
        if (lookup !== current) return;
        if (!catalog.some(def => def.id === current.partId)) await refreshLiveCatalog();
        if (lookup !== current) return;
        current.part = catalog.find(def => def.id === current.partId);
        if (!current.part) throw Error('The result is unavailable in the local catalog.');
        hotbarVersion = '';
      }
    } catch (error) {
      current.status = 'error';
      current.message = error.message;
    }
    if (lookup === current) updateView();
  }

  async function submitProductUrl(url) {
    const scraping = Boolean(lookup && ['queued', 'scraping'].includes(lookup.status));
    if (scraping) return;
    if (!scraperAvailable) {
      message = 'Start the local Canvas server to scrape product URLs.';
      updateStatus();
      return;
    }
    const part = missing;
    const current = { name: part?.name || url, target: part?.target, status: 'queued' };
    lookup = current;
    $('partSearch').value = '';
    message = '';
    renderHotbar();
    updateStatus();
    try {
      const { job } = await getJSON('/api/catalog/scrape', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, missingPart: part?.name || undefined })
      });
      if (lookup !== current) return;
      Object.assign(current, job);
      void followScraper(current);
    } catch (error) {
      if (lookup !== current) return;
      current.status = 'error';
      current.message = error.message;
      updateStatus();
    }
  }

  function handleOmniSubmit(event) {
    event.preventDefault();
    const parsed = parseOmniInput($('partSearch').value);
    if (parsed.mode === 'key') {
      try {
        saveLlmConfig(parsed);
        $('partSearch').value = '';
        const meta = LLM_PROVIDER_META[llmConfig.provider];
        message = `AI ready · ${meta?.label || llmConfig.provider} (${llmConfig.model || meta?.defaultModel || 'default'})`;
        renderHotbar();
        updateStatus();
      } catch (error) {
        message = error.message;
        updateStatus();
      }
      return;
    }
    if (parsed.mode === 'url') {
      void submitProductUrl(parsed.url);
      return;
    }
    if (mission === workbench && parsed.query) {
      const matches = matchingParts(parsed.query.toLowerCase());
      if (matches.length) {
        const controller = project.nodes[0];
        const first = matches[0];
        $('partSearch').value = '';
        renderHotbar();
        if (controller.type === first.id) choose(controller.id);
        else addFromHotbar(first.id);
      }
    }
  }

  function useFoundPart() {
    if (!lookup?.part || waiting || proposal) return;
    const { target, part } = lookup;
    lookup = null;
    missing = null;
    boardSuggestion = null;
    $('partSearch').value = '';
    if (target && project.nodes.some(node => node.id === target)) {
      choose(target, undefined, false);
      void requestPinout(target, part.id);
    } else {
      addFromHotbar(part.id);
    }
  }

  function parseJsonPlan(rawText) {
    const trimmed = String(rawText || '').trim();
    const stripped = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try { return JSON.parse(stripped); } catch {
      const start = stripped.indexOf('{');
      const end = stripped.lastIndexOf('}');
      if (start >= 0 && end > start) return JSON.parse(stripped.slice(start, end + 1));
      throw new SyntaxError('Invalid JSON plan.');
    }
  }

  async function runDirectBrowserPinout(id, preferredPart) {
    const meta = LLM_PROVIDER_META[llmConfig.provider] || LLM_PROVIDER_META.openai;
    const modelName = llmConfig.model || meta.defaultModel;
    const baseUrl = (llmConfig.baseUrl || meta.baseUrl).replace(/\/+$/, '');
    const context = {
      target: id,
      preferredPart: preferredPart || undefined,
      components: project.nodes.map(node => ({
        id: node.id,
        type: node.type,
        name: registry.get(node.type)?.name || node.type,
        pins: model.pins(project, node).map(p => ({ id: p.id, name: p.name, kind: p.kind, optional: p.optional || undefined }))
      })),
      wires: project.wires.map(w => {
        const fromNode = project.nodes.find(n => n.id === w.from);
        const toNode = project.nodes.find(n => n.id === w.to);
        return [w.from, model.pins(project, fromNode)[w.pin]?.id || w.pin, w.to, model.pins(project, toNode)[w.toPin ?? 0]?.id || (w.toPin ?? 0)];
      }),
      availableParts: catalog.slice(0, 60).map(def => ({
        id: def.id, name: def.name, category: def.category,
        pins: (def.pins || []).map(p => ({ id: p.id, name: p.name, kind: p.kind }))
      }))
    };
    const prompt = [
      'You are the wiring planner for Microcontrollers Canvas. Plan a safe connection between the target component and the controller, preserving existing wires. Return ONLY JSON matching:',
      '{"summary":"One short sentence","missingPart":"","recommendedBoard":"","parts":[{"id":"support1","type":"catalog-type","ohms":220}],"directions":[{"node":"controller","pin":"D1","kind":"input"}],"wires":[{"from":{"node":"controller","pin":"D1"},"to":{"node":"support1","pin":"a"}}]}',
      JSON.stringify(context)
    ].join('\n\n');

    let text = '';
    if (meta.protocol === 'gemini') {
      const endpoint = `${baseUrl}/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(llmConfig.apiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(data?.error?.message || `Gemini request failed (${res.status}).`);
      text = (data?.candidates?.[0]?.content?.parts || []).map(p => p?.text || '').join('');
    } else if (meta.protocol === 'anthropic') {
      const res = await fetch(`${baseUrl}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': llmConfig.apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({ model: modelName, max_tokens: 2048, temperature: 0.2, messages: [{ role: 'user', content: prompt }] })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(data?.error?.message || `Anthropic request failed (${res.status}).`);
      text = (data?.content || []).filter(b => b?.type === 'text').map(b => b.text).join('');
    } else {
      const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${llmConfig.apiKey}` };
      const res = await fetch(endpoint, {
        method: 'POST', headers,
        body: JSON.stringify({
          model: modelName, temperature: 0.2, response_format: { type: 'json_object' },
          messages: [{ role: 'system', content: 'Return only valid JSON.' }, { role: 'user', content: prompt }]
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(data?.error?.message || `${meta.label} request failed (${res.status}).`);
      text = data?.choices?.[0]?.message?.content || '';
    }
    return parseJsonPlan(text);
  }

  async function requestPinout(id, preferredPart) {
    if (waiting || proposal) return;
    if (!aiReady()) {
      const targetNode = project.nodes.find(node => node.id === id);
      message = (targetNode ? 'Added ' + caption(targetNode, true) + ' · ' : '') + 'Drag pins to wire, or paste an LLM API key below.';
      updateStatus();
      return;
    }
    const base = project;
    if (missing?.target === id) missing = null;
    if (boardSuggestion?.targetId === id) boardSuggestion = null;
    const request = { id };
    waiting = request;
    renderDetails();
    updateStatus();
    try {
      let plan;
      if (local && (localLlmProxyAvailable || !llmConfig)) {
        const res = await getJSON('/api/codex/pinout', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project, target: id, preferredPart, llm: llmConfig || undefined })
        });
        plan = res.plan;
      } else {
        plan = await runDirectBrowserPinout(id, preferredPart);
      }
      if (base !== project) return;
      const result = applyPlan(project, id, plan, registry, model);
      if (typeof plan.summary === 'string' && plan.summary.trim()) nodeRemarks.set(id, plan.summary.trim());
      if (result.additions.length) {
        proposal = { result, approved: 0, summary: shortReason(plan.summary), target: id };
        boardSuggestion = null;
        message = '';
      } else if (result.addedWires.length) {
        boardSuggestion = null;
        applyResult(result, shortReason(plan.summary), id);
      } else {
        const reason = plan.summary.trim();
        const recId = typeof plan.recommendedBoard === 'string' ? plan.recommendedBoard.trim() : '';
        const recDef = recId && recId !== project.nodes[0]?.type ? registry.get(recId) : null;
        if (recDef && isControllerBoard(recDef)) {
          boardSuggestion = { boardId: recDef.id, targetId: id, reason };
          missing = null;
          message = '';
        } else if (typeof plan.missingPart === 'string' && plan.missingPart.trim()) {
          missing = { name: plan.missingPart.trim().slice(0, 120), reason, target: id };
          message = '';
        } else {
          message = reason || 'No safe route found.';
        }
      }
    } catch (error) {
      if (base === project) {
        message = error.message;
        if (error.message) nodeRemarks.set(id, error.message);
      }
    } finally {
      if (waiting === request) waiting = null;
      updateView();
    }
  }

  function applyResult(result, summary, id) {
    // Apply every validated wire in one step while preserving earlier wire IDs and colors.
    const oldWires = project.wires;
    result.project.wires = [...oldWires, ...result.addedWires];
    project = result.project;
    for (const wire of result.addedWires) revealed.add(wire);
    queueWireSnakes(result.addedWires);
    if (missing?.target === id) missing = null;
    selection = id;
    selectedPin = undefined;
    message = summary;
    scheduleAutosave();
  }

  function acceptSupport() {
    if (!proposal) return;
    proposal.approved++;
    if (proposal.approved === proposal.result.additions.length) {
      applyResult(proposal.result, proposal.summary, proposal.target);
      proposal = null;
    }
    updateView();
  }

  function wireKey(wire) {
    return `${wire.from}:${wire.pin}->${wire.to}:${wire.toPin ?? 0}`;
  }

  function ensureProjectId() {
    if (!isValidProjectId(currentProjectId)) currentProjectId = generateProjectId();
    return currentProjectId;
  }

  function serializeDiagram(name = 'Blockcraft diagram') {
    const posObj = {};
    for (const [id, pt] of positions) posObj[id] = { x: Math.round(pt.x), y: Math.round(pt.y) };
    const bankObj = {};
    for (const [id, bank] of assignedBanks) bankObj[id] = bank;
    const remarkObj = {};
    for (const [id, text] of nodeRemarks) remarkObj[id] = text;
    const colorObj = {};
    for (const [wire, color] of wireCustomColors) colorObj[wireKey(wire)] = color;
    return {
      projectId: ensureProjectId(),
      name,
      savedAt: new Date().toISOString(),
      sequence,
      project: {
        name: project.name || name,
        boards: [],
        nodes: project.nodes.map(({ firmware, ...node }) => structuredClone(node)),
        wires: project.wires.map(w => ({ ...w }))
      },
      positions: posObj,
      assignedBanks: bankObj,
      remarks: remarkObj,
      wireColors: colorObj
    };
  }

  function scheduleAutosave() {
    if (mission !== workbench || !project?.nodes?.length) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      if (mission !== workbench || !project?.nodes?.length) return;
      const snapshot = serializeDiagram('Autosave');
      try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(snapshot)); } catch {}
      if (local) {
        void fetch('/api/pinout/autosave', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot)
        }).catch(() => {});
      }
    }, 300);
  }

  function clearAutosave() {
    clearTimeout(autosaveTimer);
    try { localStorage.removeItem(AUTOSAVE_KEY); } catch {}
    if (local) void fetch('/api/pinout/autosave', { method: 'DELETE' }).catch(() => {});
  }

  function readLocalAutosave() {
    try {
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  function readLocalSavedList() {
    try {
      const raw = localStorage.getItem(SAVED_LIST_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }

  function writeLocalSavedList() {
    try { localStorage.setItem(SAVED_LIST_KEY, JSON.stringify([...savedDiagrams.values()].slice(0, 30))); } catch {}
  }

  function validSnapshot(snapshot) {
    if (!snapshot?.project || !Array.isArray(snapshot.project.nodes) || snapshot.project.nodes.length < 1) return false;
    try { return model.valid(snapshot.project); }
    catch { return false; }
  }

  function defaultDiagramName() {
    const base = project.nodes[0] ? caption(project.nodes[0], true) : 'Blockcraft';
    const extras = project.nodes
      .filter(node => node.id !== 'controller' && node.id !== 'power')
      .slice(0, 2)
      .map(node => caption(node, true));
    return extras.length ? base + ' + ' + extras.join(' + ') : base + ' diagram';
  }

  async function saveNamedDiagram() {
    if (!project?.nodes?.length) return;
    const suggested = defaultDiagramName();
    const entered = typeof window.prompt === 'function' ? window.prompt('Save diagram name:', suggested) : suggested;
    if (entered === null) return;
    const name = entered.trim() || suggested;
    const snapshot = serializeDiagram(name);
    let record = { id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || ('diagram-' + Date.now()), ...snapshot };
    if (local) {
      try {
        const response = await getJSON('/api/pinout/diagrams', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot)
        });
        if (response?.diagram?.id) record = response.diagram;
      } catch (error) {
        message = 'Saved in browser only (' + error.message + ')';
        updateStatus();
      }
    }
    savedDiagrams.set(record.id, record);
    writeLocalSavedList();
    rebuildMissionSelect();
    message = 'Saved locally · ' + record.name;
    updateStatus();
    scheduleAutosave();
  }

  function escapeXml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function svgRoundedPath(pts, hops = null) {
    if (!pts || pts.length < 2) return '';
    const f = n => Number(n.toFixed(2));
    let d = `M ${f(pts[0][0])} ${f(pts[0][1])}`;
    const emitSegmentHops = segIdx => {
      const list = hops?.get(segIdx);
      if (!list || !list.length) return;
      const a0 = pts[segIdx], a1 = pts[segIdx + 1];
      const ltr = a1[0] >= a0[0];
      for (const hop of list) {
        const entryX = ltr ? hop.x - hop.r : hop.x + hop.r;
        const exitX = ltr ? hop.x + hop.r : hop.x - hop.r;
        // Sweep flag 1 arcs upward left->right, 0 arcs upward right->left in SVG Y-down coordinates.
        d += ` L ${f(entryX)} ${f(hop.y)} A ${f(hop.r)} ${f(hop.r)} 0 0 ${ltr ? 1 : 0} ${f(exitX)} ${f(hop.y)}`;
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
        d += ` L ${f(curr[0])} ${f(curr[1])}`;
      } else {
        d += ` L ${f(curr[0] + (dx1 / len1) * r)} ${f(curr[1] + (dy1 / len1) * r)}`;
        d += ` Q ${f(curr[0])} ${f(curr[1])} ${f(curr[0] + (dx2 / len2) * r)} ${f(curr[1] + (dy2 / len2) * r)}`;
      }
    }
    emitSegmentHops(pts.length - 2);
    const last = pts[pts.length - 1];
    d += ` L ${f(last[0])} ${f(last[1])}`;
    return d;
  }

  function inlinePhotoDataUrl(img) {
    if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight) return null;
    try {
      const w = Math.min(img.naturalWidth, 320);
      const h = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w, h);
      return c.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  function buildDiagramSvg() {
    if (!project?.nodes?.length || !cards.size) return '';
    drawWires(true);
    const rect = surface.getBoundingClientRect();
    const invZoom = 1 / zoom;
    const toScene = box => ({
      x: (box.left - rect.left) * invZoom,
      y: (box.top - rect.top) * invZoom,
      w: box.width * invZoom,
      h: box.height * invZoom
    });
    const f = n => Number(n.toFixed(2));

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const includePoint = (x, y) => {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };

    const nodeEntries = [];
    for (const node of project.nodes) {
      const record = cardRecords.get(node.id);
      if (!record?.card) continue;
      const box = toScene(record.card.getBoundingClientRect());
      includePoint(box.x, box.y);
      includePoint(box.x + box.w, box.y + box.h);
      nodeEntries.push({ node, record, box });
    }
    for (const entry of renderedPaths) {
      for (const pt of entry.metrics.points) includePoint(pt[0], pt[1]);
    }
    if (!Number.isFinite(minX)) return '';

    const pad = 36;
    const headerH = 38;
    const vx = Math.floor(minX - pad);
    const vy = Math.floor(minY - pad - headerH);
    const vw = Math.ceil((maxX - minX) + pad * 2);
    const vh = Math.ceil((maxY - minY) + pad * 2 + headerH);
    const wiredPins = new Set([...revealed].flatMap(wire => [wire.from + ':' + wire.pin, wire.to + ':' + (wire.toPin ?? 0)]));
    const roleFill = { signal: wireColors.signal, power: wireColors.power, ground: wireColors.ground };
    const title = defaultDiagramName();

    const cardParts = [];
    for (const { node, record, box } of nodeEntries) {
      const { card, header, picture, nodeControls, nodePads } = record;
      const hBox = toScene(header.getBoundingClientRect());
      const pBox = toScene(picture.getBoundingClientRect());
      const parts = [];
      parts.push(`<g class="block" data-node="${escapeXml(node.id)}">`);
      parts.push(`<rect x="${f(box.x)}" y="${f(box.y)}" width="${f(box.w)}" height="${f(box.h)}" rx="6" fill="#233429" stroke="#4c6d49" stroke-width="1.5"/>`);
      parts.push(`<path d="M ${f(box.x + 6)} ${f(box.y)} H ${f(box.x + box.w - 6)} Q ${f(box.x + box.w)} ${f(box.y)} ${f(box.x + box.w)} ${f(box.y + 6)} V ${f(hBox.y + hBox.h)} H ${f(box.x)} V ${f(box.y + 6)} Q ${f(box.x)} ${f(box.y)} ${f(box.x + 6)} ${f(box.y)} Z" fill="#ffffff" fill-opacity="0.06"/>`);
      parts.push(`<text x="${f(box.x + box.w / 2)}" y="${f(hBox.y + hBox.h / 2 + 4)}" text-anchor="middle" fill="#edf4e8" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700">${escapeXml(titleFor(node))}</text>`);

      parts.push(`<rect x="${f(pBox.x)}" y="${f(pBox.y)}" width="${f(pBox.w)}" height="${f(pBox.h)}" rx="4" fill="#17251d" stroke="#2f4434" stroke-width="1"/>`);
      const photoImg = card.querySelector('.block-main .part-photo');
      const dataUrl = photoImg && card.querySelector('.block-main .photo-ready') ? inlinePhotoDataUrl(photoImg) : null;
      if (dataUrl) {
        parts.push(`<rect x="${f(pBox.x + 2)}" y="${f(pBox.y + 2)}" width="${f(Math.max(1, pBox.w - 4))}" height="${f(Math.max(1, pBox.h - 4))}" rx="3" fill="#f3f6ef"/>`);
        parts.push(`<image href="${dataUrl}" x="${f(pBox.x + 4)}" y="${f(pBox.y + 4)}" width="${f(Math.max(1, pBox.w - 8))}" height="${f(Math.max(1, pBox.h - 8))}" preserveAspectRatio="xMidYMid meet"/>`);
      } else {
        const cx = pBox.x + pBox.w / 2;
        const cy = pBox.y + pBox.h / 2;
        parts.push(`<rect x="${f(cx - 16)}" y="${f(cy - 14)}" width="32" height="28" rx="3" fill="#2c4433" stroke="#84ce76" stroke-width="2"/>`);
      }

      const pins = model.pins(project, node);
      for (let i = 0; i < nodeControls.length; i++) {
        const control = nodeControls[i];
        const padInfo = nodePads[i];
        const pin = pins[i];
        if (!control || !padInfo?.pad || !pin) continue;
        const padBox = toScene(padInfo.pad.getBoundingClientRect());
        const ctrlBox = toScene(control.getBoundingClientRect());
        const isWired = wiredPins.has(node.id + ':' + i);
        const role = colorOf(pin);
        const padColor = isWired ? (roleFill[role] || '#b8f477') : '#84937a';
        const textColor = pin.kind === 'reserved' ? '#7f8a7d' : (isWired ? '#edf4e8' : '#b0c3ad');
        parts.push(`<rect x="${f(padBox.x)}" y="${f(padBox.y)}" width="${f(padBox.w)}" height="${f(padBox.h)}" rx="1" fill="${padColor}"/>`);
        const isRight = padInfo.side === 1;
        const tx = isRight ? padBox.x - 4 : padBox.x + padBox.w + 4;
        const ty = ctrlBox.y + ctrlBox.h / 2 + 3.5;
        parts.push(`<text x="${f(tx)}" y="${f(ty)}" text-anchor="${isRight ? 'end' : 'start'}" fill="${textColor}" font-family="ui-monospace, Consolas, monospace" font-size="10.5">${escapeXml(pin.name)}</text>`);
      }
      parts.push('</g>');
      cardParts.push(parts.join(''));
    }

    const orderedWires = wireCustomColors.size
      ? [
        ...renderedPaths.filter(entry => !wireCustomColors.has(entry.wire)),
        ...renderedPaths.filter(entry => wireCustomColors.has(entry.wire))
      ]
      : renderedPaths;
    const wireParts = [];
    for (const entry of orderedWires) {
      const pts = entry.metrics.points;
      const customColor = wireCustomColors.get(entry.wire);
      const color = customColor || entry.color;
      const highlighted = Boolean(customColor);
      const label = wireRouteLabel(entry.wire);
      const start = pts[0];
      const end = pts[pts.length - 1];
      if (pcbLayerMode) {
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
          const layerColor = orient === 'h' ? '#ff6358' : '#58a6ff';
          const line = `M ${f(a[0])} ${f(a[1])} L ${f(b[0])} ${f(b[1])}`;
          segs.push(
            `<path d="${line}" fill="none" stroke="#151e17" stroke-width="${highlighted ? 7.2 : 5.5}" stroke-linecap="round"/>` +
            `<path d="${line}" fill="none" stroke="${layerColor}" stroke-width="${highlighted ? 3.8 : 2.8}" stroke-linecap="round"/>`
          );
        }
        for (const pt of vias) {
          segs.push(
            `<circle cx="${f(pt[0])}" cy="${f(pt[1])}" r="3.9" fill="#f2c762" stroke="#0e1610" stroke-width="1.4"/>` +
            `<circle cx="${f(pt[0])}" cy="${f(pt[1])}" r="1.5" fill="#141d16"/>`
          );
        }
        wireParts.push(`<g class="wire"><title>${escapeXml(label)}</title>${segs.join('')}</g>`);
      } else {
        const d = svgRoundedPath(pts, entry.hops);
        if (!d) continue;
        wireParts.push(
          `<g class="wire"><title>${escapeXml(label)}</title>` +
          `<path d="${d}" fill="none" stroke="#151e17" stroke-width="${highlighted ? 7.2 : 5.5}" stroke-linecap="round" stroke-linejoin="round"/>` +
          `<path d="${d}" fill="none" stroke="${escapeXml(color)}" stroke-width="${highlighted ? 3.8 : 2.75}" stroke-linecap="round" stroke-linejoin="round"/>` +
          (highlighted && start && end
            ? `<circle cx="${f(start[0])}" cy="${f(start[1])}" r="4.5" fill="${escapeXml(color)}" stroke="#0e1610" stroke-width="1.5"/>` +
              `<circle cx="${f(end[0])}" cy="${f(end[1])}" r="4.5" fill="${escapeXml(color)}" stroke="#0e1610" stroke-width="1.5"/>`
            : '') +
          `</g>`
        );
      }
    }
    if (!pcbLayerMode) {
      for (const dot of renderedJunctions) {
        wireParts.push(`<circle cx="${f(dot.x)}" cy="${f(dot.y)}" r="3.6" fill="${escapeXml(dot.color)}" stroke="#0f1711" stroke-width="1.6"/>`);
      }
    }
    for (const flag of renderedPowerFlags) {
      const dir = flag.side ? 1 : -1;
      const sx = flag.x + dir * 16;
      const anchor = dir > 0 ? 'start' : 'end';
      if (flag.role === 'ground') {
        const gy = flag.y + 8;
        wireParts.push(
          `<g class="power-flag">` +
          `<path d="M ${f(flag.x)} ${f(flag.y)} L ${f(sx)} ${f(flag.y)} L ${f(sx)} ${f(gy)} M ${f(sx - 7)} ${f(gy)} L ${f(sx + 7)} ${f(gy)} M ${f(sx - 4.5)} ${f(gy + 3.5)} L ${f(sx + 4.5)} ${f(gy + 3.5)} M ${f(sx - 2)} ${f(gy + 7)} L ${f(sx + 2)} ${f(gy + 7)}" fill="none" stroke="${escapeXml(flag.color)}" stroke-width="2" stroke-linecap="round"/>` +
          `<text x="${f(sx + dir * 9)}" y="${f(flag.y + 3)}" text-anchor="${anchor}" fill="${escapeXml(flag.color)}" font-family="ui-monospace, Consolas, monospace" font-size="9.5" font-weight="700">${escapeXml(flag.label)}</text>` +
          `</g>`
        );
      } else {
        const py = flag.y - 7;
        wireParts.push(
          `<g class="power-flag">` +
          `<path d="M ${f(flag.x)} ${f(flag.y)} L ${f(sx)} ${f(flag.y)} L ${f(sx)} ${f(py)} M ${f(sx - 6)} ${f(py)} L ${f(sx + 6)} ${f(py)}" fill="none" stroke="${escapeXml(flag.color)}" stroke-width="2" stroke-linecap="round"/>` +
          `<text x="${f(sx + dir * 8)}" y="${f(py + 3)}" text-anchor="${anchor}" fill="${escapeXml(flag.color)}" font-family="ui-monospace, Consolas, monospace" font-size="9.5" font-weight="700">${escapeXml(flag.label)}</text>` +
          `</g>`
        );
      }
    }
    if (showNetLabels) {
      for (const lbl of renderedNetLabels) {
        const w = Math.max(22, lbl.text.length * 6.2 + 10);
        wireParts.push(
          `<g class="net-label">` +
          `<rect x="${f(lbl.x - w / 2)}" y="${f(lbl.y - 7)}" width="${f(w)}" height="14" rx="3" fill="#0f1812" fill-opacity="0.92" stroke="${escapeXml(lbl.color)}" stroke-width="1"/>` +
          `<text x="${f(lbl.x)}" y="${f(lbl.y + 3)}" text-anchor="middle" fill="#edf7e6" font-family="ui-monospace, Consolas, monospace" font-size="9" font-weight="700">${escapeXml(lbl.text)}</text>` +
          `</g>`
        );
      }
    }

    const legendY = vy + 24;
    const legendX = vx + vw - 22;
    const legendMarkup = pcbLayerMode
      ? `<circle cx="${legendX - 220}" cy="${legendY - 4}" r="4" fill="#ff6358"/><text x="${legendX - 212}" y="${legendY}">F.Cu (Horiz)</text>` +
        `<circle cx="${legendX - 122}" cy="${legendY - 4}" r="4" fill="#58a6ff"/><text x="${legendX - 114}" y="${legendY}">B.Cu (Vert)</text>` +
        `<circle cx="${legendX - 36}" cy="${legendY - 4}" r="4" fill="#f2c762" stroke="#0e1610" stroke-width="1.2"/><text x="${legendX - 28}" y="${legendY}">Via</text>`
      : `<circle cx="${legendX - 188}" cy="${legendY - 4}" r="4" fill="${wireColors.signal}"/><text x="${legendX - 180}" y="${legendY}">Signal</text>` +
        `<circle cx="${legendX - 118}" cy="${legendY - 4}" r="4" fill="${wireColors.power}"/><text x="${legendX - 110}" y="${legendY}">Power</text>` +
        `<circle cx="${legendX - 54}" cy="${legendY - 4}" r="4" fill="${wireColors.ground}"/><text x="${legendX - 46}" y="${legendY}">Ground</text>`;
    return [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="${vx} ${vy} ${vw} ${vh}">`,
      `<title>${escapeXml(title)}</title>`,
      `<defs>`,
      `<pattern id="pinout-grid" width="24" height="24" patternUnits="userSpaceOnUse">`,
      `<circle cx="1" cy="1" r="1" fill="#a7d89f" fill-opacity="0.16"/>`,
      `</pattern>`,
      `</defs>`,
      `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#192b20"/>`,
      `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="url(#pinout-grid)"/>`,
      `<text x="${vx + 22}" y="${legendY}" fill="#edf4e8" font-family="system-ui, -apple-system, sans-serif" font-size="15" font-weight="700">${escapeXml(title)}</text>`,
      `<g font-family="ui-monospace, Consolas, monospace" font-size="11" fill="#b0c3ad">`,
      legendMarkup,
      `</g>`,
      `<g id="blocks">${cardParts.join('')}</g>`,
      `<g id="wires">${wireParts.join('')}</g>`,
      `</svg>`
    ].join('\n');
  }

  function downloadTextFile(filename, content, mime) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportSlug() {
    return defaultDiagramName().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'pinout-diagram';
  }

  function exportDiagramSvg() {
    const svg = buildDiagramSvg();
    if (!svg) {
      message = 'Nothing on the canvas to export yet.';
      updateStatus();
      return;
    }
    const filename = exportSlug() + (pcbLayerMode ? '-pcb.svg' : '.svg');
    downloadTextFile(filename, svg, 'image/svg+xml;charset=utf-8');
    message = 'Exported SVG · ' + filename;
    updateStatus();
  }

  function exportBomCsv() {
    if (!project?.nodes?.length) return;
    const bom = buildBom(project, registry);
    const filename = exportSlug() + '-bom.csv';
    downloadTextFile(filename, formatBomCsv(bom), 'text/csv;charset=utf-8');
    message = `Exported BOM (${bom.length} line items) · ${filename}`;
    updateStatus();
  }

  function exportKiCadNetlist() {
    if (!project?.wires?.length) {
      message = 'Wire at least one connection before exporting a netlist.';
      updateStatus();
      return;
    }
    const filename = exportSlug() + '.net';
    downloadTextFile(filename, formatKiCadNetlist(project, registry, model), 'text/plain;charset=utf-8');
    message = 'Exported KiCad netlist · ' + filename;
    updateStatus();
  }

  function applyCleanLayout() {
    if (mission !== workbench || !project?.nodes || project.nodes.length < 2) return;
    const { banks, order } = computeOptimalFloorplan(project, registry, model);
    const byId = new Map(project.nodes.map(n => [n.id, n]));
    project.nodes = order.map(id => byId.get(id)).filter(Boolean);
    assignedBanks.clear();
    for (const [id, bank] of banks.entries()) assignedBanks.set(id, bank);
    positions.clear();
    for (const card of cards.values()) {
      transforms.delete(card);
      card.style.transform = '';
      card.classList.remove('moved');
    }
    // Re-order cards cleanly in their banks to match optimal vertical pin alignment.
    for (const bankEl of bankEls) bankEl.replaceChildren();
    cardRecords.clear();
    cards.clear();
    pads.clear();
    pinControls.clear();
    message = 'Floorplan optimized · minimized wire length & crossings';
    updateView();
    scheduleAutosave();
  }

  let activeShareSvg = '';

  function hideSharedSvgView(clearParam = true) {
    const overlay = $('shareSvgView');
    if (overlay) overlay.hidden = true;
    if (clearParam) {
      try {
        const u = new URL(location.href);
        if (u.searchParams.has('view') || u.searchParams.has('svg')) {
          u.searchParams.delete('view');
          u.searchParams.delete('svg');
          history.replaceState(null, '', u.href);
        }
      } catch {}
    }
  }

  function openSharedSvgView(sharedSnap) {
    const overlay = $('shareSvgView');
    const stage = $('shareSvgStage');
    if (!overlay || !stage) return;
    // Wait two frames so layout and orthogonal wire routing finish before capturing SVG.
    requestAnimationFrame(() => {
      drawWires(true);
      requestAnimationFrame(() => {
        const svgText = buildDiagramSvg();
        if (!svgText) return;
        activeShareSvg = svgText;
        const parsed = new DOMParser().parseFromString(svgText, 'image/svg+xml');
        const svgEl = parsed.documentElement;
        if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg') return;
        stage.replaceChildren(document.importNode(svgEl, true));
        if ($('shareSvgName')) $('shareSvgName').textContent = sharedSnap?.name || defaultDiagramName();
        if ($('shareSvgMeta')) $('shareSvgMeta').textContent = 'ID ' + (sharedSnap?.projectId || ensureProjectId()) + ' · SVG';
        overlay.hidden = false;
      });
    });
  }

  async function shareCurrentDiagram() {
    if (!project?.nodes?.length) return;
    const projectId = ensureProjectId();
    const title = defaultDiagramName();
    const snapshot = serializeDiagram(title);
    try {
      drawWires(true);
      const svg = buildDiagramSvg();
      const { token } = await encodeSharePayload(snapshot);
      if (local) {
        void fetch('/api/pinout/share', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...snapshot, svg })
        }).catch(() => {});
      }
      const shareUrl = new URL(location.href);
      shareUrl.searchParams.set('p', projectId);
      shareUrl.searchParams.set('view', 'svg');
      shareUrl.hash = 's=' + token;
      const href = shareUrl.href;
      try { history.replaceState(null, '', href); } catch {}

      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(href);
          copied = true;
        }
      } catch {}

      const isTouch = window.matchMedia?.('(pointer: coarse)')?.matches;
      if (isTouch && navigator.share) {
        try {
          await navigator.share({ title: title + ' · Circuit Diagram SVG', url: href });
          message = 'Shared SVG diagram · ID ' + projectId;
          updateStatus();
          return;
        } catch (err) {
          if (err?.name === 'AbortError' && copied) {
            message = 'Share SVG link copied · ID ' + projectId;
            updateStatus();
            return;
          }
        }
      }

      if (copied) {
        message = 'Share SVG link copied · ID ' + projectId;
      } else {
        window.prompt('Shareable SVG diagram link (ID ' + projectId + '):', href);
        message = 'Share SVG link ready · ID ' + projectId;
      }
      updateStatus();
    } catch (error) {
      message = 'Could not create share link: ' + error.message;
      updateStatus();
    }
  }

  async function resolveSharedFromUrl() {
    const params = new URLSearchParams(location.search);
    const urlId = params.get('p') || '';
    const hashMatch = /^#s=(.+)$/.exec(location.hash);
    if (hashMatch) {
      try {
        const decoded = await decodeSharePayload(decodeURIComponent(hashMatch[1]), registry, makeNode);
        if (isValidProjectId(urlId)) decoded.projectId = urlId;
        if (validSnapshot(decoded)) return decoded;
      } catch (err) {
        message = 'Shared link could not be loaded: ' + err.message;
      }
    }
    if (isValidProjectId(urlId)) {
      for (const item of savedDiagrams.values()) {
        if ((item.projectId === urlId || item.id === urlId) && validSnapshot(item)) return item;
      }
      if (local) {
        try {
          const res = await getJSON('/api/pinout/share/' + urlId, timeout(5000));
          if (res?.diagram && validSnapshot(res.diagram)) return res.diagram;
        } catch {
          message = 'Shared project ' + urlId + ' was not found.';
        }
      }
    }
    return null;
  }

  function applyDiagramSnapshot(snapshot) {
    currentProjectId = isValidProjectId(snapshot.projectId) ? snapshot.projectId : generateProjectId();
    project = structuredClone(snapshot.project);
    sequence = Math.max(Number(snapshot.sequence) || 0, project.nodes.length);
    for (const [id, bank] of Object.entries(snapshot.assignedBanks || {})) {
      if (Number.isInteger(bank) && bank >= 0 && bank <= 2) assignedBanks.set(id, bank);
    }
    for (const [id, pt] of Object.entries(snapshot.positions || {})) {
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) positions.set(id, { x: pt.x, y: pt.y });
    }
    for (const [id, text] of Object.entries(snapshot.remarks || {})) {
      if (typeof text === 'string' && text.trim()) nodeRemarks.set(id, text.trim());
    }
    for (const wire of project.wires) {
      revealed.add(wire);
      const custom = snapshot.wireColors?.[wireKey(wire)];
      if (typeof custom === 'string' && /^#[0-9a-f]{6}$/i.test(custom)) wireCustomColors.set(wire, custom);
    }
    // Recover cleanly if an older autosave ever placed a non-controller (like a TFT shield) in nodes[0].
    const currentMainDef = registry.get(project.nodes[0]?.type);
    if (project.nodes[0] && !isControllerBoard(currentMainDef)) {
      const displaced = project.nodes[0];
      const displacedId = 'block' + (++sequence);
      displaced.id = displacedId;
      const isArduinoPart = /arduino|shield/i.test(currentMainDef?.name || '');
      const replacementType = isArduinoPart && registry.get('adafruit-4806')
        ? 'adafruit-4806'
        : (controllerBoards()[0]?.id || 'adafruit-4806');
      const replacement = makeNode('controller', replacementType, registry);
      const rest = project.nodes.slice(1).filter(n => n.id !== 'power');
      project.nodes = [replacement, displaced, ...rest];
      project.wires = project.wires.filter(w => w.from !== 'controller' && w.to !== 'controller' && w.from !== 'power' && w.to !== 'power');
      attachStarterPower(project, replacement);
      revealed = new Set(project.wires);
      assignedBanks.set('controller', 1);
      assignedBanks.delete('power');
      positions.delete('controller');
      positions.delete('power');
      message = 'Recovered main board to ' + caption(replacement, true);
      scheduleAutosave();
    }
    if (project.wires.length) queueWireSnakes(project.wires);
  }

  const featuredBoardIds = ['adafruit-4806', 'adafruit-2821', 'adafruit-5400', 'adafruit-5310', 'adafruit-5650', 'adafruit-4884', 'adafruit-191', 'adafruit-4877'];

  function isControllerBoard(def) {
    if (!def || !isRealCatalogPart(def)) return false;
    if (!/^microcontroller/i.test(def.category || '')) return false;
    if (/\b(shield|featherwing|bonnet|hat|cape|backpack|adapter)\b/i.test(def.name || '')) return false;
    const pins = def.pins || [];
    return pins.length >= 8 && pins.some(pin => pin.kind === 'power') &&
      pins.filter(pin => pin.kind === 'bidirectional' || pin.kind === 'output').length >= 4;
  }

  function liveBoardRecommendation() {
    if (mission !== workbench || !project?.nodes?.length) return null;
    const ctrl = project.nodes[0];
    const ctrlDef = registry.get(ctrl.type);
    const peripherals = project.nodes.slice(1).filter(node => node.id !== 'power');
    if (!peripherals.length) return null;

    const isArduinoBoard = ['adafruit-4806', 'adafruit-191', 'adafruit-193', 'adafruit-883', 'adafruit-1498'].includes(ctrl.type);
    const isFeatherBoard = /feather/i.test(ctrlDef?.name || '');

    // Only recommend a swap for a genuine hard incompatibility on an unwired part (never swap for no reason).
    const unwiredArduinoShield = peripherals.find(node => {
      if (wiresFor(node.id).length) return false;
      const def = registry.get(node.type);
      return /\bshield\b/i.test(def?.name || '') && /arduino|uno|tft touch shield/i.test(`${def?.name || ''} ${def?.help || ''}`);
    });
    if (unwiredArduinoShield && !isArduinoBoard && isControllerBoard(registry.get('adafruit-4806'))) {
      return {
        boardId: 'adafruit-4806',
        targetId: unwiredArduinoShield.id,
        reason: 'Arduino shield needs 5 V Arduino Uno R3 headers'
      };
    }

    const unwiredFeatherWing = peripherals.find(node =>
      !wiresFor(node.id).length && /featherwing/i.test(registry.get(node.type)?.name || ''));
    if (unwiredFeatherWing && !isFeatherBoard && isControllerBoard(registry.get('adafruit-5650'))) {
      return {
        boardId: 'adafruit-5650',
        targetId: unwiredFeatherWing.id,
        reason: 'FeatherWing plugs into a Feather main board'
      };
    }

    return null;
  }

  function activeBoardRecommendation() {
    if (boardSuggestion) {
      const def = registry.get(boardSuggestion.boardId);
      const stillPresent = !boardSuggestion.targetId || project?.nodes?.some(n => n.id === boardSuggestion.targetId);
      if (def && isControllerBoard(def) && def.id !== project?.nodes?.[0]?.type && stillPresent) {
        return boardSuggestion;
      }
      boardSuggestion = null;
    }
    return liveBoardRecommendation();
  }

  function controllerBoards() {
    const priority = def => {
      const idx = featuredBoardIds.indexOf(def.id);
      return idx < 0 ? featuredBoardIds.length : idx;
    };
    return catalog.filter(isControllerBoard)
      .sort((a, b) => priority(a) - priority(b) || (a.label || a.name).localeCompare(b.label || b.name));
  }

  function attachStarterPower(proj, controller) {
    const ctrlPins = model.pins(proj, controller);
    const isArduinoBarrel = ['adafruit-4806', 'adafruit-191', 'adafruit-193', 'adafruit-883', 'adafruit-1498'].includes(controller.type);
    const supplyId = isArduinoBarrel ? 'adafruit-63' : 'pololu-1773';
    const supplyDef = registry.get(supplyId);
    if (!supplyDef || supplyDef.enabled === false) return [];
    const powerPin = supplyDef.pins.findIndex(pin => pin.kind === 'power');
    const gndPin = supplyDef.pins.findIndex(pin => pin.kind === 'ground');
    const ctrlVin = ctrlPins.findIndex(pin => pin.kind === 'power-input' && /vin|5v/i.test(`${pin.id} ${pin.name}`));
    const ctrlGnd = ctrlPins.findIndex(pin => pin.id === 'GND-L2') >= 0
      ? ctrlPins.findIndex(pin => pin.id === 'GND-L2')
      : ctrlPins.findIndex(pin => pin.kind === 'ground' || pin.kind === 'ground-input');
    if (powerPin < 0 || gndPin < 0 || ctrlVin < 0 || ctrlGnd < 0) return [];
    const power = makeNode('power', supplyId, registry);
    proj.nodes.splice(1, 0, power);
    const added = [];
    const wPower = model.connection(proj, { id: 'power', pin: powerPin }, { id: controller.id, pin: ctrlVin });
    if (wPower) { proj.wires.push(wPower); added.push(wPower); }
    const wGround = model.connection(proj, { id: 'power', pin: gndPin }, { id: controller.id, pin: ctrlGnd });
    if (wGround) { proj.wires.push(wGround); added.push(wGround); }
    return added;
  }

  function createWorkbenchProject(boardType = 'adafruit-4806') {
    const fallback = controllerBoards()[0]?.id || 'adafruit-4806';
    const chosen = (registry.get(boardType) && isControllerBoard(registry.get(boardType))) ? boardType : fallback;
    const controller = makeNode('controller', chosen, registry);
    const proj = { name: 'Blockcraft', boards: [], nodes: [controller], wires: [] };
    attachStarterPower(proj, controller);
    return proj;
  }

  function swapMainBoard(boardType, { autoWireTarget = null, removeNodeId = null } = {}) {
    if (mission !== workbench || waiting || proposal) return;
    const def = registry.get(boardType);
    if (!def || !isControllerBoard(def)) return;
    const oldCtrlId = project.nodes[0]?.id || 'controller';
    const removedIds = new Set([oldCtrlId, 'power']);
    if (removeNodeId) removedIds.add(removeNodeId);
    const keptNodes = project.nodes.filter(node => !removedIds.has(node.id));
    const keptWires = project.wires.filter(wire => !removedIds.has(wire.from) && !removedIds.has(wire.to));
    const nextController = makeNode('controller', boardType, registry);
    const nextProject = { name: project.name || 'Blockcraft', boards: [], nodes: [nextController, ...keptNodes], wires: [...keptWires] };
    const starterWires = attachStarterPower(nextProject, nextController);

    project = nextProject;
    boardSuggestion = null;
    proposal = null;
    missing = null;
    lookup = null;
    hotbarVersion = '';
    selection = autoWireTarget && keptNodes.some(n => n.id === autoWireTarget) ? autoWireTarget : 'controller';
    selectedPin = undefined;
    assignedBanks.set('controller', 1);
    assignedBanks.delete('power');
    positions.delete('controller');
    positions.delete('power');
    if (removeNodeId) {
      assignedBanks.delete(removeNodeId);
      positions.delete(removeNodeId);
      nodeRemarks.delete(removeNodeId);
    }
    revealed = new Set(project.wires);
    if (starterWires.length) queueWireSnakes(starterWires, 'power');
    message = 'Swapped main board to ' + caption(nextController, true);
    updateView();
    scheduleAutosave();
    if (autoWireTarget && project.nodes.some(node => node.id === autoWireTarget)) {
      void requestPinout(autoWireTarget);
    }
  }

  function chooseMission(id, { reset = false, snapshot = null } = {}) {
    clearTimeout(searchLogTimer);
    clearTimeout(autosaveTimer);
    cancelLongPress();
    closeBlockMenu();
    cancelPanInertia();
    cancelZoomAnimation();
    stopAnimLoop();
    renderedPaths = [];
    if (dragFrame) {
      cancelAnimationFrame(dragFrame);
      dragFrame = 0;
    }
    if (panFrame) {
      cancelAnimationFrame(panFrame);
      panFrame = 0;
    }
    positions.clear();
    drag = null;
    clickAfterDrag = null;
    pan = null;
    pinch = null;
    activeTouches.clear();
    zoom = 1;
    viewport.classList.remove('panning');
    const savedId = typeof id === 'string' && id.startsWith('saved:') ? id.slice('saved:'.length) : null;
    const savedRecord = savedId ? savedDiagrams.get(savedId) : null;
    const targetMission = savedRecord ? workbench : id;
    mission = targetMission;
    bankEls = [];
    cardRecords.clear();
    assignedBanks.clear();
    nodeRemarks.clear();
    wireCustomColors.clear();
    wireColorCursor = 0;
    cancelWireDrag();
    wireTap = null;
    viewport.classList.remove('wire-hover');
    cards.clear();
    pads.clear();
    pinControls.clear();
    surface.style.removeProperty('--scene-min-height');
    surface.classList.toggle('centered-board', targetMission === workbench);
    selection = undefined;
    sequence = 0;
    hotbarVersion = '';
    selectedPin = undefined;
    proposal = null;
    waiting = null;
    lookup = null;
    missing = null;
    boardSuggestion = null;
    message = '';
    revealed = new Set();
    $('buildUses').open = false;
    $('pinDetails').open = false;
    $('partSearch').value = '';
    $('partSearch').placeholder = targetMission === workbench
      ? 'Search parts, URL, or API key…'
      : 'Paste LLM API key, or open My Workbench…';
    syncOmniBar();
    gutterMinimums.fill(0);
    for (const style of gutterStyles) surface.style.removeProperty(style);
    hotbar.scrollLeft = 0;
    const restoreCandidate = snapshot || (targetMission === workbench && !reset ? readLocalAutosave() : null);
    if (savedRecord && validSnapshot(savedRecord)) {
      applyDiagramSnapshot(savedRecord);
      message = 'Loaded · ' + savedRecord.name;
    } else if (targetMission === workbench && !reset && restoreCandidate && validSnapshot(restoreCandidate)) {
      applyDiagramSnapshot(restoreCandidate);
    } else {
      if (reset && targetMission === workbench) {
        clearAutosave();
        currentProjectId = generateProjectId();
        try {
          const cleanUrl = new URL(location.href);
          if (cleanUrl.searchParams.has('p') || cleanUrl.hash.startsWith('#s=')) {
            cleanUrl.searchParams.delete('p');
            cleanUrl.hash = '';
            history.replaceState(null, '', cleanUrl.href);
          }
        } catch {}
      } else if (!isValidProjectId(currentProjectId)) {
        currentProjectId = generateProjectId();
      }
      project = targetMission === workbench
        ? createWorkbenchProject()
        : structuredClone(missions.get(targetMission).project);
      if (targetMission === workbench && project.wires.length) {
        for (const wire of project.wires) revealed.add(wire);
        queueWireSnakes(project.wires, 'power');
      }
    }
    activeMissionKey = savedRecord ? 'saved:' + savedRecord.id : targetMission;
    syncMissionTrigger();
    updateView();
    syncSceneScale();
    centerView(false);
    $('reset').disabled = false;
    $('saveDiagram').disabled = false;
    if ($('shareDiagram')) $('shareDiagram').disabled = false;
    $('exportSvg').disabled = false;
    if (savedRecord) scheduleAutosave();
  }

  function missionEntries() {
    const groups = [
      {
        label: 'Workbench',
        items: [{
          value: workbench,
          name: 'Codex workbench',
          meta: 'Build & wire freely'
        }]
      }
    ];
    if (savedDiagrams.size) {
      groups.push({
        label: 'Saved diagrams',
        items: [...savedDiagrams.values()].map(item => ({
          value: 'saved:' + item.id,
          name: item.name,
          meta: `${item.project?.nodes?.length || 0} parts · ${item.project?.wires?.length || 0} wires`
        }))
      });
    }
    if (missions.size) {
      groups.push({
        label: 'Examples',
        items: [...missions.values()].map(item => ({
          value: item.id,
          name: item.name,
          meta: `${item.project?.nodes?.length || 0} parts · ${item.project?.wires?.length || 0} wires`
        }))
      });
    }
    return groups;
  }

  function syncMissionTrigger() {
    const allItems = missionEntries().flatMap(group => group.items);
    const active = allItems.find(item => item.value === activeMissionKey)
      || allItems.find(item => item.value === mission)
      || allItems[0];
    if (active) {
      activeMissionKey = active.value;
      $('missionLabel').textContent = active.name;
    }
    const list = $('missionList');
    if (list) {
      list.querySelectorAll('.project-option').forEach(opt => {
        const isSelected = opt.dataset.value === activeMissionKey;
        opt.classList.toggle('active', isSelected);
        opt.setAttribute('aria-selected', String(isSelected));
        const check = opt.querySelector('.project-option-check');
        if (check) check.textContent = isSelected ? '✓' : '';
      });
    }
  }

  function closeMissionMenu() {
    const menu = $('missionMenu');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    $('mission').setAttribute('aria-expanded', 'false');
  }

  function openMissionMenu() {
    if ($('mission').disabled) return;
    $('buildUses').open = false;
    $('pinDetails').open = false;
    closeBlockMenu();
    const search = $('missionSearch');
    if (search) search.value = '';
    rebuildMissionSelect();
    $('missionMenu').hidden = false;
    $('mission').setAttribute('aria-expanded', 'true');
    const activeEl = $('missionList')?.querySelector('.project-option.active');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }

  function toggleMissionMenu() {
    if ($('missionMenu').hidden) openMissionMenu();
    else closeMissionMenu();
  }

  function rebuildMissionSelect() {
    const groups = missionEntries();
    const totalCount = groups.reduce((sum, g) => sum + g.items.length, 0);
    const searchWrap = $('missionSearchWrap');
    if (searchWrap) searchWrap.hidden = totalCount <= 4;
    const query = ($('missionSearch')?.value || '').trim().toLowerCase();
    const list = $('missionList');
    const nodes = [];
    for (const group of groups) {
      const matched = query
        ? group.items.filter(item => item.name.toLowerCase().includes(query) || item.meta.toLowerCase().includes(query))
        : group.items;
      if (!matched.length) continue;
      nodes.push(element('div', group.label, 'project-group-label'));
      for (const item of matched) {
        const isSelected = item.value === activeMissionKey;
        const opt = element('button', '', 'project-option' + (isSelected ? ' active' : ''));
        opt.type = 'button';
        opt.setAttribute('role', 'option');
        opt.setAttribute('aria-selected', String(isSelected));
        opt.dataset.value = item.value;
        const main = element('span', '', 'project-option-main');
        main.append(element('span', item.name, 'project-option-name'));
        if (item.meta) main.append(element('span', item.meta, 'project-option-meta'));
        const check = element('span', isSelected ? '✓' : '', 'project-option-check');
        check.setAttribute('aria-hidden', 'true');
        opt.append(main, check);
        opt.addEventListener('click', () => {
          closeMissionMenu();
          if (item.value !== activeMissionKey) chooseMission(item.value);
        });
        nodes.push(opt);
      }
    }
    if (!nodes.length) {
      nodes.push(element('div', 'No matching projects.', 'project-empty'));
    }
    list.replaceChildren(...nodes);
    $('mission').disabled = false;
    syncMissionTrigger();
  }

  function loadDemos(templates = []) {
    const available = [...demos, ...templates].filter(item => {
      try {
        return typeof item.id === 'string' && item.id !== workbench && item.project?.wires?.length &&
          model.valid(item.project);
      } catch { return false; }
    });
    missions = new Map(available.map(item => [item.id, item]));
    rebuildMissionSelect();
  }

  function updateCatalog(definitions, liveIds) {
    registry.replace(definitions);
    catalog = registry.entries
      .filter(def => isRealCatalogPart(def) && (!liveIds || liveIds.has(def.id)))
      .sort((a, b) => (a.label || a.name).localeCompare(b.label || b.name));
    hotbarVersion = '';
  }

  async function fetchCatalog() {
    const headers = catalogEtag ? { 'If-None-Match': catalogEtag } : {};
    const response = await fetch('/api/components', { ...timeout(6500), headers, cache: 'no-store' });
    if (response.status === 304) return null;
    if (!response.ok) throw Error('The local component catalog is unavailable.');
    const { definitions } = await response.json();
    if (!Array.isArray(definitions)) throw Error('The local catalog returned invalid data.');
    return { definitions, etag: response.headers.get('ETag') || '' };
  }

  function applyLiveCatalog({ definitions, etag }) {
    const placed = new Set([
      ...(project?.nodes || []), ...(proposal?.result.additions || [])
    ].map(node => node.type));
    const merged = new Map(starterDefinitions);
    // Keep pin indices stable for parts on the current canvas.
    for (const def of registry.all()) if (placed.has(def.id)) merged.set(def.id, def);
    for (const def of definitions) {
      if (!placed.has(def.id) || !merged.has(def.id)) merged.set(def.id, { ...starterDefinitions.get(def.id), ...def });
    }
    updateCatalog([...merged.values()], new Set(definitions.map(def => def.id)));
    catalogEtag = etag;
    if (project) {
      renderHotbar();
      updateStatus();
    }
  }

  async function showResolvedPart() {
    const needed = missingComponent();
    if (!missingHistoryAvailable || !needed || lookup) return;
    const { parts } = await getJSON('/api/catalog/missing', timeout(5000));
    if (lookup || missingComponent()?.name !== needed.name) return;
    const match = parts.find(part => part.name.toLowerCase() === needed.name.toLowerCase() && part.scraperStatus === 'found');
    const definition = match && catalog.find(part => part.id === match.partId);
    if (!definition) return;
    lookup = { name: needed.name, target: needed.target, status: 'found', part: definition };
    renderHotbar();
    updateStatus();
  }

  async function refreshLiveCatalog() {
    if (catalogRefresh) return catalogRefresh;
    catalogRefresh = (async () => {
      const fresh = await fetchCatalog();
      if (fresh) applyLiveCatalog(fresh);
      await showResolvedPart();
    })();
    try { await catalogRefresh; }
    finally { catalogRefresh = null; }
  }

  function scheduleMissingSearch() {
    clearTimeout(searchLogTimer);
    const parsed = parseOmniInput($('partSearch').value);
    if (parsed.mode !== 'search') return;
    const name = parsed.query.normalize('NFKC').replace(/\s+/g, ' ').trim();
    const query = name.toLowerCase();
    if (!missingHistoryAvailable || mission !== workbench || name.length < 2 || recordedSearches.has(query)) return;
    searchLogTimer = setTimeout(async () => {
      if (matchingParts(query).length) return;
      recordedSearches.add(query);
      try {
        await getJSON('/api/catalog/missing', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name })
        });
      } catch { recordedSearches.delete(query); }
    }, 1000);
  }

  async function checkBridge() {
    $('connect').disabled = true;
    $('providerStatus').textContent = 'Checking the local Canvas AI bridge…';
    try {
      if (!local) throw Error('Static mode · Paste any LLM API key in the bottom bar to enable AI wiring.');
      const status = await getJSON('/api/codex/status', timeout(6500));
      localLlmProxyAvailable = Boolean(status.pinoutLlm);
      bridgeReady = Boolean(status.available && status.pinout);
      bridgeVersion = status.version || '';
      useImagesAvailable = Boolean(status.pinoutImages);
      useImageUnavailableReason = status.pinoutImageError || '';
      scraperAvailable = Boolean(status.partScraper);
      missingHistoryAvailable = Boolean(status.missingParts);
    } catch (error) {
      bridgeReady = false;
      bridgeVersion = '';
      localLlmProxyAvailable = false;
      useImagesAvailable = false;
      useImageUnavailableReason = '';
      scraperAvailable = false;
      missingHistoryAvailable = false;
      if (!llmConfig) $('providerStatus').textContent = error.message;
    } finally {
      syncAiUi();
      $('connect').disabled = false;
      if (project) {
        updateStatus();
        renderUseImage();
      }
    }
  }

  async function boot() {
    llmConfig = loadStoredLlmConfig();
    syncAiUi();
    const saved = await getJSON(pinoutDataUrl);
    demos = saved.templates;
    starterDefinitions = new Map(saved.definitions.map(def => [def.id, def]));
    if (local) {
      const [components, templates, , diagramsRes, autosaveRes] = await Promise.allSettled([
        fetchCatalog(),
        getJSON('/api/templates', timeout(5000)),
        checkBridge(),
        getJSON('/api/pinout/diagrams', timeout(5000)),
        getJSON('/api/pinout/autosave', timeout(5000))
      ]);
      if (components.value) applyLiveCatalog(components.value);
      else updateCatalog(saved.definitions);
      for (const item of readLocalSavedList()) if (item?.id) savedDiagrams.set(item.id, item);
      for (const item of diagramsRes.value?.diagrams || []) if (item?.id) savedDiagrams.set(item.id, item);
      const diskAuto = autosaveRes.value?.diagram || null;
      const browserAuto = readLocalAutosave();
      initialAutosave = (diskAuto && browserAuto)
        ? (String(diskAuto.savedAt || '') >= String(browserAuto.savedAt || '') ? diskAuto : browserAuto)
        : (diskAuto || browserAuto);
      loadDemos(templates.value?.templates);
      const checkCatalog = () => {
        if (!document.hidden) void refreshLiveCatalog().catch(() => {});
      };
      window.setInterval(checkCatalog, 5000);
      document.addEventListener('visibilitychange', checkCatalog);
    } else {
      updateCatalog(saved.definitions);
      for (const item of readLocalSavedList()) if (item?.id) savedDiagrams.set(item.id, item);
      initialAutosave = readLocalAutosave();
      loadDemos();
      void checkBridge();
    }
    const sharedSnap = await resolveSharedFromUrl();
    const startId = workbench;
    const params = new URLSearchParams(location.search);
    const wantsSvgView = params.get('view') === 'svg' || params.get('svg') === '1';
    if (sharedSnap) {
      chooseMission(startId, { snapshot: sharedSnap });
      message = `Opened shared project · ${sharedSnap.name || 'Circuit'} (${sharedSnap.projectId || ensureProjectId()})`;
      updateStatus();
      if (wantsSvgView) openSharedSvgView(sharedSnap);
    } else {
      chooseMission(startId, { snapshot: startId === workbench ? initialAutosave : null });
    }
  }

  $('mission').addEventListener('click', event => {
    event.stopPropagation();
    toggleMissionMenu();
  });
  $('missionSearch')?.addEventListener('input', () => rebuildMissionSelect());
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('#missionPicker')) closeMissionMenu();
  });
  $('buildUses').addEventListener('toggle', () => {
    if ($('buildUses').open) {
      $('pinDetails').open = false;
      if ($('edaPanel')) $('edaPanel').open = false;
      closeMissionMenu();
    }
    renderUseImage();
  });
  $('pinDetails').addEventListener('toggle', () => {
    if ($('pinDetails').open) {
      $('buildUses').open = false;
      if ($('edaPanel')) $('edaPanel').open = false;
      closeMissionMenu();
    }
  });
  $('edaPanel')?.addEventListener('toggle', () => {
    if ($('edaPanel').open) {
      $('buildUses').open = false;
      $('pinDetails').open = false;
      closeMissionMenu();
      renderErcPanel();
    }
  });
  function syncEdaViewButtons() {
    $('viewSchematic')?.classList.toggle('active', !pcbLayerMode);
    $('viewSchematic')?.setAttribute('aria-pressed', String(!pcbLayerMode));
    $('viewPcb')?.classList.toggle('active', pcbLayerMode);
    $('viewPcb')?.setAttribute('aria-pressed', String(pcbLayerMode));
  }
  $('viewSchematic')?.addEventListener('click', () => {
    pcbLayerMode = false;
    syncEdaViewButtons();
    scheduleDraw();
  });
  $('viewPcb')?.addEventListener('click', () => {
    pcbLayerMode = true;
    syncEdaViewButtons();
    scheduleDraw();
  });
  $('toggleNetLabels')?.addEventListener('change', event => {
    showNetLabels = Boolean(event.target.checked);
    paintWires(performance.now());
  });
  $('togglePowerFlags')?.addEventListener('change', event => {
    powerRailFlagsMode = Boolean(event.target.checked);
    scheduleDraw();
  });
  $('cleanLayout')?.addEventListener('click', () => {
    if ($('edaPanel')) $('edaPanel').open = false;
    applyCleanLayout();
  });
  $('exportBom')?.addEventListener('click', () => {
    if ($('edaPanel')) $('edaPanel').open = false;
    exportBomCsv();
  });
  $('exportNetlist')?.addEventListener('click', () => {
    if ($('edaPanel')) $('edaPanel').open = false;
    exportKiCadNetlist();
  });
  $('useImage').addEventListener('error', event => {
    const url = event.currentTarget.getAttribute('src');
    if (useImages.get(project)?.url !== url) return;
    useImages.set(project, { error: 'The image could not be opened.' });
    renderUseImage();
  });
  $('generateUseImage').addEventListener('click', () => void requestUseImage());
  $('saveDiagram').addEventListener('click', () => void saveNamedDiagram());
  $('shareDiagram')?.addEventListener('click', () => void shareCurrentDiagram());
  $('shareSvgEdit')?.addEventListener('click', () => hideSharedSvgView(true));
  $('shareSvgDownload')?.addEventListener('click', () => {
    const svg = activeShareSvg || buildDiagramSvg();
    if (!svg) return;
    downloadTextFile(exportSlug() + '.svg', svg, 'image/svg+xml;charset=utf-8');
  });
  $('shareSvgCopy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard?.writeText(location.href);
      if ($('shareSvgCopy')) {
        $('shareSvgCopy').textContent = 'Copied ✓';
        setTimeout(() => { if ($('shareSvgCopy')) $('shareSvgCopy').textContent = 'Copy link'; }, 1500);
      }
    } catch {
      window.prompt('Shareable SVG diagram link:', location.href);
    }
  });
  $('exportSvg').addEventListener('click', exportDiagramSvg);
  window.addEventListener('hashchange', async () => {
    if (!location.hash.startsWith('#s=')) return;
    const sharedSnap = await resolveSharedFromUrl();
    if (sharedSnap) {
      chooseMission(workbench, { snapshot: sharedSnap });
      message = `Opened shared project · ${sharedSnap.name || 'Circuit'} (${sharedSnap.projectId || ensureProjectId()})`;
      updateStatus();
      const params = new URLSearchParams(location.search);
      if (params.get('view') === 'svg' || params.get('svg') === '1') openSharedSvgView(sharedSnap);
    }
  });
  $('reset').addEventListener('click', () => chooseMission(mission, { reset: true }));
  $('zoomIn').addEventListener('click', () => animateZoomTo(zoom * 1.2));
  $('zoomOut').addEventListener('click', () => animateZoomTo(zoom / 1.2));
  $('zoomReset').addEventListener('click', () => animateZoomTo(1, true));
  $('partSearch').addEventListener('input', () => {
    const parsed = parseOmniInput($('partSearch').value);
    if (parsed.mode === 'search' && lookup && !lookup.target && lookup.name.toLowerCase() !== parsed.query.toLowerCase()) lookup = null;
    syncOmniBar();
    renderHotbar();
    updateStatus();
    scheduleMissingSearch();
  });
  $('omniForm').addEventListener('submit', handleOmniSubmit);
  $('aiSettings').addEventListener('click', () => {
    syncAiUi();
    $('settings').showModal();
  });
  $('closeSettings').addEventListener('click', () => $('settings').close());
  $('llmProvider').addEventListener('change', () => {
    const prov = $('llmProvider').value;
    $('llmBaseUrlField').hidden = prov !== 'custom';
    const meta = LLM_PROVIDER_META[prov];
    $('llmModel').placeholder = meta?.defaultModel || 'Default for provider';
  });
  $('llmSettingsForm').addEventListener('submit', event => {
    event.preventDefault();
    const provVal = $('llmProvider').value;
    const rawKey = $('llmApiKey').value.trim();
    const parsed = parseOmniInput(rawKey);
    const apiKey = parsed.mode === 'key' ? parsed.apiKey : rawKey;
    const provider = provVal === 'auto' ? (parsed.mode === 'key' ? parsed.provider : (detectProviderFromKey(apiKey) || 'openai')) : provVal;
    const model = $('llmModel').value.trim() || (parsed.mode === 'key' ? parsed.model : '');
    const baseUrl = $('llmBaseUrl').value.trim() || (parsed.mode === 'key' ? parsed.baseUrl : '');
    try {
      saveLlmConfig({ provider, apiKey, model, baseUrl });
      const meta = LLM_PROVIDER_META[llmConfig.provider];
      message = `AI ready · ${meta?.label || llmConfig.provider} (${llmConfig.model || meta?.defaultModel || 'default'})`;
      updateStatus();
      $('settings').close();
    } catch (error) {
      $('providerStatus').textContent = error.message;
    }
  });
  $('clearLlmKey').addEventListener('click', () => {
    clearLlmConfig();
    message = bridgeReady ? 'Switched back to local Codex bridge' : 'Cleared saved API key';
    updateStatus();
  });
  $('connect').addEventListener('click', checkBridge);
  const resizeCanvas = new ResizeObserver(() => {
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    if (width && width !== viewWidth) {
      viewWidth = width;
      surface.style.setProperty('--viewport-width', width + 'px');
    }
    if (height && height !== viewHeight) {
      viewHeight = height;
      surface.style.setProperty('--viewport-height', height + 'px');
    }
    syncSceneScale();
    scheduleDraw();
  });
  resizeCanvas.observe(surface);
  resizeCanvas.observe(viewport);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      cancelWireDrag();
      closeMissionMenu();
      closeBlockMenu();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopAnimLoop();
    else ensureAnimLoop();
  });
  void boot().catch(error => { $('progress').textContent = 'Could not load the Canvas circuits. ' + error.message; });
})();
