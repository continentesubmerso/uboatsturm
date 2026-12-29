---
trigger: model_decision
description: "Use when validating gameplay, networking, or physics changes, or before closing tasks with automated MCP tests and smoke tests."
---

# QA, Validation Commands & uboat-mcp

## 1. Official Validation Commands
- Run relevant checks after changes:
  - `npm run check` (client + server typecheck + `build-nolog`)
  - `npm run build:server`
  - `npm run check:parity`
  - `npm run smoke` (E2E relay + dedicated host + bots)
- Never run `npm run dev`, `npm run dev-nolog`, or `npm run dev:local` automatically.

## 2. Headless Testing with `uboat-mcp`
- Standard flow:
  1. `list_rooms` → `create_room` or `join_room`
  2. `get_tactical_state` (default `verbose: false` to save tokens; use `verbose: true` only when debugging details)
  3. `set_helm` / `fire_weapon` / `wait_ticks` / `run_auto_patrol`
  4. `leave_room`

## 3. Final Version Sync Reminder
- When permitted by task scope, ensure `src/game/ui/VersionBadge.ts` (`GAME_VERSION`), `AGENTS.md`, and `README.md` match the numeric branch prefix (`git branch --show-current | cut -d'-' -f1`).
