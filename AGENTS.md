# AGENTS.md — UBOAT Sturm

Guia arquitetural e operacional baseado no código-fonte real do repositório.

## Visão Geral e Invariantes do Projeto

**UBOAT Sturm** é um jogo tático naval arcade em 3ª pessoa de comando de um U-Boot Tipo VIIC na Batalha do Atlântico.

### Stack Técnica Real

- **Phaser 4 (`^4.2.1`)**: inicializado em modo `AUTO` com `Scale.RESIZE` e duas cenas simultâneas (`Game` para simulação/mundo 3D e `HudScene` para interface 2D). As *physics* Arcade declaradas no `GameConfig` servem apenas ao protótipo 2D legado; o jogo 3D usa cinemática e colisão circular/AABB próprias.
- **TypeScript (`~5.7.2`) + Vite (`^6.3.1`)**: `ES2020` em modo estrito (`strict`, `noUnusedLocals`, `noUnusedParameters`, `strictPropertyInitialization: false`) e build de produção minificado via `terser` com chunk dedicado `phaser`.
- **WebGL Nativo via `Phaser.GameObjects.Extern` (`ArcadeWorld3D.ts`)**: motor 3D próprio sem bibliotecas externas, com grafo hierárquico `Node3D` e 3 shaders GLSL customizados (`SKY_MESH`, `OCEAN`, `MESH`).
- **Web Audio API 100% Procedural (`ProceduralAudio.ts`)**: síntese em tempo real de trilha musical em Ré menor (splash/pausa), motores diesel/elétrico, mar/submersão, hidrofone, aeronaves, escoltas, ASDIC e SFX sem arquivos de áudio externos.

### Premissas e Invariantes Inegociáveis

- **Estética Low-Poly Arcade & 100% Software Livre (MIT)**:
  Zero assets proprietários, zero modelos 3D externos e zero samples de áudio. Toda geometria 3D é gerada por código com normais *flat* por face (`Geometry3D.ts`) e todo o HUD é vetorial (`Graphics` + fonte `monospace`).
- **Meta de 60 FPS no Navegador**:
  Zero alocação relevante por frame no loop principal — pools fixos pré-alocados (partículas, projéteis 88mm, traçantes 20mm, torpedos, até 4 cargueiros e 2 corvetas), subárvores costeiras estáticas com matrizes 4×4 congeladas (`freezeStaticSubtree`), poda hierárquica (`maxDrawDist`, `cullRadius`), oceano multi-anel concêntrico (`±4.800 m`) e céu/nuvens desligados abaixo da superfície (zero draw calls em `15m`/`50m`).
- **Esquema Fixo de Profundidades (`FIXED_DEPTHS = [0, 15, 50]`)**:
  - `0m` (`SURFACE`, `≤ 2.0m`): propulsão `DIESEL` (recarrega bateria), céu/nuvens ativos, vigias 360° (`2000m` para Catalina e cargueiros, `1000m` para corvetas com `2` vigias; metade com `1` vigia; `0m` sem vigias), canhão de convés 88mm SK C/35 (`40` tiros, recarga base `3,6s`, `88 Cam` em 1ª pessoa com cano visível e telêmetro óptico no retículo condicionado a `≥ 1` vigia), canhão antiaéreo 2 cm FlaK C/30 (`240` tiros em carregadores de `20`, varredura aérea randômica em 3ª pessoa, pré-apontamento automático ao alerta de Catalina, trava de zona cega da torre em `|az| < 22°` / `elev < 18°` e `20mm Cam` em 1ª pessoa com disparo contínuo em `F` ou `Espaço`, cálculo de alcance balístico na altitude do alvo e destaque verde quando enquadrado) e lançamento manual de torpedos pela proa (`4` tubos, `14` torpedos totais, **sem** guias 3D ou overlay de TDC na superfície).
  - `15m` (`PERISCOPE`, `≤ 26.0m`): propulsão `ELECTRIC` (drena bateria), mastro telescópico erguido entre `9.5m` e `21.5m`, TDC automático (`2,4s`) com seleção dinâmica prioritária (**corveta viva mais próxima** dentro de `1500m`; na ausência de corvetas, **cargueiro vivo mais próximo** dentro de `1500m`, com histerese de `15m` entre navios da mesma classe), guias 3D de interceptação e torpedos habilitados, armas de convés desativadas e esteira visível denunciadora apenas em `HF`/`AK`.
  - `50m` (`DEEP`, máx. `50m`): propulsão `ELECTRIC`, armamento e TDC desativados (modo evasão/furtivo), superfície/costas/navios ocultos e rastreamento acústico pelo Hidrofone GHG (com zona cega traseira entre `160°` e `200°` relativos à proa). Bateria em `0%` dispara emersão de emergência forçada até recarregar `20%` em `0m`; `Crash Dive` (`C` ou `E+E`) comanda mergulho rápido a `50m`.
