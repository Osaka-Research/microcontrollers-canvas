#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStdio, TOOLS } from '../index.mjs';

const args = process.argv.slice(2);

if (args.includes('--version') || args.includes('-v')) {
  const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  process.stdout.write(`${pkg.name} v${pkg.version}\n`);
  process.exit(0);
}

if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write([
    'microcontrollers-canvas-mcp — Model Context Protocol (MCP) server for circuit SVGs, validation & ESP8266 simulation',
    '',
    'Usage:',
    '  npx -y microcontrollers-canvas-mcp          Start MCP JSON-RPC 2.0 stdio server',
    '  microcontrollers-canvas-mcp --version       Print package version',
    '  microcontrollers-canvas-mcp --help          Show this help message',
    '',
    `Tools (${TOOLS.length}):`,
    ...TOOLS.map(t => `  - ${t.name}`),
    '',
    'Environment variables:',
    '  LOCAL_COMPONENT_DB   Optional path to a local MCC SQLite catalog database',
    '  MCC_SHARE_BASE_URL   Optional base URL for generated live SVG share links'
  ].join('\n') + '\n');
  process.exit(0);
}

startStdio();
