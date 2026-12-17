# UBOAT Sturm

![UBOAT Sturm](public/assets/uboat.svg)

A tactical naval arcade game in 3rd and 1st person, putting you in command of a **Type VIIC** submarine during the Battle of the Atlantic. Built with **TypeScript** and **Phaser 4**, featuring a **custom WebGL 3D engine** (procedurally generated *low-poly flat-shaded* geometry) and **100% procedural audio** via Web Audio API — with no external 3D libraries and no proprietary assets.

---

## Key Mechanics

### 1. Three Fixed Depth States (`0m`, `15m`, `50m`)
* **`0m` — Surface (`SURFACE`)**: **Diesel** propulsion (recharges batteries), 360° lookouts active, deck artillery enabled, and manual bow torpedo launches.
* **`15m` — Periscope (`PERISCOPE`)**: **Electric** propulsion (drains battery), telescopic periscope raised, automatic **TDC** lock (`2.4s`) with dynamic target priority (nearest live corvette before freighters), and torpedo intercept solution. Leaves a visible surface wake at `HF` and `AK` speeds.
* **`50m` — Deep (`DEEP`)**: stealth evasion mode with weapons disabled and acoustic tracking via the **GHG Hydrophone** (with a stern blind sector between `160°` and `200°` relative to the bow). Depleted battery triggers an automatic emergency surface until reaching `20%` on the surface.

### 2. Weapons and 1st-Person Cameras (Desktop & Mobile)
* **Torpedoes (`4` bow tubes, `14` total torpedoes)**: guided by the TDC quadratic intercept solution at `15m` or fired manually on the surface.
* **88mm SK C/35 Deck Gun (`40` rounds)**: dedicated 1st-person camera (**`88 Cam`**) with visible barrel and physical recoil, unified 2-axis thumbstick (bearing and range) designed for mobile touch, and an optical rangefinder integrated into the reticle (requires at least 1 active lookout).
* **2 cm FlaK C/30 Anti-Aircraft Gun (`240` rounds in `20`-round magazines)**: mounted on the *Wintergarten* with its own camera (**`20mm Cam`**), ring AA sight, directional search indicator, and continuous burst trigger to suppress or shoot down **PBY Catalina** patrols.

### 3. External Deck Crew (`2+2+2`)
* **6 active deck combat stations**: 2 bridge lookouts, 2 gunners on the 88mm, and 2 gunners on the 20mm FlaK.
* Combat casualties directly affect sighting range, rangefinder distance readouts, gun traverse speed, and reload times. When ordering a dive (`15m`, `50m`, or *Crash Dive*), the crew climbs down through the upper conning tower hatch before submerging.

### 4. Continuous North Atlantic Map
Seamless `3,024 m` West–East navigation with no loading screens:
* **US Coast (West)**: North–South merchant convoys with occasional escorts and air patrols.
* **Mid-Atlantic Gap (Center)**: open ocean with solo merchants or East–West pairs.
* **English Channel / Bay of Biscay & Lorient (East)**: southern British cliffs (RAF Catalina patrol origin), Flower-class corvette ASW blockade along the French coast, and the **Keroman Bunkers at Lorient** — a safe harbor zone with a dock for structural repairs, battery recharge, ammo resupply, and full crew replacement.

---

## Controls

The game supports **keyboard/mouse** and **multi-touch** in landscape mode (propulsion and depth on the left; weapons and rudder on the right):

| Action | Keyboard / Mouse | Touch Interface (HUD) |
| :--- | :--- | :--- |
| **Engine Telegraph** (`AK`, `HF`, `KF`, `STOPP`, `ZURÜCK`) | `W` / `S` (3rd person) | Vertical **TELEGRAPH** lever (bottom left) |
| **Rudder** (`-35°` to `+35°`) | `A` / `D` (3rd person) | Horizontal **RUDDER** lever (bottom right) |
| **Depth** (`0m`, `15m`, `50m`) | `1`, `2`, `3` or `Q` / `E` | Vertical **DEPTH** selector |
| **Emergency Dive (*Crash Dive*)** | `C` (or `E` twice) | **CRASH DIVE** button |
| **Fire Torpedo** | `Space` (3rd person) | **TORPEDO [SPC]** button |
| **Gunner Cameras (`88 Cam` / `20mm Cam`)** | HUD buttons / `Esc` to exit | **88 CAM** & **20MM** buttons (3rd person) / **3RD CAM** (1st person) |
| **Aim & Fire (`88 Cam` / `20mm Cam`)** | `A`/`D` (traverse), `W`/`S` (range/elevation), `Space` (fire) | 2-axis joystick (right thumb) + fire/burst button (left thumb) |
| **Help / Pause & Audio** | `H` (help/pause), `M` (mute) | **[H]**, **Fullscreen**, and **[M]** buttons (top right) |

---

## Architecture & Tech Stack

* **Engine & Build**: [Phaser 4](https://github.com/phaserjs/phaser) (`^4.2.1`), [TypeScript](https://www.typescriptlang.org/) (`~5.7.2`, `strict` mode), and [Vite](https://vitejs.dev/) (`^6.3.1`).
* **Native 3D Engine (`src/game/engine3d/`)**: WebGL rendering integrated via `Phaser.GameObjects.Extern` (`ArcadeWorld3D.ts`), hierarchical `Node3D` scene graph, custom GLSL shaders (sky dome, animated multi-ring ocean, and underwater light absorption), and dynamic camera director (`CameraController.ts`).
* **Procedural Audio (`src/game/ProceduralAudio.ts`)**: real-time Web Audio API synthesizer for the D-minor musical score, diesel/electric engines, ocean waves, ASDIC sonar, hydrophone, propellers, and gunfire.
* **Zero-GC Performance**: pre-allocated pools for particles, 88mm shells, 20mm tracers, torpedoes, and vessels, avoiding per-frame allocations to sustain 60 FPS in the browser.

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

---
