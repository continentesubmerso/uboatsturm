# AGENTS.md — UBOAT Sturm (v0.6.42)

Guia operacional para agentes de IA, baseado no código real do repositório. A versão do jogo vive em `GAME_VERSION` (`src/game/ui/VersionBadge.ts`) = `0.6.42`. (O `package.json` ainda declara `name: template-vite-ts`, `version: 1.4.0` — herança do template Phaser; não é a versão do jogo.)

> **Primeiro passo obrigatório:** antes de qualquer ação, confira `git branch --show-current` contra `GAME_VERSION` (ver §5).

## 1. Visão Geral

Jogo tático naval arcade em 3ª pessoa: U-Boot Tipo VIIC na Batalha do Atlântico, singleplayer e multiplayer (até 5 jogadores).

- **TypeScript (`~5.7.2`, estrito) + Vite (`^6`) + Phaser 4 (`^4.2.1`)**. Duas cenas simultâneas: `Game` (mundo 3D/simulação) e `HudScene` (HUD 2D vetorial). Terser + chunk `phaser` no build de produção.
- **Motor 3D próprio** via `Phaser.GameObjects.Extern` (`ArcadeWorld3D.ts`, shaders `SKY_MESH`, `OCEAN`, `MESH`), grafo `Node3D`, geometria low-poly flat-shaded 100% procedural.
- **Áudio 100% procedural** (`ProceduralAudio.ts`, Web Audio API). Zero assets externos de modelo/áudio/sprite.
- **Rede**: WebSocket binário. Relay local Node (`server/relayServer.mjs`), relay Cloudflare Workers + Durable Objects (`server/cloudflare/`), host dedicado headless (`server/headlessHost.mjs`) e servidor MCP `uboat-mcp` (`src/server/mcp/`) com bot headless.

## 2. Invariantes Críticos (não violar)

1. **Zero-GC no loop principal**: pools fixos pré-alocados, `ArrayBuffer`/`DataView` reutilizados (`NetWriter`/`NetReader`), structs/buffers pré-alocados, sem `new`/arrays/closures por frame.
2. **Paridade total em todos os sistemas entre Singleplayer e Multiplayer (Player Host e Server Headless)**: toda regra de gameplay, progressão de encontros, spawn (`> 1300 m` de todos os jogadores), trajetórias (comboios Oeste → Leste; ameaças em rastreio), física, dano, IA, sensores, limites de pools e cooldowns deve viver em módulos puros/constantes compartilhadas (`sharedConstants.ts`, `MultiplayerRules.ts`, `EncounterProgressionRules.ts`, `TheaterConfig.ts`), sendo proibida qualquer divergência funcional entre SP, Player Host e `server/headlessHost*.mjs`. Mudou regra num modo → refletir e validar paridade nos três.
3. **Reaproveitamento do Singleplayer**: dano (`SubmarineDamageModel`, `CombatAndAudioBridge`), física longitudinal de casco, `PROPULSION_MATRIX` e `Effects3D` são compartilhados entre SP e MP. Não criar versões paralelas para MP.
4. **Isolamento do bundle do cliente**: código de servidor/Node/MCP (`src/server/**`, `server/**`, `ws`) nunca é importado por `src/main.ts`/`src/game/**` exceto módulos puros (`protocol.ts`, `MultiplayerRules.ts`, `EncounterProgressionRules.ts`, `MathUtil.ts`, `WaveField.ts`, `AtlanticGeography.ts`, `TheaterConfig.ts`, `NorthAtlanticTheater.ts`, `RoomLogic.ts`), que são compartilhados e listados em `tsconfig.server.json`. Módulos puros não podem importar Phaser/DOM.
5. **60 FPS em mobile (paisagem)**: poda hierárquica (`maxDrawDist`, `cullRadius`), subárvores estáticas congeladas (`freezeStaticSubtree`), céu/nuvens desligados abaixo da superfície.
6. **Zero-asset externo e MIT**: geometria, HUD (`Graphics` + `monospace`), áudio e emblemas procedurais.