- **Telégrafo de Máquinas (`PropulsionMatrix.ts`)**:
  5 estágios fixos — `ZURUCK` (rótulo `ZURÜCK`, ré), `STOPP` (`0`), `KF` (`1/3` silencioso, estágio inicial), `HF` (`2/3` cruzeiro) e `AK` (`3/3` máxima: `16.8 m/s` / `17 kt` em `0m`). A matriz `PROPULSION_MATRIX[DepthState][ThrottleStage]` centraliza teto de velocidade, taxa de bateria, fumaça, esteiras, cavitação, detecção por IA e arco/alcance do Hidrofone GHG.
- **Tripulação Externa e Comunicações de Bordo (`DeckCrewSystem.ts` + `Submarine3D.ts` + `crewDialogueConfig.ts`)**:
  Os **6 postos reais de combate (`2+2+2`)** são 2 vigias na ponte (`lookout_port`, `lookout_starboard`), 2 artilheiros no 88mm (`gunner_pointer`, `gunner_loader`) e 2 artilheiros no reparo 20mm (`flak_gunner`, `flak_loader`); não há figurantes visuais. Os vigias escalam o alcance 360° em `100% / 50% / 0%` e habilitam a leitura de distância nos HUDs `88 Cam` e `20mm Cam` (`≥ 1` vigia; exibe `---m` com `0` vigias); a guarnição do 88mm escala giro e recarga em `100% / 50% / inoperante`; a guarnição da 20mm escala recarga de carregador (`2,0s` / `4,2s` / inoperante) e giro (`100% / 75% / 0%`). Os seis tripulantes sofrem baixas quando expostos, transitam pela escotilha superior da torre em `RETRACTING` / `MANNING` e são repostos em Lorient. Eventos táticos, alertas de vigia e avisos internos de bateria (`< 50%` e `< 10%` com histerese) são exibidos como falas codificadas por cor no quadro superior esquerdo (até 5 linhas com opacidade decrescente), visível em todas as 3 câmeras.
- **Mapa Contínuo do Atlântico Norte (`NorthAtlanticMap3D.ts`)**: largura Oeste–Leste de `3024 m` (`±1512 m`, exatos `180s` costa a costa em `AK` a `0m`) e corredor Norte–Sul `±1058.4 m`, dividido em:
  - **Mid-Atlantic Gap (`MID_ATLANTIC`, `x ∈ [-756, +756]`, spawn em `0, 0`)**: alto-mar sem costas visíveis, mercantes isolados ou duplas Leste–Oeste.
  - **Costa Americana (`US_COAST`, `x < -756`, costa em `x = -1512`)**: praias, colinas, 2 faróis, comboios Norte–Sul (2–4 cargueiros), escolta ocasional e patrulha aérea vinda do Oeste.
  - **Grã-Bretanha / França / Lorient (`BISCAY_CHANNEL` em `x > +756`, costa em `x = +1512`, e `LORIENT_HARBOR`)**: a Nordeste (`z < -220`), falésias brancas do Sul da Grã-Bretanha com farol e origem de patrulhas RAF Catalina; a Sudeste (`z > +95`), costa rochosa da França, bloqueio ASW de corvetas Classe Flower e, na baía `(x = +1534, z = +450)`, os **Bunkers Keroman de Lorient** com zona segura de `600 m` e anel de doca de `88 m` (reparo e reabastecimento 100% em `3,5s` a `0m` em `STOPP` ou `KF`).

