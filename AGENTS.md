# AGENTS.md — UBOAT Sturm (v0.3.15)

Guia operacional para agentes de IA, baseado no código real do repositório. A versão do jogo vive em `GAME_VERSION` (`src/game/ui/VersionBadge.ts`) = `0.3.15`. (O `package.json` ainda declara `name: template-vite-ts`, `version: 1.4.0` — herança do template Phaser; não é a versão do jogo.)

## 1. Visão Geral

Jogo tático naval arcade em 3ª pessoa: U-Boot Tipo VIIC na Batalha do Atlântico, singleplayer e multiplayer (até 5 jogadores).

- **TypeScript (`~5.7.2`, estrito) + Vite (`^6`) + Phaser 4 (`^4.2.1`)**. Duas cenas simultâneas: `Game` (mundo 3D/simulação) e `HudScene` (HUD 2D vetorial). Terser + chunk `phaser` no build de produção.
- **Motor 3D próprio** via `Phaser.GameObjects.Extern` (`ArcadeWorld3D.ts`, shaders `SKY_MESH`, `OCEAN`, `MESH`), grafo `Node3D`, geometria low-poly flat-shaded 100% procedural.
- **Áudio 100% procedural** (`ProceduralAudio.ts`, Web Audio API). Zero assets externos de modelo/áudio/sprite.
- **Rede**: WebSocket binário. Relay local Node (`server/relayServer.mjs`), relay Cloudflare Workers + Durable Objects (`server/cloudflare/`), host dedicado headless (`server/headlessHost.mjs`) e servidor MCP `uboat-mcp` (`src/server/mcp/`) com bot headless.

## 2. Invariantes Críticos (não violar)

1. **Zero-GC no loop principal**: pools fixos pré-alocados, `ArrayBuffer`/`DataView` reutilizados (`NetWriter`/`NetReader`), structs/buffers pré-alocados, sem `new`/arrays/closures por frame.
2. **Paridade total de netcode**: Player Host (cliente) e Host Dedicado Headless devem aplicar as mesmas regras de validação, dano, spawn e IA (pools, snapshots, `MSG_FIRE`, `MSG_HIT`, `MSG_STATE_EVENT`). Mudou regra num lado → refletir no outro. Nota: `server/headlessHost.mjs` é um script `.mjs` autônomo (não importa módulos de `src/`); constantes e regras duplicadas ali precisam ser mantidas em sincronia manualmente com `src/game/net/protocol.ts`, `MultiplayerRules.ts` e `balanceConfig.ts`.
3. **Reaproveitamento do Singleplayer**: dano (`SubmarineDamageModel`, `CombatAndAudioBridge`), física longitudinal de casco, `PROPULSION_MATRIX` e `Effects3D` são compartilhados entre SP e MP. Não criar versões paralelas para MP.
4. **Isolamento do bundle do cliente**: código de servidor/Node/MCP (`src/server/**`, `server/**`, `ws`) nunca é importado por `src/main.ts`/`src/game/**` exceto módulos puros (`protocol.ts`, `MultiplayerRules.ts`, `MathUtil.ts`, `WaveField.ts`, `AtlanticGeography.ts`, `RoomLogic.ts`), que são compartilhados e listados em `tsconfig.server.json`. Módulos puros não podem importar Phaser/DOM.
5. **60 FPS em mobile (paisagem)**: poda hierárquica (`maxDrawDist`, `cullRadius`), subárvores estáticas congeladas (`freezeStaticSubtree`), céu/nuvens desligados abaixo da superfície.
6. **Zero-asset externo e MIT**: geometria, HUD (`Graphics` + `monospace`), áudio e emblemas procedurais.

### Regras de gameplay estáveis
- `FIXED_DEPTHS = [0, 15, 50]`: `SURFACE` (diesel, vigias 360°, 88mm SK C/35, 20mm FlaK, torpedos manuais sem guias), `PERISCOPE` (elétrico, TDC automático, guias de torpedo, armas de convés off), `DEEP` (elétrico, furtivo, Hidrofone GHG com zona cega traseira `160°–200°`, emersão forçada com bateria `0%`, `Crash Dive` em `C`/`E+E`).
- Telégrafo (`PropulsionMatrix.ts`): `ZURUCK`, `STOPP`, `KF` (inicial), `HF`, `AK`; `PROPULSION_MATRIX[DepthState][ThrottleStage]` centraliza velocidade, bateria, fumaça, esteira, detecção e hidrofone.
- Tripulação `2+2+2` (vigias, 88mm, 20mm) em `DeckCrewSystem`; falas em `crewDialogueConfig.ts`.
- Mapa contínuo (`NorthAtlanticMap3D.ts`): `x ∈ ±1512`, `z ∈ ±1058.4`; zonas `US_COAST`, `MID_ATLANTIC` (spawn SP `0,0`), `BISCAY_CHANNEL`, `LORIENT_HARBOR` (Keroman, reparo/reabastecimento).

