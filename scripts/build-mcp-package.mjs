#!/usr/bin/env node
/**
 * Assembles the self-contained runtime payload for packages/mcp/runtime/
 * from single-source-of-truth files in the repository before npm pack/publish.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG_DIR = path.join(ROOT, 'packages', 'mcp');
const RUNTIME_DIR = path.join(PKG_DIR, 'runtime');

const RUNTIME_FILES = [
  'scripts/mcc-mcp-server.mjs',
  'scripts/circuit-svg-renderer.mjs',
  'scripts/initial-component-catalog.cjs',
  'api/lib/catalog.js',
  'dist/component-registry.js',
  'dist/model.js',
  'dist/game/pinout-routing.js',
  'dist/game/pinout-eda.js',
  'dist/game/pinout-data.json',
  'dist/firmware-engine.js',
  'dist/vendor/esp8266/xtensa-esp8266.js',
  'dist/vendor/esp8266/rom-symbols.js',
  'dist/vendor/esp8266/rom8266.js',
  'dist/vendor/esp8266/firmware/micropython.js',
  'dist/vendor/esp8266/NOTICE.txt',
  'dist/vendor/esp8266/MICROPYTHON-LICENSE.txt'
];

export function buildMcpPackage() {
  fs.rmSync(RUNTIME_DIR, { recursive: true, force: true });
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  fs.writeFileSync(path.join(RUNTIME_DIR, 'package.json'), JSON.stringify({ type: 'commonjs' }, null, 2) + '\n', 'utf8');

  let totalBytes = 0;
  for (const rel of RUNTIME_FILES) {
    const src = path.join(ROOT, rel);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required MCP runtime file: ${rel}`);
    }
    const dst = path.join(RUNTIME_DIR, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    totalBytes += fs.statSync(dst).size;
  }

  return { files: RUNTIME_FILES.length, totalBytes, runtimeDir: RUNTIME_DIR };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const info = buildMcpPackage();
  console.log(`Built packages/mcp/runtime (${info.files} files, ${(info.totalBytes / 1024).toFixed(1)} KiB).`);
}
