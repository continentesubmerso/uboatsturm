# UBOAT Sturm

![UBOAT Sturm](public/assets/uboat.svg)

**[▶ Play in Browser on itch.io](https://continentesubmerso.itch.io/uboat-sturm)** *(Free · HTML5 · Mobile Landscape & Desktop)*

A free, low-poly 3D arcade-tactical submarine game putting you in command of a **Type VIIC** submarine during the Battle of the Atlantic. Designed **mobile-first for landscape multi-touch play** (also playable on desktop browsers with mouse and keyboard). Built with **TypeScript** and **Phaser 4**, featuring a **custom WebGL 3D engine** (procedurally generated *low-poly flat-shaded* geometry) and **procedural audio** via the Web Audio API — with no external 3D libraries, no ads, no trackers, and no proprietary assets.

---

## Play Online

Launch directly in your browser with zero downloads:

* **itch.io:** https://continentesubmerso.itch.io/uboat-sturm
* **Status:** In development — feedback and bug reports are very welcome!
* **Tip for mobile:** Rotate your device to landscape and launch in fullscreen for the best touch layout.

---

## Key Mechanics

### 1. Three Fixed Depth States (`0m`, `15m`, `50m`)
* **`0m` — Surface (`SURFACE`)**: **Diesel** propulsion (recharges batteries), 360° lookouts active, deck artillery enabled, and manual bow torpedo launches.
* **`15m` — Periscope (`PERISCOPE`)**: **Electric** propulsion (drains battery), telescopic periscope raised, automatic **TDC** lock (`2.4s`) with dynamic target priority (nearest live corvette before freighters within `1,500 m`), and 3D torpedo intercept guides. Leaves a visible surface wake at `HF` and `AK` speeds.
* **`50m` — Deep (`DEEP`)**: stealth evasion mode with weapons and TDC disabled, tracking contacts acoustically via the **GHG Hydrophone** (with a stern blind sector between `160°` and `200°` relative to the bow). Reaching `0%` battery triggers an emergency surface until recharging to `20%` on the surface.

### 2. Weapons and 1st-Person Cameras (Mobile & Desktop)
* **Torpedoes (`4` bow tubes, `14` total torpedoes)**: guided by the TDC intercept solution at `15m` or fired manually on the surface.
* **88mm SK C/35 Deck Gun (`40` rounds)**: dedicated 1st-person camera (**`88 Cam`**) with visible barrel and recoil, unified 2-axis joystick (bearing and range), and an optical rangefinder integrated into the reticle (requires at least 1 active lookout; displays `---m` when blind).
* **2 cm FlaK C/30 Anti-Aircraft Gun (`240` rounds in `20`-round magazines)**: mounted on the *Wintergarten* with its own camera (**`20mm Cam`**), ring AA sight, ballistic range calculation, and continuous burst fire to suppress or shoot down **PBY Catalina** patrols.

### 3. External Deck Crew (`2+2+2`) & Engine Telegraph
* **6 active deck combat stations**: 2 bridge lookouts, 2 gunners on the 88mm, and 2 gunners on the 20mm FlaK.
* Combat casualties directly affect sighting range, rangefinder readouts, gun traverse speed, and reload times. Ordering a dive (`15m`, `50m`, or *Crash Dive*) sends the crew down the upper conning tower hatch before submerging.
* **5-stage engine telegraph**: balance speed, wake, and battery drain across `AK`, `HF`, `KF`, `STOPP`, and `ZURÜCK`.

### 4. Continuous North Atlantic Map & Escalating Threats
Seamless `3,024 m` West–East navigation with no loading screens:
* **US Coast (West)**: North–South merchant convoys with occasional escorts and air patrols.
* **Mid-Atlantic Gap (Center)**: open ocean with solo merchants or East–West pairs.
* **English Channel / Bay of Biscay & Lorient (East)**: southern British cliffs (RAF Catalina patrol origin), Flower-class corvette ASW blockade along the French coast, and the **Keroman Bunkers at Lorient** — a safe harbor zone with a dock for structural repairs, battery recharge, ammo resupply, and full crew replacement.
* **Escalating Difficulty & Damage States**: enemy escorts and Catalina patrols intensify as you sink convoys. Freighters, corvettes, and Catalinas show visible damage states (smoke, fire, reduced speed, listing/wobble, and destruction effects).

### 5. War Diary (*Kriegstagebuch*)
Every engagement and tonnage milestone (GRT) is logged in the in-game **War Diary** (`L`), persisted locally in browser `localStorage` with career rank progression and patrol bonuses upon docking at Lorient.

---

## Controls

Designed for **multi-touch in landscape mode** (propulsion and depth on the left; weapons and rudder on the right), with full **mouse and keyboard** support:

| Action | Touch Interface (Mobile HUD) | Keyboard / Mouse (Desktop) |
| :--- | :--- | :--- |
| **Engine Telegraph** (`AK`, `HF`, `KF`, `STOPP`, `ZURÜCK`) | Vertical **TELEGRAPH** lever (bottom left) | `W` / `S` (3rd person) |
| **Rudder** (`-35°` to `+35°`) | Horizontal **RUDDER** lever (bottom right) | `A` / `D` (3rd person) |
| **Depth** (`0m`, `15m`, `50m`) | Vertical **DEPTH** selector | `1`, `2`, `3` or `Q` / `E` |
| **Emergency Dive (*Crash Dive*)** | **CRASH DIVE** button | `C` (or `E` twice) |
| **Fire Torpedo** | **TORPEDO [SPC]** button | `Space` (3rd person) |
| **Gunner Cameras (`88 Cam` / `20mm Cam`)** | **88 CAM** & **20MM** buttons (3rd person) / **3RD CAM** (1st person) | HUD buttons / `Esc` to exit |
| **Aim & Fire (`88 Cam` / `20mm Cam`)** | 2-axis joystick (right thumb) + fire/burst button (left thumb) | `A`/`D` (traverse), `W`/`S` (range/elevation), `F` or `Space` (fire / continuous burst) |
| **War Diary (*Kriegstagebuch*)** | HUD logbook trigger *(when available)* | `L` |
| **Help / Pause, Fullscreen & Audio** | **[H]**, **Fullscreen**, and **[M]** buttons (top right) | `H` (help/pause), `M` (mute/unmute) |

---

## Feedback & Bug Reports

If you play the build on [itch.io](https://continentesubmerso.itch.io/uboat-sturm), please share feedback in the itch.io comments or open an issue on [GitHub Issues](https://github.com/continentesubmerso/uboatsturm/issues). Especially helpful:

1. How comfortable are the **mobile touch controls** — particularly the **88mm / 20mm 2-axis joysticks** in landscape?
2. Does the **difficulty escalation** (corvettes and Catalinas after sinking convoys) feel fair?
3. Are your **first few minutes** clear without reading external docs?
4. Your **device model, browser, and screen resolution** if you spot layout cutoffs, audio hiccups, or frame drops.

---

## Architecture & Tech Stack

* **Engine & Build**: [Phaser 4](https://github.com/phaserjs/phaser) (`^4.2.1`), [TypeScript](https://www.typescriptlang.org/) (`~5.7.2`, `strict` mode), and [Vite](https://vitejs.dev/) (`^6.3.1`).
* **Native 3D Engine (`src/game/engine3d/`)**: WebGL rendering integrated via `Phaser.GameObjects.Extern` (`ArcadeWorld3D.ts`), hierarchical `Node3D` scene graph, custom GLSL shaders (sky dome, animated multi-ring ocean, and underwater light absorption), and dynamic camera director (`CameraController.ts`).
* **Procedural Audio (`src/game/ProceduralAudio.ts`)**: real-time Web Audio API synthesizer for the D-minor musical score, diesel/electric engines, ocean waves, ASDIC sonar, hydrophone, propellers, and gunfire.
* **Zero-GC Performance**: pre-allocated pools for particles, 88mm shells, 20mm tracers, torpedoes, and vessels, avoiding per-frame allocations to sustain smooth 60 FPS in the browser.

### Project Structure

| Path | Description |
| :--- | :--- |
| `index.html` | Host page mounting the canvas container (`#game-container`). |
| `public/assets/uboat.svg` | Vector illustration of the Type VIIC U-Boat. |
| `src/main.ts` | DOM entry point initializing the application. |
| `src/game/main.ts` | `Phaser.Game` configuration and scene registration (`[Game, HudScene]`). |
| `src/game/config/` | Centralized configuration for entity scales, cameras, controls, crew dialogue, and game balance. |
| `src/game/engine3d/` | Custom WebGL 3D engine, low-poly mesh builders, particle pools, and camera controller. |
| `src/game/entities/` | U-Boat simulation, external crew (`2+2+2`), North Atlantic map, freighters, corvettes, Catalina, and weapon systems. |
| `src/game/systems/` | Fire control (TDC), tactical sensors (360° lookouts & hydrophone), encounter/Lorient director, war diary, and combat/audio bridge. |
| `src/game/scenes/` | Parallel scenes `Game` (3D simulation/world) and `HudScene` (2D vector HUD). |
| `src/game/ui/` | Vector HUD components (levers, compass, reticles, 2-axis joystick, and overlays). |

---

## Getting Started

Requires [Node.js](https://nodejs.org/).

```bash
# 1. Install dependencies
npm install

# 2. Start local development server (http://localhost:8080)
npm run dev
# or without Vite template telemetry:
npm run dev-nolog
```

### Type Checking & Production Build

```bash
# Static TypeScript type check
./node_modules/.bin/tsc --noEmit

# Build minified production bundle in dist/
npm run build-nolog
```

To test the production bundle locally over HTTP (opening `dist/index.html` directly via `file://` blocks ES modules):

```bash
cd dist && python3 -m http.server 8080
```

---

## Development Transparency (Generative AI)

Generative AI tools assisted development under human direction (code drafting, refactoring, debugging, English UI localization, and documentation/store copy). Game design, mechanics balancing, architecture decisions, and testing were performed manually. All in-game 3D geometry, shaders, HUD graphics, and audio are generated procedurally by code at runtime; the game does not connect to any generative AI services while running.

## License

Released under the [MIT License](LICENSE).