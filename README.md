# MCC — Microcontrollers Canvas

A browser based canvas for connecting real microcontroller pins to recognizable components and exploring simple digital behavior. It is designed to explain physical connections in plain language.

## AI Agent MCP Server (Circuit SVG, Validation & Simulation)

MCC ships a zero-dependency Model Context Protocol (MCP) server over stdio (`npm run mcp` / `node scripts/mcc-mcp-server.mjs`) for AI agents such as Claude, Codex, Antigravity, Cursor, and Gemini CLI.

### Setup

Use the zero-dependency npm package (`microcontrollers-canvas-mcp`, bundles 700+ verified parts) in your MCP client config:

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

Or run directly from a local clone of this repository:

```json
{
  "mcpServers": {
    "microcontrollers-canvas": {
      "command": "node",
      "args": ["/path/to/microcontrollers-canvas/scripts/mcc-mcp-server.mjs"]
    }
  }
}
```

Or run locally / build the publishable npm package:

```sh
npm run mcp             # start MCP server over stdio
npm run build:mcp-pkg   # assemble packages/mcp/runtime
cd packages/mcp && npm publish --access public
```

Optional environment variables:
- `LOCAL_COMPONENT_DB` — path to a local SQLite catalog database (defaults to `.research/adafruit/catalog.sqlite` if present).
- `MCC_SHARE_BASE_URL` — base URL used for generated live SVG share links (defaults to `https://osaka-research.github.io/microcontrollers-canvas/`).

### Available MCP Tools

| Tool | Purpose |
|---|---|
| `mcc_render_circuit_svg` | Render **any** circuit diagram as a standalone, orthogonally routed SVG (IEEE 315 bridge hops, junction dots, net labels, ERC/DRC checks, `schematic` or 2-layer `pcb` view, `dark` or `light` theme, optional `powerFlags` & `.svg` file output). Works with MCC catalog parts, saved `projectId`, inline `project`, or arbitrary custom inline parts (`name` + `pins`). |
| `mcc_search_parts` | Search MCC's verified component catalog (NodeMCU ESP8266, interactive sensors/actuators, and 350+ researched Adafruit parts) by keyword or category. |
| `mcc_get_part` | Get full verified pinout, conductor groups, variants, wiring help, and datasheet links for a specific component ID. |
| `mcc_build_and_validate_circuit` | Deterministically build and validate a catalog circuit against `RobotModel` rules; optionally save locally (`save`), push live to the open canvas (`pushToCanvas`), and return a rendered SVG + share link (`includeSvg`, `svgView`, `svgTheme`, `svgOutputPath`). |
| `mcc_simulate_micropython` | Execute MicroPython on MCC's real Xtensa ESP8266 emulator with virtual `A0` ADC (`0..1`) and GPIO inputs; returns UART0 serial output, active GPIO states, and measured hardware PWM duty/frequency/pulse width. |
| `mcc_export_wiring_guide` | Generate a printable Markdown Bill of Materials (BOM), pin-to-pin wiring table, and hardware safety checklist from a `projectId` or inline `project`. |
| `mcc_list_projects` | List saved circuits in the local MCC SQLite projects library. |

### Generated SVG Examples

All diagrams below were generated directly by `mcc_render_circuit_svg` (zero manual coordinates):

#### Safe Blink — Validated Catalog Schematic (Dark Theme)
![Safe Blink (NodeMCU + 220Ω + LED) schematic](docs/examples/safe-blink-schematic-dark.svg)

#### ESP32-S3 Weather Station — Custom Inline Parts (Light Theme)
![ESP32-S3 Weather Station schematic](docs/examples/esp32-weather-station-light.svg)

#### TB6612FNG Motor Driver — 2-Layer PCB View with Power/GND Flags (Dark Theme)
![Motor Driver 2-Layer PCB (TB6612FNG)](docs/examples/rover-motor-pcb-dark.svg)

### MCP Usage Examples

#### 1. Render any circuit diagram to SVG (custom or catalog parts)

