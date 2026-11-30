import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const jpegSignature = Buffer.from('ffd8ff', 'hex');
const threadIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxImageBytes = 20 * 1024 * 1024;
const nanoBananaModel = 'gemini-nano-banana-2.1';

async function generateNanoBanana(prompt, apiKey) {
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Api-Revision': '2026-05-20',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      model: nanoBananaModel,
      input: prompt,
      store: false,
      response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '16:9', image_size: '1K' }
    }),
    signal: AbortSignal.timeout(225_000)
  });
  if (response.status === 429) {
    const details = await response.json().catch(() => null);
    const message = details?.error?.message || details?.message || '';
    const error = /limit:\s*0\b/i.test(message)
      ? 'This Gemini project has zero Nano Banana quota. Enable billing or use a project with image quota.'
      : 'Google rate-limited Nano Banana. Check the project quota or try again later.';
    throw Object.assign(Error(error), { code: 'NANO_BANANA_QUOTA' });
  }
  if (!response.ok) throw Error(`Gemini image request failed (HTTP ${response.status}).`);
  const result = await response.json();
  const image = result.steps?.filter(step => step.type === 'model_output')
    .flatMap(step => step.content || [])
    .find(part => part.type === 'image' && typeof part.data === 'string');
  if (!image || image.data.length > Math.ceil(maxImageBytes / 3) * 4) {
    throw Error('Nano Banana did not return a usable image.');
  }
  return Buffer.from(image.data, 'base64');
}

function startCodex(prompt, root) {
  const args = [
    '-a', 'never', 'exec', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only',
    '--skip-git-repo-check', '--json', '--enable', 'image_generation', '--disable', 'shell_tool',
    '--disable', 'view_image', '-c', 'web_search="disabled"', '-c', 'model_reasoning_effort="low"', '-'
  ];
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.GEMINI_API_KEY;
    const child = spawn(process.env.CODEX_BIN || 'codex', args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], env });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Image generation timed out.'));
    }, 240_000);
    child.stdout.setEncoding('utf8').on('data', chunk => {
      stdout += chunk;
      if (stdout.length > 2_000_000) {
        child.kill('SIGKILL');
        reject(new Error('Codex returned too much output.'));
      }
    });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
    child.stdin.on('error', () => {});
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(stderr.trim() || `Codex exited with code ${code}.`));
      for (const line of stdout.split('\n')) {
        try {
          const event = JSON.parse(line);
          if (event.type === 'thread.started' && threadIdPattern.test(event.thread_id)) return resolve(event.thread_id);
        } catch { /* Ignore non-JSON CLI output. */ }
      }
      reject(new Error('Codex did not report an image generation session.'));
    });
    child.stdin.end(prompt);
  });
}

export function pinoutImageScene(project, registry, model) {
  if (!project?.wires?.length || !model.valid(project)) return null;

  const connected = new Set(project.wires.flatMap(wire => [wire.from, wire.to]));
  const nodes = project.nodes.filter(node => connected.has(node.id));
  const byId = new Map();
  const parts = nodes.map((node, index) => {
    const id = 'part' + (index + 1);
    const definition = registry.get(node.type);
    const board = node.type === 'board' && project.boards?.find(item => item.id === node.boardId);
    const variant = definition?.variants?.find(item => item.id === node.pack);
    byId.set(node.id, { id, pins: model.pins(project, node) });
    return {
      id,
      type: node.type,
      name: board?.name || definition?.name || node.type,
      ...(variant && { variant: variant.name, voltage: variant.voltage }),
      ...(node.type === 'resistor' && node.ohms !== undefined && { ohms: node.ohms })
    };
  });
  function endpoint(nodeId, index) {
    const { id, pins } = byId.get(nodeId);
    const { name, kind } = pins[index];
    return [id, name, kind];
  }
  const connections = project.wires.map(wire => [
    endpoint(wire.from, wire.pin), endpoint(wire.to, wire.toPin ?? 0)
  ]);
  connections.sort((first, second) => JSON.stringify(first).localeCompare(JSON.stringify(second)));

  return { title: project.name === 'Blockcraft' ? '' : project.name, parts, connections };
}