### Regras de gameplay estáveis
- `FIXED_DEPTHS = [0, 15, 50]`: `SURFACE` (diesel com tanque 3x `342.000 L` exibido em `%` no HUD, vigias 360°, 88mm SK C/35, 20mm FlaK, torpedos manuais sem guias), `PERISCOPE` (elétrico, TDC automático, guias de torpedo, armas de convés off), `DEEP` (elétrico, furtivo, Hidrofone GHG até `5000 m` / `5 km` com zona cega traseira `160°–200°`, emersão forçada com bateria `0%`, `Crash Dive` em `C`/`E+E`).
- Telégrafo (`PropulsionMatrix.ts`): `ZURUCK`, `STOPP`, `KF` (inicial), `HF`, `AK`; `PROPULSION_MATRIX[DepthState][ThrottleStage]` centraliza velocidade, bateria, fumaça, esteira, detecção e hidrofone.
- Tripulação `2+2+2` (vigias, 88mm, 20mm) em `DeckCrewSystem`; falas em `crewDialogueConfig.ts`.
- Mapa contínuo (`NorthAtlanticMap3D.ts`): `x ∈ ±4536`, `z ∈ ±3175.2`; zonas `US_COAST`, `MID_ATLANTIC`, `BISCAY_CHANNEL`, `LORIENT_HARBOR` (Keroman, reparo/reabastecimento). Spawn inicial unificado (SP e MP slot 0) em Biscaia `(3560, 752)`, `heading 270°`.
- Progressão de encontros em fases + ciclo Dente de Serra (`EncounterProgressionRules.ts` + `sharedConstants.ts`, idêntica em SP, Player Host e Headless Host): Fase 0 (abertura com 1 comboio de 2 mercantes sem corvetas/Catalinas, `Oeste → Leste`, `> 1300 m`, fallback `180 s`); Fase 1 (comboio 2–3 mercantes + 1ª corveta, sem Catalina); Fase 2 (após `corvettesSunk >= 2`, 3–4 mercantes + 1–2 corvetas + Catalina); Fase 3 (clímax exponencial nos pools Zero-GC `16F / 8C / 3A`), intercalando PICO ↔ ALÍVIO (`25–50 s`) e reciclagem na borda leste (`CONVOY_EAST_EXIT_X = 3850`).

## 3. Mapa da Codebase

Raiz: `index.html`, `package.json`, `tsconfig.json` (cliente), `tsconfig.server.json` (módulos puros + MCP → `dist/server`), `vite/config.dev.mjs`, `vite/config.prod.mjs`, `log.js` (telemetria opt-in), `public/` (`style.css`, `assets/uboat.svg`), `LICENSE`.

