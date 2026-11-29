import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_GEMINI_LOCAL_MODEL = process.env.MCC_GEMINI_LOCAL_MODEL || 'gemini-4-neon-medium';
const AGY_BIN = process.env.MCC_AGY_BIN || 'agy';

let cachedAvailable = null;

function parseAgyOutput(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith('{')) continue;
    try {
      const envelope = JSON.parse(lines[i]);
      if (envelope.structured_output && typeof envelope.structured_output === 'object') {
        return envelope.structured_output;
      }
      if (typeof envelope.response === 'string' && envelope.response.trim()) {
        const match = envelope.response.match(/\{[\s\S]*\}/);
        if (match) return JSON.parse(match[0]);
      }
      if (envelope.summary !== undefined || envelope.components !== undefined) {
        return envelope;
      }
    } catch { /* try earlier JSON line */ }
  }
  throw new Error('Local Gemini (agy) did not return valid structured JSON.');
}

async function checkAgyAvailable() {
  if (cachedAvailable !== null) return cachedAvailable;
  cachedAvailable = await new Promise(resolve => {
    const child = spawn(AGY_BIN, ['--version'], { stdio: ['ignore', 'ignore', 'ignore'] });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      resolve(false);
    }, 5000);
    child.on('error', () => { clearTimeout(timer); resolve(false); });
    child.on('close', code => { clearTimeout(timer); resolve(code === 0); });
  });
  return cachedAvailable;
}

function extractJsonObjectsFromLine(rawLine) {
  const line = String(rawLine || '').trim();
  if (!line || line.startsWith('```')) return [];
  const start = line.indexOf('{');
  const end = line.lastIndexOf('}');
  if (start === -1 || end <= start) return [];
  const candidate = line.slice(start, end + 1);
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' ? [parsed] : [];
  } catch {
    return [];
  }
}

