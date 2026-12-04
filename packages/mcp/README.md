# microcontrollers-canvas-mcp

Zero-dependency Model Context Protocol (MCP) server for [Microcontrollers Canvas (MCC)](https://osaka-research.github.io/microcontrollers-canvas/).

Lets AI agents (Claude, Codex, Antigravity, Cursor, Gemini CLI) render **any** circuit diagram into a standalone, orthogonally routed SVG (schematic or 2-layer PCB), search 700+ verified hardware parts, validate microcontroller wiring against deterministic safety rules, export Markdown BOMs, and execute real ESP8266 MicroPython firmware simulations.

## Quick Start (MCP Client Config)

Add to your MCP client (`claude_desktop_config.json`, Cursor, Antigravity, Codex, Gemini CLI):

```json
{
  "mcpServers": {
    "microcontrollers-canvas": {
      "command": "npx",
      "args": ["-y", "microcontrollers-canvas-mcp"]
    }
  }
}
```

Or install globally:

```sh
npm install -g microcontrollers-canvas-mcp
microcontrollers-canvas-mcp --help
```

Requires **Node.js >= 22.5** (uses built-in `node:sqlite` and zero external npm dependencies).

## MCP Tools

| Tool | Description |
|---|---|
| `mcc_render_circuit_svg` | Render any circuit diagram (MCC catalog parts or arbitrary custom inline `pins`) to a standalone SVG with Manhattan A* routing, IEEE 315 bridge hops, junction dots, net labels, ERC/DRC checks, `schematic` or `pcb` view, `dark` or `light` theme, `powerFlags`, optional `.svg` file write, and live share URL. |
| `mcc_search_parts` | Search 700+ bundled verified electronics components by keyword or category. |
| `mcc_get_part` | Inspect full verified pinout, variants, conductor groups, and datasheet links for a part ID. |
| `mcc_build_and_validate_circuit` | Deterministically validate a catalog circuit against `RobotModel`, optionally export SVG (`includeSvg: true`), save locally, or push to an open MCC browser canvas. |
| `mcc_simulate_micropython` | Run MicroPython on MCC's real Xtensa ESP8266 emulator with virtual `A0` ADC and GPIO inputs. |
| `mcc_export_wiring_guide` | Generate a Markdown Bill of Materials (BOM), pin-to-pin wiring table, and safety checklist. |
| `mcc_list_projects` | List saved circuits in a local MCC SQLite database (`LOCAL_COMPONENT_DB`). |

## Programmatic Usage (Node.js ESM)

```js
import { callTool } from 'microcontrollers-canvas-mcp';

const result = await callTool('mcc_render_circuit_svg', {
  name: 'ESP32-S3 I2C Sensor',
  theme: 'light',
  components: [
    { id: 'mcu', name: 'ESP32-S3', pins: ['3V3', 'GND', 'GPIO21', 'GPIO22'] },
    { id: 'bme', name: 'BME280', pins: ['VCC', 'GND', 'SDA', 'SCL'] }
  ],
  wires: [
    { from: 'mcu', fromPin: '3V3', to: 'bme', toPin: 'VCC' },
    { from: 'mcu', fromPin: 'GND', to: 'bme', toPin: 'GND' },
    { from: 'mcu', fromPin: 'GPIO21', to: 'bme', toPin: 'SDA' },
    { from: 'mcu', fromPin: 'GPIO22', to: 'bme', toPin: 'SCL' }
  ]
});

console.log(result.svg);
```

## Links

- Live Web App: https://osaka-research.github.io/microcontrollers-canvas/
- Source Repository: https://github.com/Osaka-Research/microcontrollers-canvas