## Mapa de Arquivos (Índice da Codebase)

| Caminho | Linhas (~) | Responsabilidade principal e símbolos exportados |
| --- | ---: | --- |
| `index.html` | 17 | Página host HTML (`#game-container`) que importa `/src/main.ts` e `/style.css`. |
| `package.json` | 30 | Manifesto NPM (MIT) com scripts Vite e dependências (`phaser`, `typescript`, `vite`, `terser`). |
| `tsconfig.json` | 28 | Configuração TypeScript `ES2020` estrita (`strict: true`, `noEmit: true`) sobre `src/`. |
| `vite/config.dev.mjs` | 17 | Configuração Vite de desenvolvimento (servidor na porta `8080`). |
| `vite/config.prod.mjs` | 47 | Configuração Vite de produção (minificação Terser e chunk manual `phaser`). |
| `public/style.css` | 17 | Reset CSS full-viewport (`100%`, `overflow: hidden`) do contêiner do canvas. |
| `public/assets/uboat.svg` | 140 | Arte vetorial SVG ilustrativa do U-Boot Tipo VIIC (*UBOAT Sturm*). |
| `src/main.ts` | 6 | Bootstrap DOM (`DOMContentLoaded`) que inicia o jogo em `game-container`. |
| `src/vite-env.d.ts` | 1 | Referência de tipos de ambiente cliente do Vite (`vite/client`). |
| `src/game/main.ts` | 29 | Instancia `Phaser.Game` (`AUTO`, `Scale.RESIZE`, cenas `[Game, HudScene]`); exporta `StartGame`. |
| `src/game/GameTypes.ts` | 315 | Tipos, contratos e eventos entre mundo 3D e HUD; exporta `CombatStatus`, `FlakGunStatus` (com `effectiveRangeM` e `targetRelativeBearingDeg`), `FlakFireRequest`, `ReticleTarget`, `SubmarineControllable`, `SubmarineTelemetry3D`, `DepthState`, `GunnerCameraMode`, etc. |
| `src/game/PropulsionMatrix.ts` | 268 | Matriz `DepthState × ThrottleStage`; exporta `PROPULSION_MATRIX`, `THROTTLE_STAGES`, `THROTTLE_STAGE_META`, `PROPULSION_HUD_COLORS`, `getStageDepthConfig`, `ThrottleStage`, `StageDepthConfig`. |
| `src/game/config/entityScaleConfig.ts` | 19 | Escalas 3D independentes por eixo para submarino, cargueiro (`+35%` largura, `+25%` comprimento/altura), corveta, Catalina e torpedo; exporta `ENTITY_SCALE_CONFIG`, `Scale3D`. |
| `src/game/config/cameraConfig.ts` | 194 | Parâmetros tipados de enquadramento, intro, inércia, alertas, câmeras 88/20mm (incluindo `eyeHeightOffsetM` em ambas) e vibração; exporta `CAMERA_CONFIG`, `CameraThreatKind`, `DepthCameraSettings`. |
| `src/game/config/controlsConfig.ts` | 64 | Sensibilidades calibradas de arraste/teclado e joystick de 2 eixos para leme e câmeras 88/20mm; exporta `CONTROLS_CONFIG`. |
| `src/game/config/balanceConfig.ts` | 263 | Parâmetros de simulação, armamento (incluindo munição, alcance e balística da 20mm), tripulação, sensores, Lorient e distâncias de spawn/despawn fora do horizonte (`2200–2850m`); exporta `BALANCE_CONFIG`. |
| `src/game/config/crewDialogueConfig.ts` | 140 | Catálogo centralizado Zero-GC de falas da tripulação e paleta de cores por posto/urgência; exporta `CREW_DIALOGUE_COLORS`, helpers de formatação/seleção de falas. |
| `src/game/ProceduralAudio.ts` | 2127 | Motor Web Audio API 100% procedural (música, loops reativos e SFX, incluindo disparo/impacto e troca de carregador da 20mm); exporta `ProceduralAudio`, `proceduralAudio`, `GameplayAudioTelemetry`. |
| `src/game/engine3d/ArcadeWorld3D.ts` | 1502 | Motor WebGL 3D via `Phaser.GameObjects.Extern` (shaders céu/oceano/malhas, fog, ondas e projeções 3D↔2D com buffer reutilizável); exporta `ArcadeWorld3D`, `Node3D`. |
| `src/game/engine3d/CameraController.ts` | 632 | Diretor de câmera dinâmica com intro, inércia em curvas, foco de ameaças e transições por profundidade/88/20mm Cam (com `eyeHeightOffsetM`); exporta `CameraController`. |
| `src/game/engine3d/Geometry3D.ts` | 300 | Construtores procedurais de malhas low-poly flat-shaded; exporta `MeshGeometryData`, `buildBox`, `buildCylinderY`, `buildEllipticalHullZ`, `buildConvexExtrudeY`, `buildSectorFanXZ`. |
| `src/game/engine3d/Effects3D.ts` | 674 | Sistema de partículas 3D com pools fixos sem GC (`foam`, `smoke`, `fire`, `spray`, `debris`, `bubble`); exporta `Effects3D`, `FxKind`, `FxSpawnConfig`. |
| `src/game/scenes/Game.ts` | 890 | Cena principal 3D orquestradora: integra câmera, FlakGunSystem, cálculo de alcance efetivo da 20mm (`computeFlakEffectiveRangeM`), distância real de contatos de superfície e callbacks de combate; exporta `Game`. |
| `src/game/scenes/HudScene.ts` | 1285 | Cena paralela de HUD 2D vetorial, roteamento de falas da tripulação ao quadro superior esquerdo, disparo contínuo (`F` e `Espaço`) na 20mm e joysticks/câmeras 88 e 20mm; exporta `HudScene`. |
| `src/game/systems/OrbitCameraController.ts` | 208 | Auxiliar de atmosfera/fog preservado pelo diretor, com controles de ponteiro desativados; exporta `OrbitCameraController`. |
| `src/game/systems/AtlanticEncounterDirector.ts` | 1320 | Diretor de zonas, pools navais/aéreo (`8` cargueiros, `4` corvetas, `3` Catalinas), escalada por `convoysSunk`, cooldown individual `300–540s` por slot de Catalina, spawns/reciclagem Zero-GC fora do horizonte (`>= 2200m`) e fora do cone frontal da câmera, validação individual de cascos em comboios/escoltas, inversão/adiamento de rotas fixas e doca de Lorient; exporta `AtlanticEncounterDirector`, `EncounterDirectorCallbacks`, `TrackableSurfaceVessel`. |
| `src/game/systems/FireControlSystem.ts` | 565 | Seleção prioritária do TDC em `15m` (corveta mais próxima → cargueiro mais próximo em `1500m`), ocultação de guias de torpedo em `0m`/`50m`, pré-apontamento da 20mm e mira do 88mm; exporta `FireControlSystem`. |
| `src/game/systems/TacticalSensorsSystem.ts` | 645 | Sensores Zero-GC: vigia 360° em `0m` (`2000m` cargueiros, `1000m` corvetas), detecção óptica em `15m` (`1500m`), Hidrofone GHG em `50m` (`72` pontos + zona cega) e bússola; exporta `TacticalSensorsSystem`, `bearingToCardinal`, `computeTrueBearingDeg`. |
| `src/game/systems/CombatAndAudioBridge.ts` | 460 | Resolução de impactos/danos sistêmicos, baixas, colisões, registro no diário e feedback de supressão/abate da 20mm via `proceduralAudio`; exporta `CombatAndAudioBridge`. |
| `src/game/systems/PatrolLogbookSystem.ts` | 265 | Sistema de pontuação via Diário de Bordo (*Kriegstagebuch*) e GRT com buffer circular Zero-GC, bônus de Lorient e persistência em `localStorage`; exporta `PatrolLogbookSystem`, `formatTonnage`. |
| `src/game/entities/Submarine3D.ts` | 1915 | Fachada de simulação, bateria (com alertas de `< 50%` e `< 10%` por histerese), profundidade, telemetria, armas de 88mm/20mm e reposição em Lorient; exporta `Submarine3D`. |
| `src/game/entities/SubmarineMeshBuilder.ts` | 588 | Registro de geometrias e montagem low-poly do Tipo VIIC (torre, Wintergarten, reparo 20mm e clarão de disparo); exporta `buildTypeVIICSubmarine`, `SubmarineMeshRefs`. |
| `src/game/entities/DeckCrewSystem.ts` | 890 | Modelos, postos, animações, transições pela escotilha, baixas e reposição dos seis tripulantes de combate (`2+2+2`); exporta `DeckCrewSystem`, `DeckCrewHost`. |
| `src/game/entities/NorthAtlanticMap3D.ts` | 901 | Mapa 3D contínuo (Costa EUA, Grã-Bretanha, França e Lorient/Keroman), zonas e colisão costeira 2D; exporta `NorthAtlanticMap3D`, `LandAABB`, `LandCircle`, `CoastalCollisionResult`. |
| `src/game/entities/Catalina3D.ts` | 1520 | PBY Catalina com spawn a `2150–2400m`, alerta base de `2000m`, `maxDrawDist: 2500m` nos detalhes/motores, hitbox da 20mm assistida por distância (`longRangeAssist`), supressão até `2000m`, danos visuais/instabilidade de voo (`roll wobble`) e explosão aérea no abate; exporta `Catalina3D`, `CatalinaSubmarineContext`. |
| `src/game/entities/Corvette3D.ts` | 1130 | Corveta Classe Flower 3D com modos patrulha/escolta, canhão naval parabólico de proa, escalada de recarga/perseguição e danos visuais progressivos (fumaça, fogo, redução de velocidade, adernamento e explosão no naufrágio); exporta `Corvette3D`, `CorvetteTargetContext`. |
| `src/game/entities/TargetShip3D.ts` | 784 | Cargueiros mercantes 3D com escala não-uniforme (`+35%` largura, `+25%` comprimento/altura), rotas de comboio/travessia, incêndios e naufrágio; exporta `TargetShip3D`, `ShipHitResult`. |
| `src/game/entities/DeckGunSystem.ts` | 380 | Balística por velocidade/gravidade, pool de projéteis e marcadores 3D com anel de impacto exclusivos da 88 Cam; exporta `DeckGunSystem`, `ShellTargetable`. |
| `src/game/entities/FlakGunSystem.ts` | 185 | Pool fixo de 32 traçantes 20mm com balística, colisão contínua, raio e coordenadas reutilizáveis de impacto contra o Catalina; exporta `FlakGunSystem`. |
| `src/game/entities/TorpedoSystem.ts` | 274 | Pool de 10 torpedos 3D, corrida nivelada, rastro de bolhas/espuma e colisão; exporta `TorpedoSystem`, `ObstacleCircle`, `TorpedoTargetable`. |
| `src/game/entities/Submarine.ts` | 544 | Protótipo 2D legado (`Container` + Arcade Physics, não instanciado pelas cenas 3D atuais); exporta `Submarine`, `SubmarineTelemetry`. |
| `src/game/ui/DepthLever.ts` | 323 | Seletor vertical de cota fixa (`0m`, `15m`, `50m`), indicador real e botão Crash Dive; exporta `DepthLever`. |
| `src/game/ui/RudderLever.ts` | 256 | Manete horizontal de leme (`-35°` a `+35°`) na base do cluster direito, com arraste/teclado calibrável e auto-centralização; exporta `RudderLever`. |
| `src/game/ui/CompassBar.ts` | 395 | Bússola horizontal (`000°..359°`) com marcadores visuais, distâncias navais próximas, arcos do hidrofone, Catalina e Lorient; exporta `CompassBar`. |
| `src/game/ui/StatusPanels.ts` | 240 | Cabeçalho superior esquerdo compacto (`cota • velocidade • setor`, sem barra de HP) + quadro de histórico de até 5 falas da tripulação visível nas 3 câmeras e pílula superior direita; exporta `StatusPanels`. |
| `src/game/ui/ThrottleLever.ts` | 183 | Telégrafo clicável de 5 estágios (`AK`..`ZURÜCK`) colorido por modo diesel/elétrico; exporta `ThrottleLever`. |
| `src/game/ui/GunCrankControl.ts` | 363 | Joystick naval touch/mouse de 2 eixos reutilizado para azimute/alcance da 88mm e azimute/elevação da 20mm; exporta `GunCrankControl`. |
| `src/game/ui/GunnerOverlay.ts` | 955 | Retículos 88mm e 20mm (com alcance balístico efetivo, indicador âmbar de inércia, enquadramento verde proporcional e bloqueio `---m` sem vigias), gatilhos e botões estáticos na coluna direita; exporta `GunnerOverlay`. |
| `src/game/ui/FireTorpedoButton.ts` | 163 | Botão `[ESP]` de torpedo com fundo/hit-area redimensionáveis para a coluna direita, status dos 4 tubos e destaque de solução em `15m`; exporta `FireTorpedoButton`. |
| `src/game/ui/HelpOverlay.ts` | 142 | Splash inicial e painel de pausa `[H]` com controles das câmeras 88mm/20mm e do gatilho de rajada; exporta `HelpOverlay`. |
| `src/game/ui/GameOverOverlay.ts` | 115 | Splash screen de Game Over (90% da tela) por alagamento total com botão `"JOGAR NOVAMENTE"`; exporta `GameOverOverlay`. |
| `src/game/ui/LogbookOverlay.ts` | 185 | Overlay vetorial `[L]` do Diário de Bordo (*Kriegstagebuch*) com carreira/patente, patrulha atual e registros recentes; exporta `LogbookOverlay`. |
| `src/game/ui/MuteButton.ts` | 135 | Botão `[M]` de mute global renderizado acima do `HelpOverlay`; exporta `MuteButton`. |
| `src/game/ui/FullscreenButton.ts` | 147 | Botão vetorial de tela cheia sincronizado com a Fullscreen API e renderizado acima do `HelpOverlay`; exporta `FullscreenButton`. |
| `src/game/ui/HelpButton.ts` | 109 | Botão vetorial `[H]` para alternar o `HelpOverlay`, com estado sincronizado ao HUD; exporta `HelpButton`. |
| `src/game/ui/VersionBadge.ts` | 58 | Selo inferior direito de versão (`GAME_VERSION`) e FPS amostrado a 4 Hz; exporta `VersionBadge`, `GAME_VERSION`. |