```json
{
  "name": "mcc_render_circuit_svg",
  "arguments": {
    "name": "ESP32-S3 Weather Station",
    "view": "schematic",
    "theme": "light",
    "showNetLabels": true,
    "powerFlags": false,
    "outputPath": "./weather-station.svg",
    "components": [
      {
        "id": "mcu",
        "name": "ESP32-S3 DevKitC",
        "category": "Microcontroller",
        "pins": [
          { "name": "3V3", "kind": "power", "side": "left" },
          { "name": "GND", "kind": "ground", "side": "left" },
          { "name": "GPIO21", "kind": "bidirectional", "side": "right" },
          { "name": "GPIO22", "kind": "bidirectional", "side": "right" }
        ]
      },
      { "id": "bme", "name": "BME280 Sensor", "category": "Sensor", "pins": ["VCC", "GND", "SDA", "SCL"] },
      { "id": "oled", "name": "SSD1306 OLED", "category": "Display", "pins": ["VCC", "GND", "SDA", "SCL"] }
    ],
    "wires": [
      { "from": "mcu", "fromPin": "3V3", "to": "bme", "toPin": "VCC" },
      { "from": "mcu", "fromPin": "GND", "to": "bme", "toPin": "GND" },
      { "from": "mcu", "fromPin": "3V3", "to": "oled", "toPin": "VCC" },
      { "from": "mcu", "fromPin": "GND", "to": "oled", "toPin": "GND" },
      { "from": "mcu", "fromPin": "GPIO21", "to": "bme", "toPin": "SDA" },
      { "from": "mcu", "fromPin": "GPIO22", "to": "bme", "toPin": "SCL" },
      { "from": "mcu", "fromPin": "GPIO21", "to": "oled", "toPin": "SDA" },
      { "from": "mcu", "fromPin": "GPIO22", "to": "oled", "toPin": "SCL" }
    ]
  }
}
```

Set `"view": "pcb"` for a 2-layer copper (`F.Cu` / `B.Cu` + vias) diagram, `"powerFlags": true` to replace long power/ground runs with schematic rail flags, or pass `"projectId": "<uuid>"` to render a saved MCC project.

#### 2. Search and inspect verified catalog parts

```json
{ "name": "mcc_search_parts", "arguments": { "query": "servo", "limit": 10 } }
```

```json
{ "name": "mcc_get_part", "arguments": { "id": "esp8266" } }
```

#### 3. Build, validate, save, push to canvas, and render SVG in one call

```json
{
  "name": "mcc_build_and_validate_circuit",
  "arguments": {
    "name": "Safe Blink",
    "components": [
      { "type": "esp8266" },
      { "type": "resistor", "ohms": 220 },
      { "type": "led" }
    ],
    "wires": [
      { "aComponent": 0, "aPin": 4, "bComponent": 1, "bPin": 0 },
      { "aComponent": 1, "aPin": 1, "bComponent": 2, "bPin": 0 },
      { "aComponent": 0, "aPin": 12, "bComponent": 2, "bPin": 1 }
    ],
    "micropythonScript": "from machine import Pin\nPin(2, Pin.OUT).value(1)",
    "save": true,
    "pushToCanvas": true,
    "includeSvg": true,
    "svgTheme": "dark",
    "svgOutputPath": "./safe-blink.svg"
  }
}
```

Returns `valid`, `project`, `diagnostics`, `wiringGuide`, `svg`, `shareUrl`, and `svgPath`.

#### 4. Simulate ESP8266 MicroPython firmware

```json
{
  "name": "mcc_simulate_micropython",
  "arguments": {
    "code": "from machine import Pin, PWM, ADC\nprint('ADC:', ADC(0).read())\np = PWM(Pin(2), freq=200, duty=512)",
    "adc": 0.5,
    "gpioInputs": { "5": 1 },
    "runMs": 250
  }
}
```

#### 5. Export Markdown wiring guide / BOM and list saved projects

```json
{ "name": "mcc_list_projects", "arguments": {} }
```

```json
{ "name": "mcc_export_wiring_guide", "arguments": { "projectId": "<saved-project-uuid>" } }
```

## Blockcraft Pinout