### `src/` (cliente)
- `main.ts` bootstrap; `game/main.ts` instancia `Phaser.Game` (`[Game, HudScene]`).
- `game/GameTypes.ts` contratos mundo↔HUD (`CombatStatus`, `SubmarineControllable`, `SUB_FLAG_*`…); `game/PropulsionMatrix.ts`; `game/ProceduralAudio.ts`.
- `game/core/`: `MathUtil.ts` (puro), `IAudioSink.ts` (saída de áudio injetável).
- `game/config/`: `balanceConfig.ts` (simulação, armas, tripulação, Lorient, `multiplayer`), `cameraConfig.ts`, `controlsConfig.ts`, `entityScaleConfig.ts`, `crewDialogueConfig.ts`, `emblemConfig.ts` (8 *Turmzeichen*).
- `game/engine3d/`: `ArcadeWorld3D.ts` (WebGL, `implements IWorld3D`), `Node3D.ts`, `IWorld3D.ts`, `WaveField.ts` (ondas puras), `CameraController.ts`, `Geometry3D.ts`, `Effects3D.ts` (partículas em pools).
- `game/net/`: `sharedConstants.ts` (constantes puras compartilhadas com relays e dedicado), `protocol.ts` (codec binário, `MSG_*`, sanitização), `NetSession.ts` (cliente WS singleton), `SessionContext.ts` (modo SINGLE/MULTI, slot, callsign, emblema), `MultiplayerRules.ts` (spawn slots, hull circles, constantes de FF/Catalina; puro).
- `game/entities/`: `Submarine3D.ts` (fachada), `SubmarineDamageModel.ts`, `SubmarineMeshBuilder.ts`, `SubmarineNetState.ts` (`packLocalSubState`/`applyRemoteSubState`), `RemoteSubmarine3D.ts`, `DeckCrewSystem.ts`, `DeckCrewVisualProxy.ts`, `DeckGunSystem.ts` (88mm), `FlakGunSystem.ts` (20mm), `TorpedoSystem.ts`, `TargetShip3D.ts`, `Corvette3D.ts`, `Catalina3D.ts`, `NorthAtlanticMap3D.ts`, `AtlanticGeography.ts` (puro).
- `game/world/`: `TheaterConfig.ts` (contrato puro de mapa/colisão `Zero-GC`), `NorthAtlanticTheater.ts` (dados puros `NORTH_ATLANTIC_THEATER`).
- `game/systems/`: `AtlanticEncounterDirector.ts` (pools navais/aéreo, spawns, Lorient), `EncounterProgressionRules.ts` (progressão exponencial, spawn `> 1300 m` e trajetórias; puro), `CatalinaZoneDirector.ts` (cooldown global e por setor de Catalina), `EncounterNetCodec.ts` (snapshot/keyframe), `NetworkSyncSystem.ts`, `FireControlSystem.ts`, `TacticalSensorsSystem.ts`, `CombatAndAudioBridge.ts`, `CombatStatusAssembler.ts`, `PatrolLogbookSystem.ts`, `LorientServiceSystem.ts`, `PlayerAnchorRegistry.ts`, `OrbitCameraController.ts`.
- `game/scenes/`: `Game.ts`, `HudScene.ts`.
- `game/ui/`: HUD vetorial — `MainMenuOverlay`, `MultiplayerLobbyOverlay`, `CallsignInput`, `RemoteCallsignLabels`, `CrewDialogueRouter`, `StatusPanels`, `CompassBar`, `MiniMap`, `HydrophoneOverlay`, `DepthLever`, `RudderLever`, `ThrottleLever`, `GunCrankControl`, `GunnerOverlay`, `FireTorpedoButton`, `HelpOverlay`, `HelpButton`, `GameOverOverlay`, `LogbookOverlay`, `MuteButton`, `FullscreenButton`, `VersionBadge` (`GAME_VERSION`).

### `src/server/` (Node, compilado por `tsconfig.server.json`)
- `RoomLogic.ts`: `RelayHub` (códigos de sala, validação, limite de 5, eleição determinística de host).
- `mcp/BotClient.ts` + `mcp/BotPacketCodec.ts` + `mcp/BotAutoPatrol.ts`: bot headless (`role = 0`) sobre `ws` + codec de `protocol.ts`.
- `mcp/uboatMcpServer.ts`: servidor MCP `stdio` (JSON-RPC 2.0), nome `uboat-mcp`; tools: `list_rooms`, `create_room`, `join_room`, `leave_room`, `get_tactical_state` (aceita `verbose?: boolean`), `set_helm`, `fire_weapon`, `wait_ticks`, `run_auto_patrol`. Relay via `--relay` ou env `UBOAT_RELAY_URL` (padrão `ws://localhost:8080/ws`).