## Arquitetura e Fluxo Principal (Resumo)

1. **Bootstrap e Cenas Paralelas**: `Game.create()` instancia `ArcadeWorld3D`, `Effects3D`, `NorthAtlanticMap3D`, `Submarine3D`, sistemas de armas e os 5 subsistemas em `src/game/systems/`, iniciando `HudScene` em paralelo via interfaces desacopladas (`SubmarineControllable` e `CombatStatusProvider`). `HudScene` abre com `HelpOverlay` ativo, mantendo `Game` pausada até o jogador dispensar o painel.
2. **Loop Principal (`Game.update`)**: com `dt` limitado a `0.05s`, orquestra em sequência linear `Submarine3D`, corredor/colisão costeira (`CombatAndAudioBridge`), visibilidade por `DepthState`, diretor de zonas/Lorient (`AtlanticEncounterDirector`), alertas de vigia (`TacticalSensorsSystem`), entidades/projéteis/torpedos (sobre lista fixa pré-alocada `allShipTargets`), TDC exclusivo de `15m` e mira 88mm/20mm (`FireControlSystem`), partículas, câmera 3D, leito marinho e áudio reativo.
3. **Motor 3D (`ArcadeWorld3D.ts`)**: acoplado ao pipeline do Phaser 4 via `Extern.render()`, atualiza matrizes `Node3D` não congeladas e executa 4 etapas WebGL: (1) cúpula celeste + anel de nuvens (`0m`), (2) malhas opacas com luz solar/hemisférica, absorção subaquática e fog, (3) malha oceânica multi-anel animada em shader (vista aérea ou janela de Snell submersa) e (4) malhas/partículas translúcidas ordenadas back-to-front.
4. **Diretor de Câmera (`CameraController.ts` + `config/cameraConfig.ts`)**: faz a abertura 3/4 de proa, inércia angular em curvas, panorâmicas de ameaça e enquadramento por profundidade; interpola as câmeras 88/20mm aplicando `eyeHeightOffsetM` e o pitch real da FlaK.
5. **Roteamento de Inputs**: a câmera de 3ª pessoa não recebe arraste, toque ou roda do mouse; o HUD separa propulsão/profundidade à esquerda e armas/leme à direita em posições fixas. As câmeras 88/20mm usam joystick de dois eixos e teclado (`F` ou `Espaço` para disparo), com rajada contínua na 20mm e multitoque preservado.
6. **Sincronização `Game` ↔ `HudScene` (Zero-GC)**: `HudScene.update()` consome telemetria e `Game.getCombatStatus()` sobre buffers pré-alocados, alimentando o quadro superior esquerdo de até 5 falas da tripulação em todas as câmeras, os retículos 88mm e 20mm (com alcance balístico efetivo, indicador de inércia, destaque verde proporcional e bloqueio `---m` sem vigias), o anel TDC ativo apenas em `15m` e o Hidrofone GHG em `50m`.
7. **Diretor de Zonas e Pools (`AtlanticEncounterDirector.ts` + `NorthAtlanticMap3D.ts`)**: avalia `getZoneAt(x, z)` para reciclar navios distantes sem GC e orquestrar spawns por setor (mercantes soltos no Mid-Atlantic Gap, comboios Norte–Sul com escolta na Costa Americana, bloqueio ASW de corvetas + patrulha RAF Catalina na Biscaia/Canal e zona segura anti-perseguição + reabastecimento nos bunkers de Lorient).
8. **Áudio Procedural (`ProceduralAudio.ts`)**: destrava o `AudioContext` no primeiro gesto do usuário, alterna entre o sequenciador musical em Ré menor (`HelpOverlay`) e os loops reativos do gameplay; inclui disparo, impacto e troca de carregador da FlaK sem assets de áudio.