export const gemini = {
  async getStatus() {
    const available = await checkAgyAvailable();
    return {
      available,
      model: DEFAULT_GEMINI_LOCAL_MODEL,
      provider: 'gemini'
    };
  },

  async streamNdjson({ instructions, input, model = DEFAULT_GEMINI_LOCAL_MODEL, allowSearch = false, timeoutMs = 120_000, onLine }) {
    const available = await checkAgyAvailable();
    if (!available) {
      throw new Error('Local Gemini (agy CLI) is not available on this device.');
    }

    const transcript = (Array.isArray(input) ? input : [])
      .map(msg => `${msg.role === 'assistant' ? 'Assistant' : 'User'}: ${msg.content}`)
      .join('\n\n');

    const toolRule = allowSearch
      ? 'Tool rule: NEVER call run_command, write_file, edit_file, or read_file. Use search_web only if needed, then output ONLY raw NDJSON lines.'
      : 'Tool rule: Do NOT call any tools (no run_command, read_file, write_file, edit_file, or search_web). Everything needed is in the supplied catalog context. Immediately stream ONLY raw NDJSON lines (no markdown fences, no commentary).';

    const prompt = `${instructions}\n\n${toolRule}\n\n${transcript}`;
    const args = [
      '--model', model,
      '--sandbox',
      '--dangerously-skip-permissions',
      '--disable-slash-commands',
      '--output-format', 'stream-json',
      '--print-timeout', `${Math.max(30, Math.round(timeoutMs / 1000))}s`,
      '-p', prompt
    ];

    const startedAt = Date.now();
    console.log(`[gemini-stream] ${new Date().toISOString()} start model=${model} allowSearch=${allowSearch} promptChars=${prompt.length} timeout=${Math.round(timeoutMs / 1000)}s`);

    let stdoutLineBuf = '';
    let textLineBuf = '';
    let err = '';
    let finalResponseText = '';
    let emittedLines = 0;
    let sawDeltas = false;

    const emitTextLine = rawLine => {
      for (const obj of extractJsonObjectsFromLine(rawLine)) {
        emittedLines++;
        onLine?.(obj);
      }
    };

    const pushTextDelta = delta => {
      if (!delta) return;
      sawDeltas = true;
      textLineBuf += delta;
      let nl;
      while ((nl = textLineBuf.indexOf('\n')) !== -1) {
        const line = textLineBuf.slice(0, nl);
        textLineBuf = textLineBuf.slice(nl + 1);
        emitTextLine(line);
      }
    };

    const handleAgyEvent = rawEventLine => {
      const trimmed = rawEventLine.trim();
      if (!trimmed.startsWith('{')) return;
      let ev;
      try { ev = JSON.parse(trimmed); } catch { return; }
      if (ev.event === 'step_update' && ev.step_update?.step_type === 'agent_response' && typeof ev.step_update.text_delta === 'string') {
        pushTextDelta(ev.step_update.text_delta);
      } else if (ev.event === 'result' && typeof ev.result?.response === 'string') {
        finalResponseText = ev.result.response;
      }
    };

    await new Promise((resolve, reject) => {
      const child = spawn(AGY_BIN, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        console.error(`[gemini-stream] ${new Date().toISOString()} timeout (${Date.now() - startedAt}ms) emitted=${emittedLines}`);
        reject(new Error(`Local Gemini timed out after ${Math.round(timeoutMs / 1000)}s.`));
      }, timeoutMs + 15_000);
      child.stdout.on('data', chunk => {
        stdoutLineBuf += chunk.toString();
        let nl;
        while ((nl = stdoutLineBuf.indexOf('\n')) !== -1) {
          const line = stdoutLineBuf.slice(0, nl);
          stdoutLineBuf = stdoutLineBuf.slice(nl + 1);
          handleAgyEvent(line);
        }
      });
      child.stderr.on('data', chunk => { err = (err + chunk.toString()).slice(-1200); });
      child.on('error', error => {
        clearTimeout(timer);
        console.error(`[gemini-stream] ${new Date().toISOString()} spawn error:`, error.message);
        reject(error);
      });
      child.on('close', code => {
        clearTimeout(timer);
        if (stdoutLineBuf.trim()) handleAgyEvent(stdoutLineBuf);
        if (textLineBuf.trim()) emitTextLine(textLineBuf);
        if (!sawDeltas && finalResponseText) {
          for (const line of finalResponseText.split(/\r?\n/)) emitTextLine(line);
        }
        if (code === 0) {
          console.log(`[gemini-stream] ${new Date().toISOString()} ok (${Date.now() - startedAt}ms) emitted=${emittedLines}`);
          resolve();
        } else {
          console.error(`[gemini-stream] ${new Date().toISOString()} failed code=${code} (${Date.now() - startedAt}ms) stderr=${JSON.stringify(err.trim())}`);
          reject(new Error(`Local Gemini failed (code ${code})${err ? `: ${err.trim()}` : ''}`));
        }
      });
    });

    return { emittedLines, sources: [] };
  },

  async generateStructured({ instructions, input, schema, model = DEFAULT_GEMINI_LOCAL_MODEL, allowSearch = false, timeoutMs = 120_000 }) {
    const available = await checkAgyAvailable();
    if (!available) {
      throw new Error('Local Gemini (agy CLI) is not available on this device.');
    }

    const workDir = await mkdtemp(path.join(os.tmpdir(), 'mcc-gemini-chat-'));
    const schemaPath = path.join(workDir, 'schema.json');
    await writeFile(schemaPath, JSON.stringify(schema));

    const transcript = (Array.isArray(input) ? input : [])
      .map(msg => `${msg.role === 'assistant' ? 'Assistant' : 'User'}: ${msg.content}`)
      .join('\n\n');

    const toolRule = allowSearch
      ? 'Tool rule: NEVER call run_command, write_file, edit_file, or read_file. Use at most 2 parallel search_web calls only when needed to verify missing real-world part pinouts, then immediately return ONLY the JSON matching the schema.'
      : 'Tool rule: Do NOT call any tools (no run_command, read_file, write_file, edit_file, or search_web). Everything needed is in the supplied catalog context. Immediately return ONLY the JSON matching the schema.';

    const prompt = `${instructions}\n\n${toolRule}\n\n${transcript}`;
    const args = [
      '--model', model,
      '--sandbox',
      '--dangerously-skip-permissions',
      '--disable-slash-commands',
      '--output-format', 'json',
      '--json-schema', schemaPath,
      '--print-timeout', `${Math.max(30, Math.round(timeoutMs / 1000))}s`,
      '-p', prompt
    ];

    const startedAt = Date.now();
    console.log(`[gemini] ${new Date().toISOString()} start model=${model} allowSearch=${allowSearch} promptChars=${prompt.length} timeout=${Math.round(timeoutMs / 1000)}s`);
    try {
      const stdout = await new Promise((resolve, reject) => {
        const child = spawn(AGY_BIN, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '';
        const timer = setTimeout(() => {
          child.kill('SIGTERM');
          const msg = `Local Gemini timed out after ${Math.round(timeoutMs / 1000)}s.`;
          console.error(`[gemini] ${new Date().toISOString()} timeout (${Date.now() - startedAt}ms) stderr=${JSON.stringify(err.trim().slice(-400))}`);
          reject(new Error(msg));
        }, timeoutMs + 15_000);
        child.stdout.on('data', chunk => { out += chunk.toString(); });
        child.stderr.on('data', chunk => { err = (err + chunk.toString()).slice(-1200); });
        child.on('error', error => {
          clearTimeout(timer);
          console.error(`[gemini] ${new Date().toISOString()} spawn error:`, error.message);
          reject(error);
        });
        child.on('close', code => {
          clearTimeout(timer);
          if (code === 0) {
            console.log(`[gemini] ${new Date().toISOString()} ok (${Date.now() - startedAt}ms) outChars=${out.length}`);
            resolve(out);
          } else {
            console.error(`[gemini] ${new Date().toISOString()} failed code=${code} (${Date.now() - startedAt}ms) stderr=${JSON.stringify(err.trim())} stdout=${JSON.stringify(out.trim().slice(-400))}`);
            reject(new Error(`Local Gemini failed (code ${code})${err ? `: ${err.trim()}` : ''}`));
          }
        });
      });
      const parsed = parseAgyOutput(stdout);
      return { text: JSON.stringify(parsed), sources: [] };
    } catch (error) {
      if (!/Local Gemini (failed|timed out)/.test(error?.message || '')) {
        console.error(`[gemini] ${new Date().toISOString()} parse/run error (${Date.now() - startedAt}ms):`, error?.message || error);
      }
      throw error;
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
};