Open **Game** from Microcontrollers Canvas or go to [the local pinout workbench](http://127.0.0.1:4173/game/pinout.html) after starting `npm start` on the device where Codex CLI is signed in. The bottom hotbar uses the Canvas component catalog. Tap a block to ask the local Codex bridge for its wiring. If a complete route needs an extra part, that block appears in the first slot. Tap the required blocks in order to draw the new wires alongside the ones already on the canvas. Tap a pad for its exact pin name and any visible wires. The bridge saves validated routes in the local catalog database. It rechecks saved routes against the catalog and available pins before asking Codex. Set `MCC_PINOUT_CODEX_MODEL` if you want the game to use a different model from your Codex CLI default.

When a hotbar search has no matches or Codex needs a missing part, the game shows the part name and search links for the web, Adafruit, and Pololu. Open a result in a new tab and paste its Adafruit or Pololu product URL into **Submit to scraper**. Canvas passes that product to its existing supplier worker. A completed, source-backed pinout appears in the first hotbar slot and the local catalog. The hotbar checks for catalog updates every five seconds while the game is visible. Catalog search misses and missing-part suggestions are saved locally and can be read at `/api/catalog/missing`.

Run `npm run worker:missing-parts -- --watch` to have Codex look up recorded requests in the background. The Adafruit or Pololu worker checks each match before it appears in the local catalog. Swipe or drag the empty canvas to pan. Drag a placed block by its title or photo to move it with its wires.

The circuit menu also includes Canvas template challenges. They use prepared routes and work on static hosting. The game shows connections; it does not simulate current, voltage, or timing.

Open **Real-world uses** in the local game and select **Imagine this circuit** to see one possible finished device. The preview uses the whole connected circuit, including the controller and supporting parts. The game saves finished images locally and reuses them for the same circuit and model.

The default image provider is Codex. To use Google's Nano Banana 2.1, export `GEMINI_API_KEY` in the server's shell and start Canvas with `MCC_PINOUT_IMAGE_PROVIDER=nano-banana npm start`. The key stays on the server. Google bills API image generation separately.


## Engineering drafting mode

Open **Drafting** from the left activity bar for a separate 2D engineering sheet alongside the circuit canvas. Geometry is stored in millimetres (1 SVG unit = 1 mm), with a 1 mm snap grid, A4/A3 landscape sheets, line/rectangle/circle tools, linear dimensions, editable numeric properties, local autosave, JSON project save, and SVG export. The SVG is the view and export format; the saved drawing model retains numeric millimetre coordinates so zooming does not alter dimensions.

The drafting chat calls the local Codex CLI through the existing MCC local server. Start it with `npm start` in Termux and open `http://127.0.0.1:4173`; the panel shows whether Codex is available. Chat requests include the current drawing geometry, and Codex can append editable millimetre geometry. Requests run with Codex's read-only sandbox; its drawing actions are applied to this sheet in the browser. If you ask for unspecified sizes, it should ask before assuming them. Exported SVG is editable in vector editors; use the JSON file to retain the full editable drawing data.

## Components

- **NodeMCU DevKit v1.0 (ESP-12E)** shows both 15-pin headers: D0–D8, RX/TX, A0, VIN, EN, RST, duplicate 3V3/GND, and the six SD/flash pads (visible but reserved). Each usable pad is a wire endpoint. GPIO uses 3.3 V logic; it is not 5 V tolerant and cannot directly power motors or servos. See the [open hardware design and pin map](https://github.com/nodemcu/nodemcu-devkit-v1.0).
- **TowerPro SG90 analog servo** shows SIGNAL (orange), V+ (red), and GND (brown/black). Its rated supply is 4.8 V; connect controller and servo grounds together. The canvas does not decode the servo's timed control pulses or model its current draw.
- **Battery packs** include Panasonic eneloop 2×AA (2.4 V), eneloop 4×AA (4.8 V), eneloop pro 4×AA (4.8 V, at least 2450 mAh), Energizer MAX E91 4×AA alkaline (6.0 V), and the Energizer 522 rectangular 9 V alkaline battery (PP3) with positive and negative snap terminals. Series packs add cell voltages; their mAh capacity does not multiply. Alkaline capacity varies with load. The 9 V block is intended for low-drain devices and is a poor choice for motors or servos. Do not connect any pack directly to NodeMCU 3V3.
- **Kingbright WP7113ID red LED** has ANODE (+) and CATHODE (−). Use a series current limiting resistor; 220 Ω is a common starting value for a 3.3 V output at about 10 mA.
- **Pololu #1101 6 V gearmotor** has M+ and M− terminals. Use an H-bridge motor driver and a suitable 6 V supply; its approximately 1.6 A stall current is far beyond a microcontroller GPIO.
- **SparkFun TB6612FNG dual motor-driver breakout** exposes its control, logic-power, motor-power, ground, and two motor-output pairs. The model shows all 16 header contacts and models the digital H-bridge direction truth table (`STBY`, `PWMA`/`PWMB`, `AIN1`/`AIN2`, `BIN1`/`BIN2` → `AO1`/`AO2`, `BO1`/`BO2`); it does not simulate PWM duty cycle, motor current, or heat.
- **HC-SR04 ultrasonic module** has VCC, TRIG, ECHO, and GND. It uses 5 V and its ECHO can be 5 V, so protect 3.3 V controller inputs. The canvas models a simplified digital trigger/echo response and interactive target-distance readout, not real microsecond ultrasonic pulse timing.

Part ratings and connection notes are linked from each component inspector. The sources include [Energizer 522 9 V](https://data.energizer.com/pdfs/522.pdf), [SparkFun TB6612FNG hookup guide](https://learn.sparkfun.com/tutorials/tb6612fng-hookup-guide/board-overview), and [HC-SR04 reference sheet](https://cdn.sparkfun.com/datasheets/Sensors/Proximity/HCSR04.pdf?file=HCSR04.pdf). The project survey and prioritized catalog plan are in [COMPONENTS.md](COMPONENTS.md).

The canvas is a digital learning model. It shows logic-level behavior and selected component responses, but does not simulate voltage, current, heat, battery capacity, LED current, motor drivers, or servo PWM.

## AI circuit builder

The AI chat supports an OpenAI API key or ChatGPT plan sign-in. API keys stay in the current tab and are sent to the server over HTTPS for each request; the app does not save them. OpenAI API usage is billed separately from a ChatGPT plan.

ChatGPT plan sign-in is available in the local MCC app only. Install dependencies, build the bundled `@siwc/local` runtime, then run `npm start` and open `http://127.0.0.1:4173`. Credentials are encrypted with the Android Keystore and stored under `~/.config/mcc/chatgpt`. This integration uses OpenAI's Sign in with ChatGPT DevKit, distributed under its Noncommercial License; see `vendor/siwc-local/LICENSE`.

The GitHub Pages app keeps the API-key option. Hosted ChatGPT plan use is disabled until OpenAI approves remote use. Request access with the [Sign in with ChatGPT interest form](https://openai.com/form/sign-in-with-chatgpt-interest/), then provide the approved OAuth configuration and server-side protected token storage. The server searches relevant manufacturer references when the selected model and account allow web search; the app validates each build plan against its component and pin rules before applying it.

The AI endpoint is `api/build.js`, deployed as a Vercel function with the static site in `dist/`. Deploy this repository to Vercel with the output directory set to `dist`; the function is available at `/api/build`. The GitHub Pages workflow serves static files only and cannot run this endpoint. To keep using GitHub Pages, set `window.CANVAS_AI_ENDPOINT` in `dist/ai-config.js` to the deployed server's HTTPS `/api/build` URL and set `CANVAS_ORIGIN` in the server deployment to `https://osaka-research.github.io`. If you use a custom Vercel domain, set `CANVAS_ORIGIN` to the exact site origin.

## Database-backed component catalog

The browser does not bundle component definitions. It loads published records from `/api/components`; the server reads Supabase Postgres using `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. Component images can use Supabase Storage paths in `assetPath`. Keep the secret key in the Vercel server environment only. The database migration is `supabase/migrations/20261126_component_catalog.sql`.

To initialize a project, apply the migration in Supabase SQL Editor, then run `node scripts/seed-component-catalog.mjs` with `SUPABASE_URL` and a rotated Supabase secret key set in the local environment. The source records for this one-time seed are kept under `scripts/`; they are not loaded by the browser. Add and edit parts as records in `component_catalog`, and publish by setting `status` to `published`.

When a user asks for a part missing from the catalog, `/api/build` searches the web, checks manufacturer references and image results, creates a generic part record with a pin map and source links, saves it to Postgres, and includes it in the current build. Later users load the saved record. New parts use the same generic image and pin layout, so adding a normal component does not require a frontend code change. New interactive simulation behavior still requires a separately implemented model.

For images you have permission to redistribute, set `COMPONENT_IMAGE_ORIGIN` to their exact HTTPS origin to enable copying them into Storage. Other image sources are shown as reference links.

The migration also creates `project_templates` for public or private circuit templates and `user_projects` for per-user builds. The editor currently saves projects in browser storage. Account-backed save, reopen, and template selection still need application support.

The catalog endpoints require the Supabase database to be configured. The app includes no bundled production catalog fallback; if the database is unavailable, the component list stays empty and the server reports the configuration problem.

Cable and pass-through shield definitions can group named terminals that are permanently connected by copper. Each group carries signal, positive supply, or ground in either direction. A group can feed multiple inputs from one source. The simulation follows digital levels and wiring continuity. USB protocol signaling and electrical ratings require the product documentation.

### Local Adafruit staging catalog

Adafruit's product feed and product images can be staged on-device before a catalog server is configured. Run `node scripts/fetch-adafruit-products.mjs`, `node scripts/normalize-adafruit-products.mjs`, then `node scripts/import-adafruit-local-db.mjs`. The source feed, 5,597 product images, review records, and SQLite database stay under the ignored `.research/adafruit/` directory. `catalog.sqlite` has a `component_catalog` table matching the server columns and an `adafruit_products` table retaining the source feed rows. Candidate records stay in `draft`; pin layouts must be researched against exact product documentation before publication. Run `node scripts/export-adafruit-local-catalog.mjs` to create a JSON export in the server's `component_catalog` row shape for later migration. Product photos remain local research references until redistribution rights are confirmed.

Start the local canvas preview with `npm install`, `npm run build:siwc`, then `npm start`; open `http://127.0.0.1:4173`. It reads the local SQLite drafts and `.research/local-catalog.json`; the browser refreshes its component catalog every 15 seconds. The saved Adafruit Codex queue can be resumed with `python3 .research/adafruit/codex_product_queue.py`; newly completed, source-backed components appear in the canvas library automatically. The preview binds to localhost and does not upload catalog records or photos.

To research terminal names continuously and add verified Adafruit components into the catalog automatically, run the Gemini-powered AI catalog worker:

```sh
npm run worker:adafruit:status                    # show ready / pending / manual_review counts
npm run worker:adafruit -- --limit 10             # process 10 prioritized components via Gemini (agy CLI)
npm run worker:adafruit                           # run continuously until all pending candidates are processed
npm run worker:adafruit -- --model gemini-4-neon-medium --concurrency 2
npm run worker:adafruit -- --provider gemini-api --publish-supabase  # use GEMINI_API_KEY and sync drafts to Supabase
```

The worker defaults to **Gemini** (`agy` CLI with `gemini-4-neon-medium`, or `--provider gemini-api` with `GEMINI_API_KEY` and Google Search grounding), prioritizes active modern development boards and breakouts first, auto-skips obvious non-electronics (apparel, stickers, books, enclosures), validates every pin map and passive conductor group against MCC's component schema, writes verified components directly to `.research/adafruit/catalog.sqlite` (appearing in the local canvas automatically every 15 seconds), and supports graceful resume and exponential backoff on errors. For single-item inspection with Python, `python3 scripts/research-adafruit-pins.py` also remains available.

### Local IRL circuit templates worker

To generate real-world starter circuit templates (2WD RC car, obstacle-avoiding rover, mini drone flight core, pan-tilt gimbal, smart door latch, etc.) using your local catalog and Gemini:

```sh
npm run worker:templates:status                        # show ready / pending template counts
npm run worker:templates -- --id rc-car-2wd            # generate one specific template
npm run worker:templates                               # build all pending IRL templates locally
npm run worker:templates -- --idea "Solar garden light"  # generate a custom IRL template
```

Every generated template is validated against `RobotModel.valid()` and `RobotModel.diagnostics()` (rejecting hardware hazards before saving), laid out cleanly without overlap, saved locally into `project_templates` in `.research/adafruit/catalog.sqlite` (plus `.research/local-templates.json`), and loaded automatically into the **Templates** drawer in the local canvas via `/api/templates`.


Search results are shown as source links. The canvas uses its own component drawings rather than embedding product photos with unknown redistribution rights. The AI can build with parts already in the component library; it explains when a requested part or supporting component is missing.

## Local verification

Install the test dependencies with `npm install --prefix .qa --no-save jsdom@26 @electric-sql/pglite@0.6.0`, then run `node --test tests/*.test.cjs`. The database test applies the migration to an embedded PostgreSQL instance and uses local fixtures for the Supabase HTTP and OpenAI responses.

## Run locally

For the full app, run the Vercel development server from this directory:

```sh
npx vercel dev
```

Open the local URL shown by Vercel. For a static-only host, configure the backend URL in `dist/ai-config.js` so the editor can load its catalog and send build requests.

## Quick hosting options

Both options below provide a stable provider subdomain, so you do not need to buy a domain. Dashboard deployment uses your GitHub connection; you do not need a hosting-provider API key.

### Vercel — recommended for the full app

1. Import this GitHub repository into Vercel.
2. Set the project root to `projects/microcontrollers-canvas` if importing from a monorepo; for this standalone repository, use the repository root.
3. Set the build command to `npm run build` and the output directory to `dist`.
4. Add `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in the Vercel project's environment settings to enable the hosted component catalog. Keep the Supabase secret server-side. Set `CANVAS_ORIGIN` to the exact deployed site origin if you configure origin checks.
5. Deploy. Vercel assigns a stable `*.vercel.app` address. The `/api/build` serverless endpoint is included with the app.

The Canvas preview itself does not need an API key. The AI builder asks for an OpenAI or Gemini key when you use that feature; those are separate from the hosting credentials. Vercel also offers a connected-GitHub deployment flow and assigns each project a `vercel.app` address: [deploy from Git](https://vercel.com/docs/git) · [project domains](https://vercel.com/docs/domains/working-with-domains).

For a guided deployment, open `/setup.html` from the local preview (`npm start`). Choose a unique Vercel project name, enter a Vercel access token with project creation permission, and add any service keys as blocks. **Deploy my stack to Vercel** creates a project from the selected GitHub repository, configures `npm run build` with `dist` output, and adds the service keys as encrypted production environment variables. The repository must be connected to Vercel's GitHub integration first. The Vercel token is used for the request and is never stored by this app. The same deploy action is available when the page is hosted on Vercel; GitHub Pages has no deploy API route.

### Render — simple Node web service

Connect the repository in the Render dashboard and create a **Web Service**. Use `npm install && npm run build:siwc && npm run build` for the build command and `HOST=0.0.0.0 npm start` for the start command. If this project is inside a larger repository, set the root directory to `projects/microcontrollers-canvas`. Add the same Supabase variables above for a hosted catalog. Render assigns a stable `*.onrender.com` URL without a custom domain. Its free web services sleep after 15 minutes without traffic and can take about a minute to wake; their local files are temporary, so use Supabase for catalog data rather than relying on a local SQLite database. See [Render's first deploy guide](https://render.com/docs/your-first-deploy) and [free service limits](https://render.com/docs/free).

For a static-only site, the existing [GitHub Pages deployment](#github-pages) already has a stable URL, but Pages cannot run the `/api/build` endpoint. Point `dist/ai-config.js` at a separately deployed backend to enable AI requests.

## GitHub Pages

Live site: [MCC — Microcontrollers Canvas](https://osaka-research.github.io/microcontrollers-canvas/).

Pushes to `main` publish the `dist/` directory through the workflow in `.github/workflows/pages.yml`.