## 3. Mapa da Codebase

Raiz: `index.html`, `package.json`, `tsconfig.json` (cliente), `tsconfig.server.json` (módulos puros + MCP → `dist/server`), `vite/config.dev.mjs`, `vite/config.prod.mjs`, `log.js` (telemetria dos scripts `dev`/`build`), `public/` (`style.css`, `assets/uboat.svg`), `LICENSE`.

### `src/` (cliente)
- `main.ts` bootstrap; `game/main.ts` instancia `Phaser.Game` (`[Game, HudScene]`).
- `game/GameTypes.ts` contratos mundo↔HUD (`CombatStatus`, `SubmarineControllable`, `SUB_FLAG_*`…); `game/PropulsionMatrix.ts`; `game/ProceduralAudio.ts`.
- `game/core/`: `MathUtil.ts` (puro), `IAudioSink.ts` (saída de áudio injetável).
- `game/config/`: `balanceConfig.ts` (simulação, armas, tripulação, Lorient, `multiplayer`), `cameraConfig.ts`, `controlsConfig.ts`, `entityScaleConfig.ts`, `crewDialogueConfig.ts`, `emblemConfig.ts` (8 *Turmzeichen*).
- `game/engine3d/`: `ArcadeWorld3D.ts` (WebGL, `implements IWorld3D`), `Node3D.ts`, `IWorld3D.ts`, `HeadlessWorld3D.ts`, `WaveField.ts` (ondas puras), `CameraController.ts`, `Geometry3D.ts`, `Effects3D.ts` (partículas em pools).
- `game/net/`: `protocol.ts` (codec binário, `MSG_*`, sanitização), `NetSession.ts` (cliente WS singleton), `SessionContext.ts` (modo SINGLE/MULTI, slot, callsign, emblema), `MultiplayerRules.ts` (spawn slots, hull circles, constantes de FF/Catalina; puro).
- `game/entities/`: `Submarine3D.ts` (fachada), `SubmarineDamageModel.ts`, `SubmarineMeshBuilder.ts`, `SubmarineNetState.ts` (`packLocalSubState`/`applyRemoteSubState`), `RemoteSubmarine3D.ts`, `DeckCrewSystem.ts`, `DeckCrewVisualProxy.ts`, `DeckGunSystem.ts` (88mm), `FlakGunSystem.ts` (20mm), `TorpedoSystem.ts`, `TargetShip3D.ts`, `Corvette3D.ts`, `Catalina3D.ts`, `NorthAtlanticMap3D.ts`, `AtlanticGeography.ts` (puro), `Submarine.ts` (protótipo 2D legado, não usado).
- `game/systems/`: `AtlanticEncounterDirector.ts` (pools navais/aéreo, spawns, Lorient), `EncounterNetCodec.ts` (snapshot/keyframe), `NetworkSyncSystem.ts`, `FireControlSystem.ts`, `TacticalSensorsSystem.ts`, `CombatAndAudioBridge.ts`, `CombatStatusAssembler.ts`, `PatrolLogbookSystem.ts`, `LorientServiceSystem.ts`, `PlayerAnchorRegistry.ts`, `OrbitCameraController.ts`.
- `game/scenes/`: `Game.ts`, `HudScene.ts`.
- `game/ui/`: HUD vetorial — `MainMenuOverlay`, `MultiplayerLobbyOverlay`, `CallsignInput`, `RemoteCallsignLabels`, `CrewDialogueRouter`, `StatusPanels`, `CompassBar`, `DepthLever`, `RudderLever`, `ThrottleLever`, `GunCrankControl`, `GunnerOverlay`, `FireTorpedoButton`, `HelpOverlay`, `HelpButton`, `GameOverOverlay`, `LogbookOverlay`, `MuteButton`, `FullscreenButton`, `VersionBadge` (`GAME_VERSION`).

### `src/server/` (Node, compilado por `tsconfig.server.json`)
- `RoomLogic.ts`: `RelayHub` (códigos de sala, validação, limite de 5, eleição determinística de host).
- `mcp/BotClient.ts`: bot headless (`role = 0`) sobre `ws` + codec de `protocol.ts`.
- `mcp/uboatMcpServer.ts`: servidor MCP `stdio` (JSON-RPC 2.0), nome `uboat-mcp`; tools: `list_rooms`, `create_room`, `join_room`, `leave_room`, `get_tactical_state`, `set_helm`, `fire_weapon`, `wait_ticks`, `run_auto_patrol`. Relay via `--relay` ou env `UBOAT_RELAY_URL` (padrão `ws://localhost:8080/ws`).