### `server/` (scripts `.mjs`, fora do bundle)
- `relayServer.mjs`: relay WS Node (porta `PORT`, padrão `8080`, rota `/ws`, `GET /rooms`; env `RELAY_DEDICATED_TOKEN`; limites de frame ≤128 B / ≤1024 B e rate limit 60 msg/s). Requer `ws` e `npm run build:server`.
- `headlessHost.mjs` + `headlessHostCodec.mjs` + `headlessHostSim.mjs`: host dedicado (`role = 1`, slot `0xFF`, 30 Hz). Args: `--relay`, `--room`, `--private` (padrão público), `--token`; envs `VITE_RELAY_URL`, `RELAY_DEDICATED_TOKEN`. Consome `dist/server/game/net/sharedConstants.js` e `NorthAtlanticTheater.js`.
- `cloudflare/worker.mjs` + `cloudflare/sharedConstants.mjs` + `wrangler.toml`: relay em Workers/Durable Objects (`LobbyDO`; `cf:dev`, `cf:deploy`). Allowlist de Origin (itch.io, localhost, `EXTRA_ALLOWED_ORIGINS`), frames ≤128 B (≤1024 B snapshot/keyframe), rate limit 60 msg/s por socket (close 1008 após 3 janelas seguidas), teto de 25 salas; estado em memória (Hibernation API).

## 4. Multiplayer e Protocolo

- **Papéis**: `PLAYER` (`role = 0`; um deles é Player Host autoritativo sobre IA/mundo, os demais clients em *replica mode*) e `DEDICATED` (`role = 1`, `senderSlot = 0xFF`, não ocupa vagas; autenticado por `RELAY_DEDICATED_TOKEN` se definido). `MULTIPLAYER_MAX_PLAYERS = 5`. Host Migration determinística em `RoomLogic.ts` / `NetworkSyncSystem.ts`. Host que fica 5 s sem `SUB_STATE` (ex.: aba em segundo plano) perde o host para um jogador ativo (`MSG_HOST_TRANSFER` reason 1); relays só repassam snapshot/keyframe do host atual; clientes enviam `MSG_PING` a cada 5 s (keepalive).
- **Mensagens** (`protocol.ts`): `MSG_HELLO 0x01`, `ROOM_LIST_SUBSCRIBE 0x02`, `ROOM_LIST 0x03`, `CREATE_ROOM 0x04`, `JOIN 0x05`, `JOIN_ACK 0x06`, `PLAYER_META 0x07` (callsign, emblema), `LEAVE 0x08`, `SUB_STATE 0x10`, `WORLD_SNAPSHOT 0x11`, `WORLD_KEYFRAME 0x12`, `FIRE 0x20`, `HIT 0x21`, `STATE_EVENT 0x22`, `HOST_TRANSFER 0x30`, `PING 0x31`, `ERROR 0x32`. Header de 4 bytes; `MSG_FIRE` = 24 B; buffer único de 2048 B. Callsign `[A-Za-z0-9]{1,15}`; sala sanitizada; código de sala de 6 caracteres. `MAX_OPEN_ROOMS = 32` (listagem) vs teto de 25 salas no Worker.
- **Taxas** (`NetworkSyncSystem`): `SUB_STATE` 10 Hz, snapshots 5 Hz, keyframes a cada 2,0 s; host dedicado simula a 30 Hz.
- **Interpolação**: `applyRemoteSubState` interpola submarinos remotos (pool fixo de 4 `RemoteSubmarine3D`); clientes em *replica mode* aplicam snapshots/keyframes do diretor via `EncounterNetCodec`.
- **Spawns**: 5 slots em `balanceConfig.multiplayer.spawnSlots` (Biscaia, `heading 270°`), proteção de spawn `10 s`, folga `60 m`.
- **Colisão de casco**: 3 círculos (`SUB_HULL_CIRCLE_OFFSETS = [-9, 0, 9]`, raio `2,6 m`).
- **Friendly fire** (`sharedConstants.ts` / `balanceConfig.ts`): penalidade `500` GRT/acerto; `RENEGADE` ≥ `2` acertos (qualquer combinação de armas), `HUNTED` ≥ `6`, reset da contagem para `0` após `180 s` sem FF, reabilitação com `0` pontos. Danos entre subs: torpedo `75%` alagamento + `2` subsistemas; 88mm `22%` + `42%` baixa de tripulante; 20mm `2%` + `55%`.
- **Catalina**: desbloqueio após `2` corvetas afundadas (`CATALINA_UNLOCK_CORVETTES_SUNK = 2`, ou `HUNTED` em MP), atraso inicial `30 s`, cooldown global pós-abate `300–540 s` (5–9 min), 1 slot por zona, spawn a `> 1300 m` de todos os jogadores em trajetória de rastreio.

