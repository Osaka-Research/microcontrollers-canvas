/* Blockcraft's 2D workbench. All wire endpoints come from the Canvas model. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const registry = window.ComponentRegistry;
  const model = RobotModel;
  const { makeNode, applyPlan } = window.BlockcraftPinout;
  const { pitch, clearance, planCrossings, crossingHeight, allocateTracks, createFreeRouter } = window.BlockcraftRouting;
  const gutterStyles = ['--wire-left', '--wire-middle', '--wire-right'];
  const hotbar = $('hotbar');
  const blocks = $('blocks');
  const surface = $('scene');
  const viewport = $('viewport');
  const canvas = $('wires');
  const pen = canvas.getContext('2d');
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  const workbench = 'codex';
  const starterTypes = ['led', 'servo', 'motor', 'ultrasonic', 'pushbutton', 'motorDriver', 'battery', 'resistor'];
  const wireColors = { signal: '#ffca6c', power: '#ff8a7d', ground: '#82cffa' };
  let catalog = [];
  let demos = [];
  let missions = new Map();
  let project;
  let mission;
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
  const positions = new Map();
  const useImages = new WeakMap();
  let useImageRequest = null;
  const transforms = new WeakMap();
  let drag = null;
  let clickAfterDrag = null;
  let pan = null;
  let viewWidth = 0;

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

  function caption(node, short = false) {
    const def = registry.get(node.type);
    const variant = def?.variants?.find(item => item.id === node.pack);
    return variant?.name || (short ? def?.label : def?.name) || def?.name || node.type;
  }

  function titleFor(node) {
    const label = caption(node, true);
    const peers = project.nodes.filter(item => item.type === node.type && item.pack === node.pack);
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

  function reveal(id, pin) {
    for (const wire of wiresFor(id, pin)) revealed.add(wire);
  }

  function choose(id, pin, ask = true) {
    if (missing && missing.target !== id && !lookup) missing = null;
    selection = id;
    selectedPin = pin;
    message = '';
    reveal(id, pin);
    updateView();
    if (pin !== undefined) $('pinDetails').open = true;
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
    if (adjustable) $('pinDetails').open = true;
    blocks.querySelector('[data-node="' + id + '"]')?.scrollIntoView({ block: 'nearest' });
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
      const query = $('partSearch').value.trim().toLowerCase();
      const found = lookup?.part;
      const version = JSON.stringify([query, next?.id, next?.type, found?.id]);
      if (hotbarVersion === version) return;
      hotbarVersion = version;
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
    hotbar.scrollLeft = proposal || lookup?.part ? 0 : scroll;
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
    const sideVotes = new Map();
    const neighbors = new Map();
    for (const wire of circuit.wires) {
      const fromController = wire.from === controller.id;
      if (fromController || wire.to === controller.id) {
        const id = fromController ? wire.to : wire.from;
        if (!surrounding.has(id)) continue;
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
    const counts = [0, 0, 0];
    function assign(id, bank) {
      placement.set(id, bank);
      counts[bank]++;
    }
    for (const [id, votes] of sideVotes) if (votes) assign(id, votes > 0 ? 2 : 0);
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

  function renderScene() {
    const centered = mission === workbench;
    const banks = Array.from({ length: centered ? 3 : 2 }, () => element('div', '', 'bank'));
    const nodes = [...project.nodes, ...(proposal?.result.additions.slice(0, proposal.approved) || [])];
    const placement = centered ? workbenchBanks(nodes) : null;
    pads.clear();
    cards.clear();
    const wired = new Set([...revealed].flatMap(wire => [wire.from + ':' + wire.pin, wire.to + ':' + (wire.toPin ?? 0)]));
    nodes.forEach((node, index) => {
      const bank = placement?.get(node.id) ?? index % 2;
      const staged = index >= project.nodes.length;
      const card = element('article', '', 'block');
      card.dataset.node = node.id;
      card.dataset.shape = shape(node);
      cards.set(node.id, card);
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
      const entries = pins.map((pin, index) => ({ pin, index }));
      entries.sort((a, b) => (a.pin.position ?? a.index) - (b.pin.position ?? b.index));
      const nodePads = [];
      for (const entry of entries) {
        const { pin, index } = entry;
        const side = pinSide(pin, index, pins.length, Number(bank === 0));
        const label = pin.gpio == null ? pin.name : pin.name + ' · GPIO' + pin.gpio;
        const control = button(pin.name, 'pin ' + colorOf(pin), () => choose(node.id, index));
        control.disabled = staged;
        control.title = label + (pin.note ? ' · ' + pin.note : '');
        control.setAttribute('aria-label', caption(node) + ', ' + label + (pin.id !== pin.name ? ' (' + pin.id + ')' : ''));
        control.lastChild.className = 'pin-name';
        const pad = element('i');
        control.prepend(pad);
        control.classList.toggle('wired', !staged && wired.has(node.id + ':' + index));
        control.classList.toggle('reserved', pin.kind === 'reserved');
        control.classList.toggle('active', node.id === selection && index === selectedPin);
        rails[side].append(control);
        nodePads[index] = { pad, card, bank, side, lane: bank + side };
      }
      pads.set(node.id, nodePads);
      rows.append(rails[0], picture, rails[1]);
      card.append(rows);
      banks[bank].append(card);
    });
    blocks.replaceChildren(...banks);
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
    const crossings = centered ? new Map() : planCrossings(routes);
    surface.style.setProperty('--wire-top', (crossings.get(null) || 0) * pitch + 'px');
    for (const [card, count] of crossings) {
      if (card) card.style.marginBlockStart = (2 * count + 1) * pitch + 'px';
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
    if (mission === workbench && def?.adjustableOutput && selectedPin === undefined) {
      const voltage = element('select');
      voltage.setAttribute('aria-label', 'Output voltage');
      for (const variant of def.variants) {
        const option = element('option', variant.voltage);
        option.value = variant.id;
        voltage.append(option);
      }
      voltage.value = node.pack;
      const locked = Boolean(waiting || proposal || wiresFor(node.id).length);
      voltage.disabled = locked;
      const draw = button('Draw pinout', '', () => void requestPinout(node.id));
      draw.disabled = locked;
      voltage.addEventListener('change', () => {
        if (waiting || proposal || wiresFor(node.id).length) return;
        node.pack = voltage.value;
        updateView();
      });
      details.append(voltage, draw);
    }
    const pin = model.pins(project, node)[selectedPin];
    if (proposal?.target === node.id) details.append(element('p', proposal.summary));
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
      list.append(element('li', labels.join(' ↔ '), model.wireRole(project, wire)));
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
    if (mission === workbench) text = revealed.size ? tally + ' drawn' : 'Click a bottom block to ask Codex for its pinout.';
    if (waiting) text = 'Codex is finding pins for ' + caption(project.nodes.find(node => node.id === waiting.id), true) + '…';
    if (proposal) {
      const next = proposal.result.additions[proposal.approved];
      text = caption(next, true) + (proposal.summary ? ' · ' + proposal.summary : ' · Add from the first slot.');
    }
    const part = missingComponent();
    progress.textContent = part?.reason ? 'Part needed' : message || text;
    progress.classList.toggle('complete', complete);
    $('supplierSearch').hidden = !part;
    const scraping = Boolean(lookup && ['queued', 'scraping'].includes(lookup.status));
    $('submitProduct').hidden = !scraperAvailable;
    $('submitScraper').disabled = scraping;
    if (part) {
      $('missingPart').textContent = part.name;
      $('missingReason').textContent = part.reason || '';
      $('missingReason').hidden = !part.reason;
      for (const [id, filter] of [['searchWeb', ''], ['searchAdafruit', ' site:adafruit.com/product'], ['searchPololu', ' site:pololu.com/product']]) {
        const url = new URL('https://www.google.com/search');
        url.searchParams.set('q', part.name + filter);
        $(id).href = url.href;
      }
    }
    const hint = proposal ? 'Required block highlighted in the first slot'
      : lookup?.part ? 'Tap the first block to use the catalog match'
      : scraping ? 'Supplier scraper is processing your link…'
      : lookup?.message ? lookup.message
      : mission === workbench ? catalog.length + ' catalog blocks · scroll or search'
      : 'Click a block to discover its wires';
    $('hotbarHint').textContent = hint;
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
    if (!frame) frame = requestAnimationFrame(drawWires);
  }

  function placeCard(card, point) {
    const scene = surface.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const previous = transforms.get(card) || { x: 0, y: 0 };
    const inset = clearance + 5;
    const x = Math.max(inset, Math.min(point.x, scene.width - box.width - inset));
    const y = Math.max(inset, Math.min(point.y, scene.height - box.height - inset));
    const dx = x - (box.left - scene.left) + previous.x;
    const dy = y - (box.top - scene.top) + previous.y;
    if (dx !== previous.x || dy !== previous.y) {
      card.style.transform = `translate(${dx}px, ${dy}px)`;
      transforms.set(card, { x: dx, y: dy });
    }
    card.classList.add('moved');
  }

  function movableCard(event) {
    const handle = event.target.closest('.block-title, .block-main');
    return handle?.closest('.block.movable');
  }

  blocks.addEventListener('pointerdown', event => {
    const card = movableCard(event);
    if (!card || event.button !== 0 || drag) return;
    const box = card.getBoundingClientRect();
    drag = {
      id: event.pointerId, node: card.dataset.node, handle: event.target.closest('button'),
      offsetX: event.clientX - box.left, offsetY: event.clientY - box.top,
      startX: event.clientX, startY: event.clientY, moving: false
    };
  });

  window.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    const card = cards.get(drag.node);
    if (!card) return;
    if (!drag.moving && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
    if (!drag.moving) {
      drag.moving = true;
      if (drag.handle.isConnected) drag.handle.setPointerCapture?.(event.pointerId);
    }
    event.preventDefault();
    card.classList.add('dragging');
    const view = viewport.getBoundingClientRect();
    const shift = (point, low, high) => point > high - 18 ? 12 : point < low + 18 ? -12 : 0;
    viewport.scrollLeft += shift(event.clientX, view.left, view.right);
    viewport.scrollTop += shift(event.clientY, view.top, view.bottom);
    const scene = surface.getBoundingClientRect();
    const position = { x: event.clientX - scene.left - drag.offsetX, y: event.clientY - scene.top - drag.offsetY };
    const box = card.getBoundingClientRect();
    const inset = clearance + 5;
    position.x = Math.max(inset, Math.min(position.x, scene.width - box.width - inset));
    position.y = Math.max(inset, Math.min(position.y, scene.height - box.height - inset));
    positions.set(drag.node, position);
    placeCard(card, position);
    scheduleDraw();
  }, { passive: false });

  function endDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.moving) {
      const card = cards.get(drag.node);
      card?.classList.remove('dragging');
      clickAfterDrag = { node: drag.node, expires: performance.now() + 350 };
    }
    drag = null;
  }

  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  blocks.addEventListener('click', event => {
    if (!clickAfterDrag || clickAfterDrag.node !== movableCard(event)?.dataset.node || performance.now() > clickAfterDrag.expires) return;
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
    placeCard(card, { x: old.left - scene.left + direction[0] * pitch, y: old.top - scene.top + direction[1] * pitch });
    const moved = card.getBoundingClientRect();
    positions.set(card.dataset.node, { x: moved.left - scene.left, y: moved.top - scene.top });
    scheduleDraw();
  });

  viewport.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('.block') || pan) return;
    pan = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      left: viewport.scrollLeft, top: viewport.scrollTop
    };
    viewport.setPointerCapture?.(event.pointerId);
    viewport.classList.add('panning');
    event.preventDefault();
  });

  viewport.addEventListener('pointermove', event => {
    if (pan?.id !== event.pointerId) return;
    viewport.scrollLeft = pan.left - (event.clientX - pan.x);
    viewport.scrollTop = pan.top - (event.clientY - pan.y);
  });

  function endPan(event) {
    if (pan?.id !== event.pointerId) return;
    pan = null;
    viewport.classList.remove('panning');
  }

  viewport.addEventListener('pointerup', endPan);
  viewport.addEventListener('pointercancel', endPan);
  viewport.addEventListener('lostpointercapture', endPan);

  function strokeWire(wire, points) {
    pen.beginPath();
    pen.moveTo(...points[0]);
    for (const point of points.slice(1)) pen.lineTo(...point);
    pen.strokeStyle = '#172018';
    pen.lineWidth = 5.5;
    pen.stroke();
    pen.strokeStyle = wireColors[model.wireRole(project, wire)] || wireColors.signal;
    pen.lineWidth = 2.75;
    pen.stroke();
  }

  function drawMovedWires(rect, endpoint) {
    const obstacles = [...cards.values()].map(card => {
      const box = card.getBoundingClientRect();
      return { left: box.left - rect.left, right: box.right - rect.left, top: box.top - rect.top, bottom: box.bottom - rect.top };
    });
    const routeAroundCards = createFreeRouter(rect.width, rect.height, obstacles);
    for (const { wire, from, to } of routes) {
      const a = endpoint(from), b = endpoint(to);
      const left = { x: a.elbow + (a.side ? 5 : -5), y: a.branchY, side: a.side };
      const right = { x: b.elbow + (b.side ? 5 : -5), y: b.branchY, side: b.side };
      const path = routeAroundCards(left, right);
      const bends = path
        ? [[path[0][0], left.y], ...path, [path.at(-1)[0], right.y]]
        : [[left.x, (left.y + right.y) / 2], [right.x, (left.y + right.y) / 2]];
      strokeWire(wire, [
        [a.x, a.y], [a.elbow, a.y], [left.x, left.y], ...bends,
        [right.x, right.y], [b.elbow, b.y], [b.x, b.y]
      ]);
    }
  }

  function drawWires() {
    frame = 0;
    if (!pen) return;
    const rect = surface.getBoundingClientRect();
    const { width, height } = rect;
    if (!width || !height) return;
    for (const [id, point] of positions) {
      const card = cards.get(id);
      if (card) placeCard(card, point);
    }
    const scale = Math.min(devicePixelRatio || 1, 2, 8192 / height, 8192 / width);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.lineJoin = 'round';
    function endpoint(terminal) {
      const box = terminal.pad.getBoundingClientRect();
      const card = terminal.card.getBoundingClientRect();
      const y = box.top - rect.top + box.height / 2;
      return {
        ...terminal,
        x: box.left - rect.left + box.width / 2,
        y,
        elbow: (terminal.side ? card.right : card.left) - rect.left + (terminal.side ? 4 : -4),
        branchY: y + terminal.branch
      };
    }
    if (mission === workbench || positions.size) {
      drawMovedWires(rect, endpoint);
      return;
    }
    const banks = [...blocks.children].map(bank => bank.getBoundingClientRect());
    if (banks.length !== 2) return;
    const layout = blocks.getBoundingClientRect();
    const edges = [
      [layout.left - rect.left, banks[0].left - rect.left],
      [banks[0].right - rect.left, banks[1].left - rect.left],
      [banks[1].right - rect.left, layout.right - rect.left]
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
      const crossY = crossingHeight(route.crossing, card ? card.getBoundingClientRect().top - rect.top : 0);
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
    for (const { route, from, to, crossY } of paths) {
      const x1 = track(from), x2 = track(to);
      const crossing = crossY === undefined ? [] : [[x1, crossY], [x2, crossY]];
      strokeWire(route.wire, [
        [from.x, from.y], [from.elbow, from.y], [from.elbow + (from.side ? 5 : -5), from.branchY],
        [x1, from.branchY], ...crossing, [x2, to.branchY],
        [to.elbow + (to.side ? 5 : -5), to.branchY], [to.elbow, to.y], [to.x, to.y]
      ]);
    }
  }

  async function getJSON(url, options) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || 'The local Codex bridge is unavailable.');
    return data;
  }

  const timeout = milliseconds => ({ signal: AbortSignal.timeout?.(milliseconds) });

  function missingComponent() {
    if (mission !== workbench) return null;
    const name = $('partSearch').value.trim();
    if (name.length >= 2 && !matchingParts(name.toLowerCase()).length) return { name };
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

  async function submitProduct(event) {
    event.preventDefault();
    const part = missingComponent();
    if (!part || !scraperAvailable || $('submitScraper').disabled) return;
    const current = { name: part.name, target: part.target, status: 'queued' };
    lookup = current;
    updateStatus();
    try {
      const { job } = await getJSON('/api/catalog/scrape', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: $('productUrl').value.trim(), missingPart: part.name })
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

  function useFoundPart() {
    if (!lookup?.part || waiting || proposal) return;
    const { target, part } = lookup;
    lookup = null;
    missing = null;
    $('productUrl').value = '';
    $('partSearch').value = '';
    if (target && project.nodes.some(node => node.id === target)) {
      choose(target, undefined, false);
      void requestPinout(target, part.id);
    } else {
      addFromHotbar(part.id);
    }
  }

  async function requestPinout(id, preferredPart) {
    if (waiting || proposal) return;
    if (!bridgeReady) {
      message = 'Start Microcontrollers Canvas locally to connect Codex.';
      updateStatus();
      $('settings').showModal();
      return;
    }
    const base = project;
    if (missing?.target === id) missing = null;
    const request = { id };
    waiting = request;
    renderDetails();
    updateStatus();
    try {
      const { plan } = await getJSON('/api/codex/pinout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project, target: id, preferredPart })
      });
      if (base !== project) return;
      const result = applyPlan(project, id, plan, registry, model);
      if (result.additions.length) {
        proposal = { result, approved: 0, summary: shortReason(plan.summary), target: id };
        message = '';
      } else if (result.addedWires.length) {
        applyResult(result, shortReason(plan.summary), id);
      } else {
        const reason = plan.summary.trim();
        if (typeof plan.missingPart === 'string' && plan.missingPart.trim()) {
          missing = { name: plan.missingPart.trim().slice(0, 120), reason, target: id };
          message = '';
        } else {
          message = reason || 'No safe route found.';
        }
      }
    } catch (error) {
      if (base === project) message = error.message;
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
    if (missing?.target === id) missing = null;
    selection = id;
    selectedPin = undefined;
    message = summary;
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

  function chooseMission(id) {
    clearTimeout(searchLogTimer);
    positions.clear();
    drag = null;
    clickAfterDrag = null;
    pan = null;
    viewport.classList.remove('panning');
    mission = id;
    surface.classList.toggle('centered-board', id === workbench);
    selection = undefined;
    sequence = 0;
    hotbarVersion = '';
    selectedPin = undefined;
    proposal = null;
    waiting = null;
    lookup = null;
    missing = null;
    $('productUrl').value = '';
    message = '';
    revealed = new Set();
    $('pinDetails').open = false;
    $('partSearch').value = '';
    $('partSearch').hidden = id !== workbench;
    viewport.scrollTop = 0;
    gutterMinimums.fill(0);
    for (const style of gutterStyles) surface.style.removeProperty(style);
    hotbar.scrollLeft = 0;
    project = id === workbench
      ? { name: 'Blockcraft', boards: [], nodes: [makeNode('controller', 'esp8266', registry)], wires: [] }
      : structuredClone(missions.get(id).project);
    $('mission').value = id;
    updateView();
    viewport.scrollLeft = id === workbench ? (viewport.scrollWidth - viewport.clientWidth) / 2
      : Math.max(0, blocks.getBoundingClientRect().left - surface.getBoundingClientRect().left);
    $('reset').disabled = false;
  }

  function loadDemos(templates = []) {
    const available = [...demos, ...templates].filter(item => {
      try {
        return typeof item.id === 'string' && item.id !== workbench && item.project?.wires?.length &&
          model.valid(item.project);
      } catch { return false; }
    });
    missions = new Map(available.map(item => [item.id, item]));
    const options = [element('option', 'Codex workbench')];
    options[0].value = workbench;
    for (const item of missions.values()) {
      const option = element('option', item.name);
      option.value = item.id;
      options.push(option);
    }
    $('mission').replaceChildren(...options);
    $('mission').disabled = false;
    if (mission) $('mission').value = mission;
  }

  function updateCatalog(definitions, liveIds) {
    registry.replace(definitions);
    const priority = def => {
      const position = starterTypes.indexOf(def.id);
      return position < 0 ? starterTypes.length : position;
    };
    catalog = registry.entries.filter(def => def.id !== 'board' && def.enabled !== false && def.pins.length && (!liveIds || liveIds.has(def.id)))
      .sort((a, b) => priority(a) - priority(b) || (a.label || a.name).localeCompare(b.label || b.name));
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
    const name = $('partSearch').value.normalize('NFKC').replace(/\s+/g, ' ').trim();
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
    $('providerStatus').textContent = 'Checking the local Codex bridge…';
    try {
      if (!local) throw Error('Codex runs through the local Microcontrollers Canvas server. This copy has playable Canvas circuits.');
      const status = await getJSON('/api/codex/status', timeout(6500));
      if (!status.available) throw Error(status.error || 'Codex is unavailable.');
      if (!status.pinout) throw Error('Restart the local Canvas server to load the pinout bridge.');
      bridgeReady = true;
      useImagesAvailable = Boolean(status.pinoutImages);
      useImageUnavailableReason = status.pinoutImageError || '';
      scraperAvailable = Boolean(status.partScraper);
      missingHistoryAvailable = Boolean(status.missingParts);
      $('providerStatus').textContent = 'Connected · ' + status.version;
    } catch (error) {
      bridgeReady = false;
      useImagesAvailable = false;
      useImageUnavailableReason = '';
      scraperAvailable = false;
      missingHistoryAvailable = false;
      $('providerStatus').textContent = error.message;
    } finally {
      $('aiSettings').classList.toggle('ready', bridgeReady);
      $('connect').disabled = false;
      if (project) {
        updateStatus();
        renderUseImage();
      }
    }
  }

  async function boot() {
    const saved = await getJSON('pinout-data.json');
    demos = saved.templates;
    starterDefinitions = new Map(saved.definitions.map(def => [def.id, def]));
    if (local) {
      const [components, templates] = await Promise.allSettled([
        fetchCatalog(),
        getJSON('/api/templates', timeout(5000)),
        checkBridge()
      ]);
      if (components.value) applyLiveCatalog(components.value);
      else updateCatalog(saved.definitions);
      loadDemos(templates.value?.templates);
      const checkCatalog = () => {
        if (!document.hidden) void refreshLiveCatalog().catch(() => {});
      };
      window.setInterval(checkCatalog, 5000);
      document.addEventListener('visibilitychange', checkCatalog);
    } else {
      updateCatalog(saved.definitions);
      loadDemos();
      void checkBridge();
    }
    chooseMission(bridgeReady ? workbench : missions.keys().next().value || workbench);
  }

  $('mission').addEventListener('change', event => chooseMission(event.target.value));
  $('buildUses').addEventListener('toggle', renderUseImage);
  $('useImage').addEventListener('error', event => {
    const url = event.currentTarget.getAttribute('src');
    if (useImages.get(project)?.url !== url) return;
    useImages.set(project, { error: 'The image could not be opened.' });
    renderUseImage();
  });
  $('generateUseImage').addEventListener('click', () => void requestUseImage());
  $('reset').addEventListener('click', () => chooseMission(mission));
  $('partSearch').addEventListener('input', () => {
    if (lookup && !lookup.target && lookup.name.toLowerCase() !== $('partSearch').value.trim().toLowerCase()) lookup = null;
    renderHotbar();
    updateStatus();
    scheduleMissingSearch();
  });
  $('submitProduct').addEventListener('submit', submitProduct);
  $('aiSettings').addEventListener('click', () => $('settings').showModal());
  $('closeSettings').addEventListener('click', () => $('settings').close());
  $('connect').addEventListener('click', checkBridge);
  const resizeCanvas = new ResizeObserver(() => {
    const width = viewport.clientWidth;
    if (width && width !== viewWidth) {
      viewWidth = width;
      surface.style.setProperty('--viewport-width', width + 'px');
    }
    scheduleDraw();
  });
  resizeCanvas.observe(surface);
  resizeCanvas.observe(viewport);
  void boot().catch(error => { $('progress').textContent = 'Could not load the Canvas circuits. ' + error.message; });
})();
