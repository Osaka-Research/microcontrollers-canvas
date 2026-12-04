import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PKG_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGED_SERVER = path.join(PKG_DIR, 'runtime', 'scripts', 'mcc-mcp-server.mjs');
const REPO_SERVER = path.resolve(PKG_DIR, '..', '..', 'scripts', 'mcc-mcp-server.mjs');

const serverPath = fs.existsSync(PACKAGED_SERVER) ? PACKAGED_SERVER : REPO_SERVER;
const server = await import(pathToFileURL(serverPath).href);

export const {
  TOOLS,
  callTool,
  buildValidatedProject,
  simulateMicroPython,
  formatWiringGuide,
  renderCircuitSvg,
  startStdio
} = server;