## 5. Regras Operacionais

- **Verificação obrigatória da branch (primeiro passo de qualquer tarefa).** Antes de analisar, editar código ou executar qualquer ação no repositório, o agente **deve** consultar o nome da branch Git atual (`git branch --show-current`) e extrair **apenas a parte numérica da versão**, desconsiderando o sufixo após o primeiro `-` (ex.: em `0.5.24-fix_ff`, a versão da branch é `0.5.24`).
  - Comando sugerido: `BRANCH_VER=$(git branch --show-current | cut -d'-' -f1)`
  - Compare `BRANCH_VER` com `GAME_VERSION` em `src/game/ui/VersionBadge.ts` (linha 4):
    - Se `BRANCH_VER` seguir o formato numérico `X.Y.Z` e **divergir** de `GAME_VERSION` (ou de `AGENTS.md`/`README.md`), atualize `src/game/ui/VersionBadge.ts` (`GAME_VERSION`), `AGENTS.md` e `README.md` para refletir `BRANCH_VER` (a versão exposta na branch) e registre a sincronização no resumo da tarefa.
    - Se `BRANCH_VER` bater com `GAME_VERSION`, prossiga normalmente e mantenha `AGENTS.md` e `README.md` alinhados a essa versão caso estejam defasados.
    - Se estiver em `main`/`master` ou em uma branch sem prefixo numérico, apenas registre o nome da branch e continue usando `GAME_VERSION` como fonte oficial (mantendo `AGENTS.md` e `README.md` alinhados a ela).

Scripts reais do `package.json`: `dev`, `build`, `dev-nolog`, `dev:local`, `build-nolog`, `typecheck`, `check`, `build:server`, `check:parity`, `smoke`, `mcp:uboat`, `cf:dev`, `cf:deploy`.

Validação:
```bash
npm run check                            # typecheck (cliente + servidor) + build-nolog
npx tsc --noEmit                         # cliente (tsconfig.json)
npx tsc -p tsconfig.server.json --noEmit # módulos puros + MCP
npm run build-nolog                      # build de produção (Vite, sem telemetria)
npm run build:server                     # compila para dist/server e atualiza worker sharedConstants.mjs
npm run check:parity                     # verifica paridade entre cliente, relays e dedicado
npm run smoke                            # smoke tests E2E (relay + dedicado + bots)
```

- **Autoridade de versionamento.** A versão oficial vem do prefixo numérico `X.Y.Z` da branch atual (quando presente) ou de `GAME_VERSION` em `src/game/ui/VersionBadge.ts` (quando em `main`/`master` ou branch sem prefixo numérico), sendo ambos definidos pelo programador humano — nunca inventados pelo agente. No **início** e no **fim** de toda tarefa, o agente deve manter `src/game/ui/VersionBadge.ts`, `AGENTS.md` (título e linha de abertura) e `README.md` (título) sincronizados com essa versão, registrando a sincronização no resumo da tarefa. `package.json#version` não é a versão do jogo.

- **Nunca executar `npm run dev` (nem `dev-nolog` ou `dev:local`) automaticamente** durante tarefas de edição.
- Preferir `build-nolog`/`dev-nolog` (ou `build`/`dev`, que agora são equivalentes, com `log.js` opt-in).
- **Manter este `AGENTS.md` atualizado** ao criar, fatiar, renomear ou remover módulos, e ao mudar protocolo/limites.
- Ao mudar `protocol.ts`, atualizar também `relayServer.mjs`, `worker.mjs` e `headlessHost.mjs` (constantes duplicadas).
- Alterações de versão: atualizar `GAME_VERSION`, este arquivo e o `README.md`.
