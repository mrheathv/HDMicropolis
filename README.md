# HDMicropolis

**Open source city simulation, based on the original SimCity Classic by Will Wright.**

C++ engine compiled to WebAssembly. Runs in any browser. SvelteKit frontend with Canvas/WebGL tile rendering. CLI tools for city file analysis and editing.

**HDMicropolis is a fork of [SimHacker/MicropolisCore](https://github.com/SimHacker/MicropolisCore)** (the project behind [micropolisweb.com](https://micropolisweb.com)), with 4x xBRZ-upscaled HD tiles/sprites, a restyled classic UI, new gameplay panels (City Hall, City Evaluation, History Graphs, Zoom overlays), real scenario goals/win-lose, mobile touch support, and various engine/sprite bug fixes layered on top. Almost everything else in this README -- the engine itself, the original game's history, and the MOOLLM/MicropolisHub vision described in the upstream project -- belongs to that upstream project, not this fork; see [Credits](#credits) below.

## Background

Micropolis is Will Wright's SimCity (1989), ported to Unix and later open-sourced under GPL-3 by Don Hopkins for the One Laptop Per Child project in 2008. "Micropolis" was SimCity's original working title; the game uses that name instead of "SimCity" for trademark reasons, and under a [Micropolis Public Name License](MicropolisPublicNameLicense.md) granted by [Micropolis GmbH](https://www.micropolis.com) (a hard disk drive manufacturer that once shared the name).

[MicropolisCore](https://github.com/SimHacker/MicropolisCore), which this repo forks, is the C++ simulation engine extracted from the full [micropolis repo](https://github.com/SimHacker/micropolis), stripped down, cleaned up, compiled to WebAssembly with Emscripten/Embind, and wrapped in a modern SvelteKit web application.

## Architecture

```
packages/micropolis-engine/   C++ simulation core (makefile + Emscripten → WASM)
  src/
    micropolis.h           Main engine header
    micropolis.cpp         Core simulation
    emscripten.cpp         Embind bindings for JS/WASM
    fileio.cpp             Save/load (.cty files)
    simulate.cpp           Simulation loop
    zone.cpp, traffic.cpp, power.cpp, budget.cpp, ...

apps/micropolis/           SvelteKit application
  src/lib/
    wasm/                  Browser/Node WASM loaders and heap helpers
    i18n/                  Translation-key helpers for UI-facing metadata
    MicropolisReactive.svelte.ts Reactive engine bridge
    TileView.svelte        Map display component
packages/tile-renderer/    Shared tile renderers (Canvas 2D, WebGL2, WebGPU, software)
    MicropolisSimulator.ts WASM engine wrapper
  cli/
    entry.ts               Unified CLI entrypoint
    city/                  Save-file analysis/editing modules
    wasm/                  Headless WASM simulator commands
    bus/                   Command-bus CLI commands
    lib/format.ts          JSON/YAML/CSV output helpers
    constants/             Tile definitions, world constants

content/micropolis/        Sim bundled assets (`cities/`, `data/`, `images/`, `sounds/`, `tilesets/`)
  cities/                  Save files (.cty) including all 8 scenarios
documentation/             Manuals, talks, notes, designs, historical archives (see documentation/README.md)
```

### Reactive Bridge

The WASM engine talks to the Svelte UI through a callback chain:

```
C++ Micropolis Core (WASM)
    calls callback
Embind JSCallback Wrapper
    delegates
MicropolisReactive.engineCallback
    updates
$state / $derived Runes
    triggers
Svelte 5 Runtime
    updates DOM
UI Components + WebGL Renderer
```

## CLI Tool

The `micropolis` CLI reads, analyzes, visualizes, edits, and patches `.cty` save files, runs the WASM simulator headlessly, and exposes the command bus.

Run from the `apps/micropolis/` package directory after `pnpm install` at the repo root.

```bash
cd apps/micropolis

# City information and analysis (paths relative to this directory)
pnpm run micropolis -- city info ../../content/micropolis/cities/scenario_tokyo.cty
pnpm run micropolis -- city analyze ../../content/micropolis/cities/scenario_boston.cty
pnpm run micropolis -- city analyze --format json ../../content/micropolis/cities/radial.cty

# Visualize as ASCII, emoji, or monospace
pnpm run micropolis -- visualize ascii --row 20 --col 30 --width 30 --height 15 ../../content/micropolis/cities/scenario_tokyo.cty
pnpm run micropolis -- visualize emoji ../../content/micropolis/cities/radial.cty

# Edit city metadata
pnpm run micropolis -- city edit city.cty --funds 50000 --tax 9 --year 1960

# Patch scenario files with the values the engine injects at runtime
pnpm run micropolis -- city patch-scenario ../../content/micropolis/cities/scenario_tokyo.cty --dry-run

# Export to JSON (with optional tile map data)
pnpm run micropolis -- city export --format json --include-map city.cty

# Pipe from stdin
cat city.cty | pnpm run micropolis -- city info -
```

Full test suite and command reference: [documentation/notes/micropolis-js-tests.md](documentation/notes/micropolis-js-tests.md)

## Building

### Prerequisites

You need:

- Node.js 20+ and [pnpm](https://pnpm.io/installation) (this repo uses `pnpm` at the root; enable Corepack with `corepack enable` if you use the version pinned in the root `package.json`).
- Git.
- Python 3.
- GNU Make.
- Emscripten SDK (`emcc`, `em++`, `emar`) for rebuilding the C++ engine to WebAssembly.

On macOS, install the basic native tools first:

```bash
xcode-select --install
```

### Install Emscripten SDK

The engine build uses Emscripten/Embind. If `emcc --version` does not work, install `emsdk`:

```bash
# Pick a parent directory for developer tools.
mkdir -p ~/Developer
cd ~/Developer

git clone https://github.com/emscripten-core/emsdk.git
cd emsdk
./emsdk install latest
./emsdk activate latest

# Activate for the current shell.
source ./emsdk_env.sh
emcc --version
```

To make Emscripten available in future shells, add this to your shell startup file:

```bash
source ~/Developer/emsdk/emsdk_env.sh
```

If you prefer not to auto-activate it in every shell, run that `source` command only before rebuilding the engine.

On macOS with Homebrew, this also works:

```bash
brew install emscripten
emcc --version
```

### WASM Engine

The engine is a **pnpm workspace package** (`@micropolis/engine-wasm` in `packages/micropolis-engine/`). It is still built with **GNU make** and **Emscripten** (no CMake). A normal **`pnpm --filter micropolis run build`** runs **`prebuild`**, which invokes **`pnpm --filter @micropolis/engine-wasm run build`** → **`make install`** in that directory.

To rebuild the engine only:

```bash
cd packages/micropolis-engine
make clean install
```

Or from the repo root:

```bash
pnpm --filter @micropolis/engine-wasm run build
```

`make install` builds the C++ engine and copies these generated artifacts into `apps/micropolis/src/lib/`:

```text
micropolisengine.js
micropolisengine.wasm
micropolisengine.data
```

The checked-in makefile builds the engine for browser, worker, and Node environments:

```text
-s 'ENVIRONMENT=web,worker,node'
```

Node support is required for `pnpm --filter micropolis run micropolis -- sim ...` (or `cd apps/micropolis && pnpm run micropolis -- sim ...`).

### SvelteKit App

From the repository root (monorepo):

```bash
pnpm install
pnpm --filter micropolis dev    # Development server
pnpm --filter micropolis build  # Production build
```

The Vite config copies `micropolisengine.wasm` and `micropolisengine.data` from `src/lib/` into the app build output so the browser can load them.

### CLI Tool

```bash
cd apps/micropolis   # or from repo root: pnpm --filter micropolis run micropolis -- ...
pnpm run micropolis -- --help
pnpm run micropolis -- about --format yaml
pnpm run micropolis -- api --format yaml
```

The CLI is the main terminal surface for city files, visualization, headless WASM simulation, and command-bus operations. It supports text output where useful and structured `json`, `yaml`, and `csv` formats where appropriate.

After rebuilding the engine with Emscripten:

```bash
cd apps/micropolis
pnpm run micropolis -- sim info --format yaml
pnpm run micropolis -- sim smoke --ticks 10 --format yaml
```

The `sim` branch loads the Emscripten/Embind WASM module in Node, instantiates `Micropolis`, loads a bundled city from the engine data package, runs ticks, and prints structured state.

### Quick Full Setup

From a fresh clone:

```bash
# 1. Activate Emscripten.
source ~/Developer/emsdk/emsdk_env.sh

# 2. Install monorepo dependencies.
pnpm install

# 3. Build the C++/WASM engine (requires Emscripten on PATH).
pnpm --filter @micropolis/engine-wasm run build

# 4. Verify CLI, WASM simulator, and web app (skip step 3 if artifacts are already in apps/micropolis/src/lib/).
pnpm --filter micropolis run micropolis -- city info ../../content/micropolis/cities/haight.cty
pnpm --filter micropolis run micropolis -- sim smoke --ticks 1
pnpm --filter micropolis dev
```

## Credits

This fork would not exist without the work the upstream project has already done:

- **[SimHacker/MicropolisCore](https://github.com/SimHacker/MicropolisCore)** -- the WASM engine, SvelteKit scaffolding, and tooling this repo was cloned from and builds on top of. Also runs the live deployment at [micropolisweb.com](https://micropolisweb.com), which is **not** this fork.
- **[SimHacker/micropolis](https://github.com/SimHacker/micropolis)** -- the full original Micropolis source MicropolisCore itself was extracted from.
- **Don Hopkins** -- ported the original SimCity to Unix, built the original multiplayer SimCityNet, and got Electronic Arts to release the source under GPL-3 for OLPC in 2008. Still maintains the projects above.
- **Will Wright** -- designed and wrote the original SimCity at Maxis.
- **[Micropolis GmbH](https://www.micropolis.com)** -- granted the [Micropolis Public Name License](MicropolisPublicNameLicense.md) that lets this project use the "Micropolis" name.

## License

- **Code:** [GPL-3.0](LICENSE) ([notice](MicropolisGPLLicenseNotice.md))
- **Name:** [Micropolis Public Name License](MicropolisPublicNameLicense.md) -- "Micropolis" is a registered trademark of [Micropolis GmbH](https://www.micropolis.com) and is licensed as a courtesy of the owner.

Micropolis is based on the original SimCity from Electronic Arts / Maxis, designed and written by Will Wright, and ported to Unix by Don Hopkins.
