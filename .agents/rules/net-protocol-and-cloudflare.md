---
trigger: glob
globs: "src/game/net/**,server/**,src/server/RoomLogic.ts"
---

# Binary Protocol, Relays & Cloudflare Worker

## 1. Binary Protocol (`src/game/net/protocol.ts`)
- Little-endian binary codec with a 4-byte header, `MSG_FIRE = 24 B`, and a single reused 2048 B buffer (`NetWriter`/`NetReader`).
- Enforce strict input sanitization:
  - Callsign: `CALLSIGN_RE = /^[A-Za-z0-9]{1,15}$/`
  - Room name: `<= MAX_ROOM_NAME_LEN` (`20`)
  - Room code: `ROOM_CODE_LEN = 6`

## 2. Relay & Cloudflare Worker Limits
- Applies to `server/relayServer.mjs` and `server/cloudflare/worker.mjs` (`LobbyDO` Hibernation API):
  - `MAX_CLIENT_FRAME_BYTES = 128` (and `MAX_FRAME_BYTES = 1024` for snapshot/keyframe)
  - `RATE_LIMIT_MSG_PER_SEC = 60` (close with `1008` after `RATE_LIMIT_MAX_STRIKES = 3` consecutive windows)
  - `MAX_ROOMS = 25` cap in Cloudflare Worker vs `MAX_OPEN_ROOMS = 32` in listing
  - Origin allowlist (`itch.io`, `localhost`, `EXTRA_ALLOWED_ORIGINS`)

## 3. Host Migration & Keepalive
- Deterministic host election in `RoomLogic.ts` and `NetworkSyncSystem.ts`.
- Clients send `MSG_PING` every 5 s; a host silent for `HOST_STALE_MS = 5000` ms without `MSG_SUB_STATE` loses host (`MSG_HOST_TRANSFER` reason 1).
- Relays forward `MSG_WORLD_SNAPSHOT` / `MSG_WORLD_KEYFRAME` only from the active host.

## 4. Mandatory Sync Checklist
- Any edit to `protocol.ts` or `sharedConstants.ts` requires:
  1. Checking and updating mirrored constants in `server/relayServer.mjs`, `server/cloudflare/worker.mjs`, `server/headlessHost.mjs`, and `server/headlessHostCodec.mjs`.
  2. Running `npm run build:server && npm run check:parity`.