## Comandos de Desenvolvimento e Validação

- **Validação estática de tipos TypeScript (obrigatória após alterações de código)**:
  ```bash
  ./node_modules/.bin/tsc --noEmit
  ```
  *(Alternativa equivalente em terminal com `npm`/`npx` no `PATH`: `npx tsc --noEmit`.)*
- **Build de produção (apenas quando solicitado explicitamente)**:
  ```bash
  ./node_modules/.bin/vite build --config vite/config.prod.mjs
  ```
  *(Ou `npm run build-nolog` / `npm run build`.)*
- **Servidor de desenvolvimento (`npm run dev` / `npm run dev-nolog`)**: **NÃO é necessário executar `npm run dev`**. O programador realizará diretamente os testes interativos e de validação no navegador.

## Regras Operacionais para Agentes de IA

1. **Leitura obrigatória inicial**: consultar sempre este `AGENTS.md` antes de abrir qualquer outro arquivo do repositório.
2. **Leitura cirúrgica guiada pelo índice**: usar o **Mapa de Arquivos** acima para abrir apenas os módulos estritamente necessários à tarefa solicitada, evitando varreduras amplas ou leituras especulativas pela codebase.
3. **Manutenção contínua do índice**: atualizar imediatamente o **Mapa de Arquivos** neste `AGENTS.md` sempre que qualquer módulo for criado, renomeado, fatiado ou removido (ajustando caminho, contagem aproximada de linhas e símbolos exportados).
4. **Preservação dos invariantes**: nunca introduzir assets proprietários/externos, dependências pesadas ou alocações por frame que comprometam os 60 FPS, nem quebrar a matriz de cotas (`0m`, `15m`, `50m`), o telégrafo de 5 estágios, os 2+2+2 postos de combate da tripulação ou a geografia do Atlântico Norte.
5. **Validação final de tipos**: executar sempre a validação de tipos (`./node_modules/.bin/tsc --noEmit`) ao final de qualquer alteração de código — sem iniciar `npm run dev`.