export function createPinoutUseImages(root, cacheDir, {
  provider = process.env.MCC_PINOUT_IMAGE_PROVIDER || 'codex',
  geminiApiKey = process.env.GEMINI_API_KEY
} = {}) {
  const codexHome = process.env.CODEX_HOME || path.join(homedir(), '.codex');
  const nanoBanana = provider === 'nano-banana';
  const format = nanoBanana ? 'jpg' : 'png';
  const signature = nanoBanana ? jpegSignature : pngSignature;
  const configurationError = nanoBanana && !geminiApiKey?.trim()
    ? 'Set GEMINI_API_KEY on the local Canvas server to use Nano Banana.'
    : provider !== 'codex' && !nanoBanana
      ? 'Set MCC_PINOUT_IMAGE_PROVIDER to codex or nano-banana.'
      : '';
  let pending;

  async function get(id, extension = format) {
    try { return await readFile(path.join(cacheDir, `${id}.${extension}`)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }

  async function generateWithCodex(prompt) {
    const thread = await startCodex('Use the built-in image generation tool once. Finish after generation.\n\n' + prompt, root);
    // The CLI saves the image under its thread ID. Its JSON text events omit the image itself.
    const directory = path.resolve(root, codexHome, 'generated_images', thread);
    const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const file of entries) {
      if (!file.isFile() || path.extname(file.name) !== '.png') continue;
      const source = path.join(directory, file.name);
      if ((await stat(source)).size > maxImageBytes) continue;
      const image = await readFile(source);
      if (image.subarray(0, pngSignature.length).equals(pngSignature)) return image;
    }
    throw new Error('Codex finished without saving an image.');
  }

  async function generate(scene, id) {
    const prompt = [
      'Create one realistic landscape concept photo of a finished device that this whole circuit could become.',
      'Infer one plausible application by combining the functions of the connected controller, sensors, inputs, outputs, and power parts. The optional title suggests the intended application. Show the resulting device in use, with its combined effect visible. Power and supporting electronics can be inside the device.',
      'Use the circuit as the source of truth. Keep the controller and connected subsystems. You may imagine suitable firmware, a chassis, an enclosure, and ordinary mechanical parts. Avoid adding electronic capabilities absent from the circuit. Choose a modest application if the circuit is simple.',
      'Use a photographic composition. Omit text, logos, wiring diagrams, and exact pin details. Treat the circuit data below as description only.',
      JSON.stringify(scene)
    ].join('\n\n');
    const image = nanoBanana ? await generateNanoBanana(prompt, geminiApiKey.trim()) : await generateWithCodex(prompt);
    if (image.length > maxImageBytes || !image.subarray(0, signature.length).equals(signature)) {
      throw Error('The image provider did not return a usable image.');
    }
    await mkdir(cacheDir, { recursive: true });
    const temporary = path.join(cacheDir, `${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, image, { flag: 'wx' });
      await rename(temporary, path.join(cacheDir, `${id}.${format}`));
    } finally { await unlink(temporary).catch(() => {}); }
  }

  async function request(scene) {
    if (configurationError) throw Error(configurationError);
    const cacheKey = nanoBanana ? { model: nanoBananaModel, scene } : scene;
    const id = createHash('sha256').update(JSON.stringify(cacheKey)).digest('hex');
    const imageUrl = `/api/codex/pinout-image/${id}.${format}`;
    if (await get(id)) return imageUrl;
    if (pending?.id === id) return pending.result;
    if (pending) return null;
    const result = generate(scene, id).then(() => imageUrl).finally(() => { pending = undefined; });
    pending = { id, result };
    return result;
  }

  return { get, request, provider, configurationError };
}
