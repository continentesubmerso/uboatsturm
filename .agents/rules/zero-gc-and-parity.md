---
trigger: glob
globs: "src/game/**/*.ts,server/**/*.mjs,src/server/**/*.ts"
---

# Zero-GC & Three-Mode Parity

## 1. Zero-GC in Hot Loops
- Ban `new`, array/object literals (`[]`, `{}`), `.map()`, `.filter()`, `.forEach()`, spread (`...`), and per-frame closures inside update, simulation, physics, AI, or render loops.
- Use pre-allocated fixed pools:
  - Encounters: `MAX_FREIGHTERS = 16`, `MAX_CORVETTES = 8`, `MAX_CATALINAS = 3` (`16F / 8C / 3A`)
  - Remote submarines: fixed pool of 4 `RemoteSubmarine3D`
  - Particles/VFX: `Effects3D` pools
- Reuse mutable structs and `ArrayBuffer`/`DataView` buffers via `NetWriter`/`NetReader`.

## 2. SP ↔ Player Host ↔ Dedicated Headless Host Parity
- All gameplay rules must live in shared pure modules (`sharedConstants.ts`, `MultiplayerRules.ts`, `EncounterProgressionRules.ts`, `TheaterConfig.ts`, `NorthAtlanticTheater.ts`, `RoomLogic.ts`):
  - Hull physics, damage (`SubmarineDamageModel`, `CombatAndAudioBridge`), and `PROPULSION_MATRIX`
  - Exponential encounter progression, spawns `> 1300 m` from all players, West → East convoys (`CONVOY_EAST_EXIT_X = 3850`), and threat tracking paths
  - Cooldowns and unlocks (e.g., `CATALINA_UNLOCK_CORVETTES_SPAWNED = 2`, Catalina global post-kill cooldown `300–540 s`)
- Never create MP-only parallel gameplay forks. Changing a rule in one mode requires updating and validating parity across Singleplayer, Player Host, and `server/headlessHost*.mjs`.

## 3. Client Bundle Isolation
- Pure shared modules listed in `tsconfig.server.json` must never import Phaser, DOM APIs, Node built-ins, or `ws`.
- `src/main.ts` and `src/game/**` must never import `src/server/**`, `server/**`, or `ws`.
