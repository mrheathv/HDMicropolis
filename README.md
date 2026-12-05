# HDMicropolis

**Open source city simulation, based on the original SimCity Classic by Will Wright.**

**HDMicropolis is a fork of [SimHacker/MicropolisCore](https://github.com/SimHacker/MicropolisCore)** -- the C++ engine, WASM build, SvelteKit app, and CLI tooling all come from there (also the project behind the live demo at [micropolisweb.com](https://micropolisweb.com), which is **not** this fork). This README covers what this fork specifically changes on top of it. For the engine architecture, the full CLI reference, and detailed build/setup instructions, see [MicropolisCore's own README](https://github.com/SimHacker/MicropolisCore#readme) -- none of that is repeated here since it hasn't changed. See [Credits](#credits) for everything this project is built on.

## What this fork changes

**Visuals**
- Classic tile/sprite art upscaled 4x with xBRZ
- UI chrome restyled to the classic beveled-gray look, classic icon-art toolbar
- Experimental WebGPU tile renderer alongside the Canvas renderer

**New gameplay panels**
- City Hall (tax rate, difficulty, Auto Budget, Auto Bulldoze, Sound effects toggle)
- City Evaluation report, History Graphs window
- Zoom/heat-map overlays (population, traffic, pollution, crime, land value, growth, power)
- RCI demand bar-graph widget, Disasters menu, on-demand Budget with manual funding sliders
- A real speed control, separate from Pause

**Scenarios actually work now**
- Picking a scenario (San Francisco, Tokyo, Detroit, etc.) used to just load the map file -- no goal text, no disaster, no win/lose. Now the goal intro shows on load, the scenario's disaster (earthquake, monster, meltdown, flood, firebombing) actually fires on schedule, and a real win/lose result shows after the time limit, using the engine's own scoring.

**Sound**
- `Micropolis::makeSound()` was already called by the engine (explosions, the monster, helicopter traffic reports, ship foghorn) but the web port discarded every call. Now it plays the matching classic sound effect. Off by default; toggle in City Hall.

**Mobile**
- Touch pan/pinch-zoom, collapsible sidebar menu

**Bug fixes**
- The train and airplane sprites both rendered 1.5-2.5 tiles off their actual position, worst at corners/turns -- re-derived the correct offsets against the engine's own position fields
- The airplane also faced 45 degrees off from the direction it was actually flying
- The Query tool showed raw internal index numbers ("Pollution: 13") instead of the classic text labels ("Pollution: None")
- Several other rendering/state bugs: broken train sprite frames, disaster/vehicle sprites drawing off-screen, Zoom overlays never rendering, the pause button not stopping the JS tick loop

**Removed**
- A "skywriting" easter egg (an automatic, plane-less smoke message on population milestones) that only caused confusion -- removed rather than fixed

## Deployment

This fork deploys separately from micropolisweb.com, via Cloudflare Workers Builds (`apps/micropolis/static/wrangler.jsonc`) rather than GitHub Pages.

## Credits

This fork is built entirely on top of work the upstream project already did:

- **[SimHacker/MicropolisCore](https://github.com/SimHacker/MicropolisCore)** -- the WASM engine, SvelteKit scaffolding, and tooling this repo was cloned from and builds on top of.
- **[SimHacker/micropolis](https://github.com/SimHacker/micropolis)** -- the full original Micropolis source MicropolisCore itself was extracted from, including the older Java, Python/OLPC, and Flash/OpenLaszlo ports.
- **Don Hopkins** -- ported the original SimCity to Unix, built the original multiplayer SimCityNet, and got Electronic Arts to release the source under GPL-3 for OLPC in 2008. Still maintains the projects above.
- **Will Wright** -- designed and wrote the original SimCity at Maxis.
- **[Micropolis GmbH](https://www.micropolis.com)** -- granted the [Micropolis Public Name License](MicropolisPublicNameLicense.md) that lets this project use the "Micropolis" name.

"Micropolis" was SimCity's original working title, used instead of "SimCity" for trademark reasons; the game is based on the original SimCity from Electronic Arts / Maxis.

## License

- **Code:** [GPL-3.0](LICENSE) ([notice](MicropolisGPLLicenseNotice.md))
- **Name:** [Micropolis Public Name License](MicropolisPublicNameLicense.md) -- "Micropolis" is a registered trademark of [Micropolis GmbH](https://www.micropolis.com) and is licensed as a courtesy of the owner.
