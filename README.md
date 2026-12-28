# UBOAT Sturm — v0.6.39

![UBOAT Sturm](public/assets/uboat.svg)

A free, low-poly 3D arcade-tactical game that puts you in command of a **Type VIIC** U-boat during the Battle of the Atlantic. Built with **TypeScript** and **Phaser 4**, with a custom WebGL 3D engine and procedural audio (Web Audio API). **Zero-asset**: no external geometry, sprites or audio, no ads, no trackers. Playable on desktop and on mobile in landscape.

## Play Online

Launch directly in your browser with zero downloads:

- **itch.io:** https://continentesubmerso.itch.io/uboat-sturm
- **Status:** In development — feedback and bug reports are very welcome!
- **Tip for mobile:** Rotate your device to landscape and launch in fullscreen for the best touch layout.

## Key Features

### Singleplayer
- **3 fixed depths**: `0m` (surface), `15m` (periscope) and `50m` (deep/stealth).
- **5-stage telegraph**: `ZURÜCK`, `STOPP`, `KF`, `HF`, `AK` (diesel on the surface, electric submerged).
- **Weapons**: `88mm` deck gun, `20mm FlaK` anti-aircraft gun and torpedoes (automatic TDC at `15m`).
- **Sensors**: 360° lookouts, periscope and **GHG hydrophone**.
- **Crew** with dialogue, casualties and replacements.
- **World**: freighter convoys, Flower-class corvettes, Catalina air patrols and repair/resupply at the **Lorient** base; patrol logbook.

### Multiplayer (up to 5 players)
- Rooms over **WebSocket**: relay on **Cloudflare Workers/Durable Objects** or a local Node relay.
- **Player Host** and **Headless Dedicated Server** modes.
- **Turmzeichen** (8 conning-tower emblems) and callsigns.
- Visual sync of foam, wake, smoke, fires and damage-induced listing; full-hull collision.
- **Friendly fire** with a **renegade/hunted** system.

## Running Locally

Requires Node.js and npm.

```bash
npm install
npm run dev-nolog     # Vite dev server (port 5173)
npm run build-nolog   # production build into dist/
npx tsc --noEmit      # client type check
npx tsc -p tsconfig.server.json --noEmit   # server/MCP type check
```

`npm run dev` and `npm run build` are equivalent to `dev-nolog` and `build-nolog` (`log.js` is opt-in).

### Local multiplayer relay
```bash
node server/relayServer.mjs        # ws://localhost:8080/ws (set env PORT to change)
```
The client uses `ws://localhost:8080/ws` by default; set `VITE_RELAY_URL` to use another relay.

### Full local multiplayer environment
```bash
npm run build:server               # required once before running relay/headless
npm run dev:local                  # starts relay + headless dedicated host + Vite client
```
Main flags: `--room "<name>"` (default `"Local Test"`), `--private`, `--token <token>`, `--no-headless` (relay + client only), `--no-client` (relay + headless only). Environment: `RELAY_PORT`, `RELAY_DEDICATED_TOKEN`.

### Cloudflare relay
```bash
npm run cf:dev       # wrangler dev -c server/cloudflare/wrangler.toml
npm run cf:deploy    # wrangler deploy -c server/cloudflare/wrangler.toml
```

## Headless Dedicated Server and `uboat-mcp`

**Dedicated host** (`server/headlessHost.mjs`, no browser/Phaser/audio, 30 Hz loop, does not take a player slot):
```bash
node server/headlessHost.mjs --relay ws://localhost:8080/ws --room "Biscay 24h" [--private] [--token <token>]
```
Environment variables: `VITE_RELAY_URL` (default relay), `RELAY_DEDICATED_TOKEN` (token, also read by the relay).

**`uboat-mcp` MCP server** (stdio, JSON-RPC) with a headless bot for automated testing/QA:
```bash
npm run build:server && npm run mcp:uboat   # optional: -- --relay ws://host:port/ws or env UBOAT_RELAY_URL
```
Tools: `list_rooms`, `create_room`, `join_room`, `leave_room`, `get_tactical_state`, `set_helm`, `fire_weapon`, `wait_ticks`, `run_auto_patrol`. To use it with `antigravity-cli`, register it as a stdio MCP server running `node dist/server/server/mcp/uboatMcpServer.js` (from the repository root, after `npm run build:server`).

## References

- [`AGENTS.md`](AGENTS.md) — architecture, invariants, protocol and rules for AI agents.
- [`LICENSE`](LICENSE) — MIT license.