### `server/` (scripts `.mjs`, fora do bundle)
- `relayServer.mjs`: relay WS Node (porta `PORT`, padrão `8080`, rota `/ws`, `GET /rooms`; env `RELAY_DEDICATED_TOKEN`). Requer `ws`.
- `headlessHost.mjs`: host dedicado (`role = 1`, slot `0xFF`, 30 Hz). Args: `--relay`, `--room`, `--private` (padrão público), `--token`; envs `VITE_RELAY_URL`, `RELAY_DEDICATED_TOKEN`.
- `cloudflare/worker.mjs` + `wrangler.toml`: relay em Workers/Durable Objects (`LobbyDO`; `cf:dev`, `cf:deploy`). Allowlist de Origin (itch.io, localhost, `EXTRA_ALLOWED_ORIGINS`), frames ≤128 B (≤1024 B snapshot/keyframe), rate limit 60 msg/s por socket (close 1008 após 3 janelas seguidas), teto de 25 salas; estado em memória (Hibernation API).

## 4. Multiplayer e Protocolo

- **Papéis**: `PLAYER` (`role = 0`; um deles é Player Host autoritativo sobre IA/mundo, os demais clients em *replica mode*) e `DEDICATED` (`role = 1`, `senderSlot = 0xFF`, não ocupa vagas; autenticado por `RELAY_DEDICATED_TOKEN` se definido). `MULTIPLAYER_MAX_PLAYERS = 5`. Host Migration determinística em `RoomLogic.ts` / `NetworkSyncSystem.ts`. Host que fica 5 s sem `SUB_STATE` (ex.: aba em segundo plano) perde o host para um jogador ativo (`MSG_HOST_TRANSFER` reason 1); relays só repassam snapshot/keyframe do host atual; clientes enviam `MSG_PING` a cada 5 s (keepalive).
- **Mensagens** (`protocol.ts`): `MSG_HELLO 0x01`, `ROOM_LIST_SUBSCRIBE 0x02`, `ROOM_LIST 0x03`, `CREATE_ROOM 0x04`, `JOIN 0x05`, `JOIN_ACK 0x06`, `PLAYER_META 0x07` (callsign, emblema), `LEAVE 0x08`, `SUB_STATE 0x10`, `WORLD_SNAPSHOT 0x11`, `WORLD_KEYFRAME 0x12`, `FIRE 0x20`, `HIT 0x21`, `STATE_EVENT 0x22`, `HOST_TRANSFER 0x30`, `PING 0x31`. Header de 4 bytes; `MSG_FIRE` = 24 B; buffer único de 2048 B. Callsign `[A-Za-z0-9]{1,15}`; sala sanitizada; código de sala de 6 caracteres.
- **Taxas** (`NetworkSyncSystem`): `SUB_STATE` 10 Hz, snapshots 5 Hz, keyframes a cada 2,0 s; host dedicado simula a 30 Hz.
- **Interpolação**: `applyRemoteSubState` interpola submarinos remotos (pool fixo de 4 `RemoteSubmarine3D`); clientes em *replica mode* aplicam snapshots/keyframes do diretor via `EncounterNetCodec`.
- **Spawns**: 5 slots em `balanceConfig.multiplayer.spawnSlots` (Biscaia, `heading 270°`), proteção de spawn `10 s`, folga `60 m`.
- **Colisão de casco**: 3 círculos (`SUB_HULL_CIRCLE_OFFSETS = [-9, 0, 9]`, raio `2,6 m`).
- **Friendly fire** (`balanceConfig.multiplayer.friendlyFire`): penalidade `500` GRT/acerto; `RENEGADE` ≥ `6` acertos, `HUNTED` ≥ `10`, decaimento a cada `120 s`, reabilitação com `3` pontos. Danos entre subs: torpedo `75%` alagamento + `2` subsistemas; 88mm `22%` + `42%` baixa de tripulante; 20mm `2%` + `55%`.
- **Catalina**: desbloqueio MP após `3` mercantes afundados, respawn `300–540 s`, 1 slot por zona.

## 5. Regras Operacionais

Scripts reais do `package.json`: `dev`, `build`, `dev-nolog`, `build-nolog`, `build:server`, `mcp:uboat`, `cf:dev`, `cf:deploy`. Não há script de typecheck.

Validação:
```bash
npx tsc --noEmit                         # cliente (tsconfig.json)
npx tsc -p tsconfig.server.json --noEmit # módulos puros + MCP
npm run build-nolog                      # build de produção (Vite, sem telemetria)
npm run build:server                     # compila para dist/server
```

- **Nunca executar `npm run dev` (nem `dev-nolog`) automaticamente** durante tarefas de edição.
- Preferir `build-nolog`/`dev-nolog` a `build`/`dev` (que chamam `log.js`, requisição HTTPS externa).
- **Manter este `AGENTS.md` atualizado** ao criar, fatiar, renomear ou remover módulos, e ao mudar protocolo/limites.
- Ao mudar `protocol.ts`, atualizar também `relayServer.mjs`, `worker.mjs` e `headlessHost.mjs` (constantes duplicadas).
- Alterações de versão: atualizar `GAME_VERSION`, este arquivo e o `README.md`.
