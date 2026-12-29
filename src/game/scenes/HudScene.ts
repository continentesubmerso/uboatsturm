import Phaser from 'phaser';
import {
    COMBAT_MESSAGE_EVENT,
    CAMERA_DIRECTOR_INPUT_EVENT,
    CatalinaAlertStatus,
    CombatMessage,
    CombatStatus,
    CombatStatusProvider,
    DEPTH_COMMAND_SYNC_EVENT,
    DepthState,
    GUNNER_CAMERA_MODE_EVENT,
    GunnerCameraMode,
    HELP_PAUSE_EVENT,
    HydrophoneOverlayData,
    LookoutSighting,
    PeriscopeTdcStatus,
    ScreenProjection,
    SubmarineControllable
} from '../GameTypes';
import { Submarine3D } from '../entities/Submarine3D';

import { CONTROLS_CONFIG } from '../config/controlsConfig';
import {
    CREW_DIALOGUE_COLORS,
    getCrewDialogue
} from '../config/crewDialogueConfig';
import { CompassBar } from '../ui/CompassBar';
import { DepthLever } from '../ui/DepthLever';
import { FireTorpedoButton } from '../ui/FireTorpedoButton';
import { RudderLever } from '../ui/RudderLever';
import { StatusPanels } from '../ui/StatusPanels';
import { CrewDialogueRouter } from '../ui/CrewDialogueRouter';
import { MainMenuOverlay } from '../ui/MainMenuOverlay';
import { MultiplayerLobbyOverlay } from '../ui/MultiplayerLobbyOverlay';
import { RemoteCallsignLabels } from '../ui/RemoteCallsignLabels';
import { session } from '../net/SessionContext';
import { ThrottleLever } from '../ui/ThrottleLever';
import { HelpOverlay } from '../ui/HelpOverlay';
import { GameOverOverlay } from '../ui/GameOverOverlay';
import { LogbookOverlay } from '../ui/LogbookOverlay';
import { MuteButton } from '../ui/MuteButton';
import { FullscreenButton } from '../ui/FullscreenButton';
import { HelpButton } from '../ui/HelpButton';
import { GunCrankControl } from '../ui/GunCrankControl';
import { GunnerOverlay } from '../ui/GunnerOverlay';
import { VersionBadge } from '../ui/VersionBadge';
import { drawHydrophoneOverlay } from '../ui/HydrophoneOverlay';
import { proceduralAudio } from '../ProceduralAudio';

interface HudSceneData {
    submarine: SubmarineControllable;
    combat?: CombatStatusProvider;
}

/**
 * HUD Minimalista 2D sobre o mundo 3D:
 * - Bússola horizontal compacta + pílulas discretas de status/bateria
 * - Histórico compacto de falas da tripulação no canto superior esquerdo
 * - Sinais vetoriais em fade do vigia 360°, anel TDC e anel do Hidrofone GHG (sem texto na zona cega)
 * - Controles inferiores enxutos com níveis fixos de cota (0m, 15m, 50m) e leme auto-centrante
 */
export class HudScene extends Phaser.Scene {
    private static readonly STATION_BUTTON_GAP = 8;
    private static readonly RIGHT_COLUMN_BOTTOM_CLEARANCE = 36;

    private submarine?: SubmarineControllable;
    private combat?: CombatStatusProvider;

    private depthOverlayGraphic!: Phaser.GameObjects.Graphics;
    private tacticalWorldGraphic!: Phaser.GameObjects.Graphics;

    private compassBar!: CompassBar;
    private statusPanels!: StatusPanels;

    private throttleLever!: ThrottleLever;
    private mainMenuOverlay!: MainMenuOverlay;
    private lobbyOverlay!: MultiplayerLobbyOverlay;
    private menuOpen = false;
    private helpOverlay!: HelpOverlay;
    private remoteCallsignLabels!: RemoteCallsignLabels;
    private gameOverOverlay!: GameOverOverlay;
    private logbookOverlay!: LogbookOverlay;
    private logbookButtonBg!: Phaser.GameObjects.Graphics;
    private logbookButtonIcon!: Phaser.GameObjects.Graphics;
    private logbookButtonHit!: Phaser.GameObjects.Rectangle;
    private logbookButtonHovered = false;
    private logbookOpen = false;
    private gameOverShown = false;
    private restarting = false;
    private helpOpen = false;
    private depthLever!: DepthLever;
    private fireButton!: FireTorpedoButton;
    private rudderLever!: RudderLever;
    private muteButton!: MuteButton;
    private fullscreenButton!: FullscreenButton;
    private helpButton!: HelpButton;
    private gunCrankControl!: GunCrankControl;
    private gunnerOverlay!: GunnerOverlay;
    private versionBadge!: VersionBadge;
    private lastETapTimeMs = -1000;
    private lastGunnerMode: Exclude<GunnerCameraMode, 'ORBIT_3P'> = 'GUNNER_88';
    private godCrosshairGfx: Phaser.GameObjects.Graphics | null = null;
    private godModeLabel: Phaser.GameObjects.Text | null = null;
    private flakSpaceHeld = false;
    private flakTouchHeld = false;
    private readonly emptyCatalinaStatus: CatalinaAlertStatus = {
        active: false,
        inScene: false,
        phase: 'inactive',
        suppressed: false,
        reactionRemainingSec: 0,
        reactionTotalSec: 0,
        bearingDeg: 0,
        distanceM: 9999
    };
    private readonly hiddenCatalinaProjection: ScreenProjection = {
        x: -9999,
        y: -9999,
        visible: false
    };

    private tdcLockLabel!: Phaser.GameObjects.Text;
    private readonly lookoutLabels: Phaser.GameObjects.Text[] = [];
    private crewDialogueRouter!: CrewDialogueRouter;

    private alarmContainer!: Phaser.GameObjects.Container;
    private alarmBgGraphic!: Phaser.GameObjects.Graphics;
    private alarmText!: Phaser.GameObjects.Text;
    private lastAlarmPhase = '';

    private periscopeBlend = 0;
    private deepVignetteBlend = 0;
    private uiPulseTime = 0;

    private cursors?: Phaser.Types.Input.Keyboard.CursorKeys;
    private extraPointerAdded = false;
    private keys?: {
        W: Phaser.Input.Keyboard.Key;
        S: Phaser.Input.Keyboard.Key;
        A: Phaser.Input.Keyboard.Key;
        D: Phaser.Input.Keyboard.Key;
        Q: Phaser.Input.Keyboard.Key;
        E: Phaser.Input.Keyboard.Key;
        C: Phaser.Input.Keyboard.Key;
        F: Phaser.Input.Keyboard.Key;
        V: Phaser.Input.Keyboard.Key;
        ESC: Phaser.Input.Keyboard.Key;
        P: Phaser.Input.Keyboard.Key;
        H: Phaser.Input.Keyboard.Key;
        M: Phaser.Input.Keyboard.Key;
        ONE: Phaser.Input.Keyboard.Key;
        TWO: Phaser.Input.Keyboard.Key;
        THREE: Phaser.Input.Keyboard.Key;
        SPACE: Phaser.Input.Keyboard.Key;
    };

    constructor() {
        super('HudScene');
    }

    public init(data: HudSceneData): void {
        this.submarine = data?.submarine;
        this.combat = data?.combat;
    }

    public create(): void {
        const { width, height } = this.scale;
        if (!this.extraPointerAdded) {
            this.input.addPointer(1);
            this.extraPointerAdded = true;
        }
        this.periscopeBlend = 0;
        this.deepVignetteBlend = 0;
        this.uiPulseTime = 0;
        this.logbookOpen = false;
        this.gameOverShown = false;
        this.restarting = false;
        this.helpOpen = false;
        this.menuOpen = false;
        this.flakSpaceHeld = false;
        this.flakTouchHeld = false;
        this.lastAlarmPhase = '';
        this.lastETapTimeMs = -1000;
        this.lastGunnerMode = 'GUNNER_88';

        this.depthOverlayGraphic = this.add.graphics().setDepth(-5);
        this.tacticalWorldGraphic = this.add.graphics().setDepth(-2);

        this.tdcLockLabel = this.add
            .text(0, 0, '', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#6dff9e'
            })
            .setOrigin(0.5)
            .setDepth(-1)
            .setVisible(false);

        this.lookoutLabels.length = 0;
        for (let i = 0; i < 5; i++) {
            const lbl = this.add
                .text(0, 0, '', {
                    fontFamily: 'monospace',
                    fontSize: '9px',
                    fontStyle: 'bold',
                    color: '#ffe48a',
                    align: 'center'
                })
                .setOrigin(0.5)
                .setDepth(-1)
                .setVisible(false);
            this.lookoutLabels.push(lbl);
        }

        // Bússola central; status e histórico de mensagens ocupam o canto superior esquerdo.
        this.compassBar = new CompassBar(this, width / 2, 28);
        this.statusPanels = new StatusPanels(this, width);
        this.crewDialogueRouter = new CrewDialogueRouter(this.statusPanels);
        this.remoteCallsignLabels = new RemoteCallsignLabels(this);

        // Apenas o alarme permanece centralizado.
        this.createCatalinaAlarmPill(width / 2, 74);

        // Controles inferiores minimalistas
        this.throttleLever = new ThrottleLever(this, 45, height - 76, (stage) => {
            this.submarine?.setThrottleStage(stage);
            this.notifyCameraDirectorInput();
            proceduralAudio.playTelegraphClick();
        });
        // Inicia navegando em 1/3 (KF)
        this.throttleLever.setStage(this.submarine?.getThrottleStage() ?? 'KF', false);

        this.depthLever = new DepthLever(
            this,
            120,
            height - 76,
            (meters) => {
                this.submarine?.setDepthCommand(meters);
                this.notifyCameraDirectorInput();
            },
            () => {
                this.submarine?.triggerCrashDive();
                this.notifyCameraDirectorInput();
            }
        );

        this.fireButton = new FireTorpedoButton(this, 332, height - 34, () => {
            this.submarine?.fireTorpedo();
        });

        this.rudderLever = new RudderLever(this, width - 104, height - 46, (degrees) => {
            this.submarine?.setRudderCommand(degrees);
            this.notifyCameraDirectorInput();
        });

        this.fullscreenButton = new FullscreenButton(this, width - 67, 72);
        this.muteButton = new MuteButton(this, width - 27, 72);
        this.versionBadge = new VersionBadge(this);

        // Splash screen inicial (Singleplayer / Multiplayer / Controles) + mapa de teclas (H)
        this.helpOverlay = new HelpOverlay(this, () => this.closeHelp());
        this.helpOverlay.setVisible(false);
        this.helpOpen = false;

        this.lobbyOverlay = new MultiplayerLobbyOverlay(this, {
            onJoined: (slotId, isHost) => {
                this.menuOpen = false;
                this.mainMenuOverlay.setVisible(false);
                const gameScene = this.scene.get('Game') as {
                    startMultiplayerSession?: (slotId: number, isHost: boolean) => void;
                };
                gameScene.startMultiplayerSession?.(slotId, isHost);
                proceduralAudio.stopSplashMusic();
                proceduralAudio.setGameplayPaused(false);
                this.scene.resume('Game');
            },
            onBack: () => {
                this.mainMenuOverlay.setVisible(true);
            },
            onFallbackSingleplayer: () => {
                session.mode = 'SINGLE';
                session.mpMock = false;
                this.menuOpen = false;
                this.mainMenuOverlay.setVisible(false);
                proceduralAudio.stopSplashMusic();
                proceduralAudio.setGameplayPaused(false);
                this.scene.resume('Game');
            }
        });

        this.mainMenuOverlay = new MainMenuOverlay(this, {
            onSingleplayer: () => {
                session.mode = 'SINGLE';
                session.mpMock = false;
                this.menuOpen = false;
                this.mainMenuOverlay.setVisible(false);
                proceduralAudio.stopSplashMusic();
                proceduralAudio.setGameplayPaused(false);
                this.scene.resume('Game');
            },
            onMultiplayer: () => {
                if (session.mpMock) {
                    this.menuOpen = false;
                    this.mainMenuOverlay.setVisible(false);
                    const gameScene = this.scene.get('Game') as { activateMpMock?: () => void };
                    gameScene.activateMpMock?.();
                    proceduralAudio.stopSplashMusic();
                    proceduralAudio.setGameplayPaused(false);
                    this.scene.resume('Game');
                    return;
                }
                this.mainMenuOverlay.setVisible(false);
                this.lobbyOverlay.open();
            },
            onControls: () => {
                this.mainMenuOverlay.setVisible(false);
                this.helpOpen = true;
                this.helpOverlay.setVisible(true);
            }
        });
        this.menuOpen = true;
        this.gameOverShown = false;
        this.restarting = false;
        this.gameOverOverlay = new GameOverOverlay(this, () => {
            if (session.mode === 'MULTI' && !session.mpMock) {
                this.gameOverShown = false;
                this.gameOverOverlay.hide();
                const gameScene = this.scene.get('Game') as {
                    respawnMultiplayer?: () => void;
                };
                gameScene.respawnMultiplayer?.();
                return;
            }
            if (this.restarting) return;
            this.restarting = true;
            this.gameOverOverlay.hide();
            this.scene.start('Game');
        });
        this.helpButton = new HelpButton(
            this,
            width - (this.fullscreenButton.visible ? 107 : 67),
            72,
            this.helpOpen,
            () => this.toggleHelp()
        );
        const logX = width - (this.fullscreenButton.visible ? 147 : 107);
        this.logbookButtonBg = this.add.graphics().setPosition(logX, 72).setDepth(1901);
        this.logbookButtonIcon = this.add.graphics().setPosition(logX, 72).setDepth(1902);
        this.logbookButtonHovered = false;
        this.redrawLogbookButton();

        this.logbookButtonHit = this.add
            .rectangle(logX, 72, 34, 22, 0xffffff, 0)
            .setDepth(1903)
            .setInteractive({ useHandCursor: true });
        this.logbookButtonHit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
            this.logbookButtonHovered = true;
            this.redrawLogbookButton();
        });
        this.logbookButtonHit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
            this.logbookButtonHovered = false;
            this.redrawLogbookButton();
        });
        this.logbookButtonHit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, () => {
            this.toggleLogbook();
        });
        this.logbookOverlay = new LogbookOverlay(this, () => {
            this.closeLogbook();
        });
        const onKeydownL = (ev: KeyboardEvent) => {
            if (ev.repeat) return;
            this.toggleLogbook();
        };
        this.input.keyboard?.on('keydown-L', onKeydownL);
        this.gunnerOverlay = new GunnerOverlay(this, {
            onEnter: () => this.requestGunnerCameraMode('GUNNER_88'),
            onEnterFlak: () => this.requestGunnerCameraMode('GUNNER_20'),
            onFire: () => this.submarine?.fireDeckGun(),
            onFlakTrigger: (held) => {
                this.flakTouchHeld = held;
                this.submarine?.setFlakTrigger(this.flakTouchHeld || this.flakSpaceHeld);
            },
            onCrashDive: () => {
                this.submarine?.triggerCrashDive();
                this.requestGunnerCameraMode('ORBIT_3P', true);
            },
            onReturnToOrbit: () => this.requestGunnerCameraMode('ORBIT_3P')
        });
        this.gunCrankControl = new GunCrankControl(this, (primaryDeg, secondaryValue, mode) => {
            if (mode === 'GUNNER_20') {
                this.submarine?.setFlakManualAim(primaryDeg, secondaryValue);
            } else {
                this.submarine?.setDeckGunManualAim(primaryDeg, secondaryValue);
            }
        });
        this.layoutHud(width, height);
        this.scene.pause('Game');
        proceduralAudio.setGameplayPaused(true);
        proceduralAudio.startSplashMusic();

        const onResize = (gameSize: Phaser.Structs.Size) => {
            this.layoutHud(gameSize.width, gameSize.height);
        };
        this.scale.on(Phaser.Scale.Events.RESIZE, onResize);

        this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            this.helpOpen = false;
            proceduralAudio.stopSplashMusic();
            proceduralAudio.setGameplayPaused(false);
            this.scale.off(Phaser.Scale.Events.RESIZE, onResize);
        });

        const gameScene = this.scene.get('Game');
        const onCombatMessage = (msg: CombatMessage) =>
            this.statusPanels.pushCrewMessage(
                msg.title,
                msg.color ?? CREW_DIALOGUE_COLORS.routine
            );
        const onDepthSync = (meters: number) => this.depthLever.setValue(meters, false);

        gameScene.events.on(COMBAT_MESSAGE_EVENT, onCombatMessage);
        gameScene.events.on(DEPTH_COMMAND_SYNC_EVENT, onDepthSync);

        this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            gameScene.events.off(COMBAT_MESSAGE_EVENT, onCombatMessage);
            gameScene.events.off(DEPTH_COMMAND_SYNC_EVENT, onDepthSync);
            this.input.keyboard?.off('keydown-L', onKeydownL);
        });

        if (this.input.keyboard) {
            this.cursors = this.input.keyboard.createCursorKeys();
            this.keys = this.input.keyboard.addKeys({
                W: Phaser.Input.Keyboard.KeyCodes.W,
                S: Phaser.Input.Keyboard.KeyCodes.S,
                A: Phaser.Input.Keyboard.KeyCodes.A,
                D: Phaser.Input.Keyboard.KeyCodes.D,
                Q: Phaser.Input.Keyboard.KeyCodes.Q,
                E: Phaser.Input.Keyboard.KeyCodes.E,
                C: Phaser.Input.Keyboard.KeyCodes.C,
                F: Phaser.Input.Keyboard.KeyCodes.F,
                V: Phaser.Input.Keyboard.KeyCodes.V,
                ESC: Phaser.Input.Keyboard.KeyCodes.ESC,
                P: Phaser.Input.Keyboard.KeyCodes.P,
                H: Phaser.Input.Keyboard.KeyCodes.H,
                M: Phaser.Input.Keyboard.KeyCodes.M,
                ONE: Phaser.Input.Keyboard.KeyCodes.ONE,
                TWO: Phaser.Input.Keyboard.KeyCodes.TWO,
                THREE: Phaser.Input.Keyboard.KeyCodes.THREE,
                SPACE: Phaser.Input.Keyboard.KeyCodes.SPACE
            }) as HudScene['keys'];
        }

        this.godCrosshairGfx = this.add.graphics().setDepth(950).setVisible(false);
        this.godModeLabel = this.add
            .text(this.scale.width * 0.5, this.scale.height * 0.5 + 24, 'GOD MODE [G]  WASD / SHIFT / MOUSE', {
                fontFamily: 'monospace',
                fontSize: '11px',
                color: '#7ef9c8',
                backgroundColor: '#0b1822aa',
                padding: { x: 6, y: 2 }
            })
            .setOrigin(0.5, 0)
            .setDepth(950)
            .setVisible(false);
    }

    public override update(_time: number, delta: number): void {
        const dt = Math.min(delta / 1000, 0.05);
        this.versionBadge?.updateFps(dt, this.game.loop.actualFps);

        if (!this.submarine) {
            return;
        }

        this.uiPulseTime += dt;
        if (this.keys?.M && Phaser.Input.Keyboard.JustDown(this.keys.M)) {
            proceduralAudio.toggleMute();
        }
        if (this.keys?.H && Phaser.Input.Keyboard.JustDown(this.keys.H)) {
            this.toggleHelp();
        }
        const { width, height } = this.scale;
        const t = this.submarine.getTelemetry();
        const tubes = this.submarine.getTorpedoStatus();
        const gun = this.submarine.getDeckGunStatus();
        const combatStatus = this.combat?.getCombatStatus();
        const flak = combatStatus?.flakGun ?? this.submarine.getFlakStatus();

        if (combatStatus?.gunnerCameraMode === 'GUNNER_88' || combatStatus?.gunnerCameraMode === 'GUNNER_20') {
            this.lastGunnerMode = combatStatus.gunnerCameraMode;
        }
        const cameraMode = combatStatus?.gunnerCameraMode ?? 'ORBIT_3P';
        const gunnerControlMode =
            cameraMode === 'GUNNER_20'
                ? 'GUNNER_20'
                : cameraMode === 'GUNNER_88'
                  ? 'GUNNER_88'
                  : this.lastGunnerMode;
        const gunnerActive =
            cameraMode !== 'ORBIT_3P' ||
            (combatStatus?.gunnerBlend ?? 0) > 0.001;
        if (!this.helpOpen && !this.menuOpen && !this.gameOverShown && !this.logbookOpen) {
            if (gunnerActive) {
                if (gunnerControlMode !== 'GUNNER_20') {
                    this.flakSpaceHeld = false;
                    this.flakTouchHeld = false;
                    this.submarine.setFlakTrigger(false);
                }
                this.handleGunnerKeyboard();
            } else {
                this.flakSpaceHeld = false;
                this.flakTouchHeld = false;
                this.submarine.setFlakTrigger(false);
                if (
                    this.keys?.V &&
                    Phaser.Input.Keyboard.JustDown(this.keys.V) &&
                    combatStatus?.canEnterGunnerCam
                ) {
                    this.requestGunnerCameraMode('GUNNER_88');
                }
                this.handleKeyboardToControls(dt);
            }
        } else {
            this.flakSpaceHeld = false;
            this.flakTouchHeld = false;
            this.submarine.setFlakTrigger(false);
        }

        const dmg = t.damage;
        const isSurface = t.depthState === 'SURFACE';
        const blockedAK = dmg.engines >= 1 || (isSurface && dmg.fuelPct <= 0);
        const blockedHF = dmg.engines >= 2 || (isSurface && dmg.fuelPct <= 0);
        this.throttleLever.updateStatus(t.propulsionMode, t.enginePower, blockedAK, blockedHF);
        this.depthLever.updateActualDepth(
            t.depthM,
            t.emergencySurfacing,
            dmg.pressureHull >= 1 || dmg.ballastHatch >= 1,
            dmg.pressureHull >= 2,
            dmg.ballastHatch >= 1 || dmg.pressureHull >= 1
        );
        this.rudderLever.updateActualRudderAngle(t.rudderAngleDeg);
        this.fireButton.updateStatus(tubes, combatStatus?.hasSolution ?? false, dt);
        const gunnerBlend = combatStatus?.gunnerBlend ?? 0;
        const thirdPersonVisible = cameraMode === 'ORBIT_3P' && gunnerBlend <= 0.08;
        const thirdPersonAlpha = thirdPersonVisible ? 1 - gunnerBlend : 0;
        this.throttleLever
            .setAlpha(thirdPersonAlpha)
            .setVisible(thirdPersonVisible)
            .setActive(thirdPersonVisible);
        this.depthLever
            .setAlpha(thirdPersonAlpha)
            .setVisible(thirdPersonVisible)
            .setActive(thirdPersonVisible);
        this.rudderLever
            .setAlpha(thirdPersonAlpha)
            .setVisible(thirdPersonVisible)
            .setActive(thirdPersonVisible);
        this.fireButton
            .setAlpha(thirdPersonAlpha)
            .setVisible(thirdPersonVisible)
            .setActive(thirdPersonVisible);
        this.gunnerOverlay.update(
            cameraMode,
            gunnerBlend,
            combatStatus?.canEnterGunnerCam ?? false,
            combatStatus?.canEnterFlakCam ?? false,
            gun,
            flak,
            combatStatus?.reticleTarget ?? null,
            combatStatus?.catalina ?? this.emptyCatalinaStatus,
            combatStatus?.catalinaScreen ?? this.hiddenCatalinaProjection,
            combatStatus?.activeLookoutCount ?? 0,
            dt,
            gunnerActive ? gunnerControlMode : cameraMode
        );
        const keyboardAimAxis = !this.helpOpen && gunnerActive
            ? (this.keys?.D?.isDown ? 1 : 0) - (this.keys?.A?.isDown ? 1 : 0)
            : 0;
        const keyboardRangeAxis = !this.helpOpen && gunnerActive
            ? (this.keys?.W?.isDown ? 1 : 0) - (this.keys?.S?.isDown ? 1 : 0)
            : 0;
        this.gunCrankControl.update(
            gunnerControlMode === 'GUNNER_20' ? flak.actualAzimuthDeg : gun.actualBearingDeg,
            gunnerControlMode === 'GUNNER_20' ? flak.desiredAzimuthDeg : gun.desiredBearingDeg,
            gunnerControlMode === 'GUNNER_20' ? flak.desiredElevationDeg : gun.rangeM,
            gunnerControlMode,
            dt,
            gunnerActive && gunnerBlend > 0.08,
            keyboardAimAxis,
            keyboardRangeAxis
        );
        this.gunCrankControl.setAlpha(Phaser.Math.Clamp(gunnerBlend * 2, 0, 1));

        this.compassBar.updateCompass(
            t.headingDeg,
            combatStatus?.compassMarkers ?? [],
            dt,
            t.depthState,
            combatStatus?.activeLookoutCount ?? 0,
            combatStatus?.corvetteMarkers ?? []
        );
        this.statusPanels.updateStatus(
            t,
            combatStatus?.shipsSunk ?? 0,
            combatStatus?.tonnage ?? 0,
            width,
            dt,
            combatStatus?.zoneLabel ?? 'MID-ATLANTIC GAP',
            combatStatus?.score
        );

        if (t.damage.isSinkingByFlooding && !this.gameOverShown) {
            if (cameraMode !== 'ORBIT_3P') {
                this.requestGunnerCameraMode('ORBIT_3P', true);
            }
            this.gameOverShown = true;
            this.gameOverOverlay.show(
                combatStatus?.shipsSunk ?? 0,
                combatStatus?.tonnage ?? 0
            );
            if (session.mode !== 'MULTI') {
                this.scene.pause('Game');
            }
        }

        this.updateDepthVisualFilter(width, height, t.depthState, combatStatus, dt);

        this.tacticalWorldGraphic.clear();
        this.tdcLockLabel.setVisible(false);
        for (let i = 0; i < this.lookoutLabels.length; i++) {
            this.lookoutLabels[i].setVisible(false);
        }

        if (combatStatus) {
            this.remoteCallsignLabels.update(combatStatus.remoteSubs, t.depthState);
            if (t.depthState === 'SURFACE' && combatStatus.lookoutSightings.length > 0) {
                this.drawLookoutVectorSignals(combatStatus.lookoutSightings, width, height);
            }
            if (combatStatus.tdc.active && t.periscopeExtension >= 0.65) {
                this.drawPeriscopeTdcRing(combatStatus.tdc, combatStatus.hasSolution);
            }
            if (combatStatus.hydrophone.active) {
                this.drawHydrophoneRing(combatStatus.hydrophone);
            }
            if (combatStatus.lorient.resupplyActive) {
                this.drawLorientResupplyBar(width, combatStatus.lorient.resupplyProgress);
            }
            this.crewDialogueRouter.update(
                t.depthState,
                t.periscopeExtension,
                t.throttleStage,
                combatStatus
            );
            this.updateCatalinaAlarmPill(combatStatus);
        }
    }

    private layoutHud(width: number, height: number): void {
        this.compassBar.setPosition(width / 2, 28);
        this.statusPanels.layout(width);
        this.alarmContainer.setPosition(width / 2, 74);

        this.throttleLever.setPosition(45, height - 76);
        this.depthLever.setPosition(120, height - 76);
        const rightColumnWidth = RudderLever.PANEL_W;
        const rightColumnCenterX = width - 12 - rightColumnWidth * 0.5;
        const stationGap = HudScene.STATION_BUTTON_GAP;
        const rudderTorpedoGap = Math.max(14, Math.min(20, height * 0.04));
        const stationVerticalGap = Math.max(8, Math.min(10, height * 0.022));
        const stationButtonWidth = (rightColumnWidth - stationGap) * 0.5;
        const stationButtonHeight = Phaser.Math.Clamp(height * 0.12, 42, 48);
        const torpedoButtonHeight = Phaser.Math.Clamp(height * 0.14, 48, 54);
        const rudderY =
            height -
            HudScene.RIGHT_COLUMN_BOTTOM_CLEARANCE -
            RudderLever.PANEL_H * 0.5;
        const torpedoY =
            rudderY -
            RudderLever.PANEL_H * 0.5 -
            rudderTorpedoGap -
            torpedoButtonHeight * 0.5;
        const stationY =
            torpedoY -
            torpedoButtonHeight * 0.5 -
            stationVerticalGap -
            stationButtonHeight * 0.5;
        this.fireButton.setPanelDimensions(rightColumnWidth, torpedoButtonHeight);
        this.fireButton.setPosition(rightColumnCenterX, torpedoY);
        this.rudderLever.setPosition(rightColumnCenterX, rudderY);
        this.fullscreenButton.setPosition(width - 67, 72);
        this.muteButton.setPosition(width - 27, 72);
        this.helpButton.setPosition(width - (this.fullscreenButton.visible ? 107 : 67), 72);
        const logX = width - (this.fullscreenButton.visible ? 147 : 107);
        this.logbookButtonBg.setPosition(logX, 72);
        this.logbookButtonIcon.setPosition(logX, 72);
        this.logbookButtonHit.setPosition(logX, 72);
        this.logbookOverlay.layout(width, height);
        this.gameOverOverlay.layout(width, height);
        this.gunnerOverlay.layout(
            width,
            height,
            rightColumnCenterX,
            stationY,
            stationButtonWidth,
            stationButtonHeight,
            stationGap
        );
        this.gunCrankControl.layout(width, height);

        this.versionBadge.layout(width, height);
        this.helpOverlay.layout(width, height);
        this.mainMenuOverlay.layout(width, height);
        this.lobbyOverlay.layout(width, height);
    }

    private updateDepthVisualFilter(
        width: number,
        height: number,
        state: DepthState,
        combatStatus: CombatStatus | undefined,
        dt: number
    ): void {
        const targetPeri = state === 'PERISCOPE' ? 1 : 0;
        const targetDeep = state === 'DEEP' ? 1 : 0;
        this.periscopeBlend = Phaser.Math.Linear(
            this.periscopeBlend,
            targetPeri,
            1 - Math.exp(-4.0 * dt)
        );
        this.deepVignetteBlend = Phaser.Math.Linear(
            this.deepVignetteBlend,
            targetDeep,
            1 - Math.exp(-3.5 * dt)
        );

        const g = this.depthOverlayGraphic;
        g.clear();

        if (this.periscopeBlend > 0.01) {
            g.fillStyle(0x0b5e68, 0.12 * this.periscopeBlend);
            g.fillRect(0, 0, width, height);
        }

        if (this.deepVignetteBlend > 0.01) {
            const b = this.deepVignetteBlend;
            g.fillStyle(0x020c14, 0.22 * b);
            g.fillRect(0, 0, width, height);

            const layers = [
                { thick: 100, alpha: 0.13 },
                { thick: 64, alpha: 0.17 },
                { thick: 34, alpha: 0.22 },
                { thick: 14, alpha: 0.28 }
            ];
            for (const l of layers) {
                g.lineStyle(l.thick, 0x01060b, l.alpha * b);
                g.strokeRect(l.thick * 0.5, l.thick * 0.5, width - l.thick, height - l.thick);
            }
        }

        if (combatStatus?.catalina.active && combatStatus.catalina.phase === 'approaching') {
            const alarmPulse = 0.5 + 0.5 * Math.sin(this.uiPulseTime * 9.5);
            g.lineStyle(6, 0xff261b, 0.1 + alarmPulse * 0.18);
            g.strokeRect(3, 3, width - 6, height - 6);
        }
    }

    private drawLookoutVectorSignals(
        sightings: LookoutSighting[],
        screenW: number,
        screenH: number
    ): void {
        const g = this.tacticalWorldGraphic;

        for (let idx = 0; idx < sightings.length && idx < this.lookoutLabels.length; idx++) {
            const s = sightings[idx];
            const identified = s.identified !== false;
            const isThreat = identified && s.kind === 'corvette';
            const mainCol = !identified ? 0xa8becf : isThreat ? 0xff6e5e : 0xffd76e;
            const accentCol = !identified ? 0xd2e1ec : isThreat ? 0xffb3a8 : 0xfff3c4;
            const textHex = !identified ? '#b8ccd9' : isThreat ? '#ff988c' : '#ffe48a';

            const phaseOffset = idx * 1.1;
            const fadeWave = 0.5 - 0.5 * Math.cos(this.uiPulseTime * 3.4 + phaseOffset);
            const isRecent = s.sinceSpottedSec < 8.0;
            const alpha = (isRecent ? 0.12 : 0.08) + (isRecent ? 0.82 : 0.56) * fadeWave;

            const ringCycle = (this.uiPulseTime * 0.6 + idx * 0.35) % 1;
            const ringAlpha = (1 - ringCycle) * (isRecent ? 0.58 : 0.34);

            const shortTitle = !identified
                ? `SMOKE ${s.cardinalPhrase}`
                : isThreat
                  ? `CORVETA ${s.cardinalPhrase}`
                  : s.cardinalPhrase;

            if (s.onScreen) {
                const cx = s.screenX;
                const cy = s.screenY - 5;

                g.lineStyle(1.3, mainCol, ringAlpha);
                g.strokeCircle(cx, cy, 13 + ringCycle * 20);

                // Colchetes vetoriais minimalistas
                const bHalf = 12 + fadeWave * 2;
                const arm = 5;
                g.lineStyle(1.6, mainCol, alpha);
                g.beginPath();
                g.moveTo(cx - bHalf, cy - bHalf + arm);
                g.lineTo(cx - bHalf, cy - bHalf);
                g.lineTo(cx - bHalf + arm, cy - bHalf);
                g.moveTo(cx + bHalf - arm, cy - bHalf);
                g.lineTo(cx + bHalf, cy - bHalf);
                g.lineTo(cx + bHalf, cy - bHalf + arm);
                g.moveTo(cx - bHalf, cy + bHalf - arm);
                g.lineTo(cx - bHalf, cy + bHalf);
                g.lineTo(cx - bHalf + arm, cy + bHalf);
                g.moveTo(cx + bHalf - arm, cy + bHalf);
                g.lineTo(cx + bHalf, cy + bHalf);
                g.lineTo(cx + bHalf, cy + bHalf - arm);
                g.strokePath();

                if (identified) {
                    this.drawVectorVesselGlyph(g, cx, cy - bHalf - 8, isThreat, mainCol, accentCol, alpha);
                } else {
                    g.lineStyle(1.3, mainCol, alpha);
                    g.strokeCircle(cx, cy - bHalf - 8, 2.5);
                }

                if (isRecent) {
                    const lbl = this.lookoutLabels[idx];
                    lbl.setVisible(true);
                    lbl.setText(shortTitle);
                    lbl.setColor(textHex);
                    lbl.setPosition(cx, cy - bHalf - 21);
                    lbl.setAlpha(0.18 + 0.76 * fadeWave);
                }
            } else {
                const edgePos = this.computeSafeEdgePosition(s.dirX, s.dirY, screenW, screenH);
                const ex = edgePos.x;
                const ey = edgePos.y;
                const ang = Math.atan2(s.dirY, s.dirX);

                g.lineStyle(1.3, mainCol, ringAlpha);
                g.strokeCircle(ex, ey, 14 + ringCycle * 16);

                g.fillStyle(0x071018, 0.35 * alpha + 0.12);
                g.fillCircle(ex, ey, 14);
                g.lineStyle(1.6, mainCol, alpha);
                g.strokeCircle(ex, ey, 14);

                if (identified) {
                    this.drawVectorVesselGlyph(g, ex, ey + 2, isThreat, mainCol, accentCol, alpha);
                } else {
                    g.lineStyle(1.3, mainCol, alpha);
                    g.strokeCircle(ex, ey + 2, 2.5);
                }

                const cosA = Math.cos(ang);
                const sinA = Math.sin(ang);
                const px = -sinA;
                const py = cosA;
                for (let c = 0; c < 2; c++) {
                    const tipDist = 20 + c * 5 + fadeWave * 2;
                    const backDist = tipDist - 4.5;
                    const wing = 4.5;
                    g.lineStyle(1.8 - c * 0.4, c === 0 ? accentCol : mainCol, alpha * (1 - c * 0.2));
                    g.beginPath();
                    g.moveTo(ex + cosA * backDist + px * wing, ey + sinA * backDist + py * wing);
                    g.lineTo(ex + cosA * tipDist, ey + sinA * tipDist);
                    g.lineTo(ex + cosA * backDist - px * wing, ey + sinA * backDist - py * wing);
                    g.strokePath();
                }

                const lbl = this.lookoutLabels[idx];
                lbl.setVisible(true);
                lbl.setText(shortTitle);
                lbl.setColor(textHex);
                lbl.setPosition(
                    Phaser.Math.Clamp(ex - cosA * 8, 72, screenW - 72),
                    Phaser.Math.Clamp(s.dirY > 0.45 ? ey - 24 : ey + 24, 62, screenH - 78)
                );
                lbl.setAlpha(0.2 + 0.72 * fadeWave);
            }
        }
    }

    private drawVectorVesselGlyph(
        g: Phaser.GameObjects.Graphics,
        x: number,
        y: number,
        isCorvette: boolean,
        mainCol: number,
        accentCol: number,
        alpha: number
    ): void {
        g.fillStyle(mainCol, alpha * 0.32);
        g.lineStyle(1.3, mainCol, alpha);
        g.beginPath();
        g.moveTo(x - 7.5, y);
        g.lineTo(x + 8, y);
        g.lineTo(x + 6, y + 3.2);
        g.lineTo(x - 6, y + 3.2);
        g.closePath();
        g.fillPath();
        g.strokePath();

        if (isCorvette) {
            g.beginPath();
            g.moveTo(x - 2.5, y);
            g.lineTo(x - 1, y - 3);
            g.lineTo(x + 2.5, y - 3);
            g.lineTo(x + 3, y);
            g.moveTo(x + 0.5, y - 3);
            g.lineTo(x + 0.5, y - 6);
            g.strokePath();
        } else {
            g.beginPath();
            g.moveTo(x - 3, y);
            g.lineTo(x - 3, y - 2.6);
            g.lineTo(x + 2.2, y - 2.6);
            g.lineTo(x + 2.2, y);
            g.moveTo(x + 0.4, y - 2.6);
            g.lineTo(x + 0.4, y - 4.8);
            g.strokePath();

            g.lineStyle(1.1, accentCol, alpha * 0.85);
            g.strokeCircle(x + 2.0, y - 6.2, 1.2);
            g.strokeCircle(x + 4.2, y - 7.5, 1.7);
        }
    }

    private computeSafeEdgePosition(
        dirX: number,
        dirY: number,
        screenW: number,
        screenH: number
    ): { x: number; y: number } {
        const cx = screenW * 0.5;
        const cy = screenH * 0.46;
        const minX = 56;
        const maxX = screenW - 56;
        const minY = 72;
        const maxY = screenH - 84;

        let tMin = Infinity;
        if (Math.abs(dirX) > 1e-4) {
            const tx = dirX > 0 ? (maxX - cx) / dirX : (minX - cx) / dirX;
            if (tx > 0) tMin = Math.min(tMin, tx);
        }
        if (Math.abs(dirY) > 1e-4) {
            const ty = dirY > 0 ? (maxY - cy) / dirY : (minY - cy) / dirY;
            if (ty > 0) tMin = Math.min(tMin, ty);
        }
        if (!Number.isFinite(tMin)) {
            tMin = 180;
        }

        let ex = cx + dirX * tMin;
        let ey = cy + dirY * tMin;

        if (ex < 170 && ey > screenH - 180) {
            ex = 170;
        }

        return {
            x: Phaser.Math.Clamp(ex, minX, maxX),
            y: Phaser.Math.Clamp(ey, minY, maxY)
        };
    }

    private drawPeriscopeTdcRing(tdc: PeriscopeTdcStatus, alignedWithSolution: boolean): void {
        const g = this.tacticalWorldGraphic;

        if (tdc.isLocked && tdc.leadScreen.visible) {
            const lx = tdc.leadScreen.x;
            const ly = tdc.leadScreen.y;
            const lineCol = alignedWithSolution ? 0x5cff8f : 0x5ce1e6;

            if (tdc.bowScreen.visible) {
                this.drawDashedHudLine(g, tdc.bowScreen.x, tdc.bowScreen.y, lx, ly, lineCol, 0.62, 12);
            }
            if (tdc.targetScreen.visible) {
                this.drawDashedHudLine(g, tdc.targetScreen.x, tdc.targetScreen.y, lx, ly, 0xffd26a, 0.38, 9);
            }

            g.lineStyle(1.5, lineCol, 0.85);
            g.strokeCircle(lx, ly, 10);
        }

        if (!tdc.targetScreen.visible) {
            return;
        }
        const { x, y } = tdc.targetScreen;
        if (y < 48 || y > this.scale.height - 68) {
            return;
        }

        const radius = 22;
        const baseColor = tdc.isLocked ? 0x5cff8f : tdc.lockProgress > 0.01 ? 0xffd257 : 0x5ce1e6;

        g.lineStyle(1.2, baseColor, tdc.isLocked ? 0.78 : 0.4);
        g.strokeCircle(x, y, radius + 3);

        if (tdc.lockProgress > 0.01 || tdc.isLocked) {
            const prog = tdc.isLocked ? 1 : tdc.lockProgress;
            const startRad = -Math.PI * 0.5;
            const endRad = startRad + prog * Math.PI * 2;
            g.lineStyle(2.6, tdc.isLocked ? 0x5cff8f : 0xffcf54, 0.92);
            g.beginPath();
            g.arc(x, y, radius, startRad, endRad, false);
            g.strokePath();

            this.tdcLockLabel.setVisible(true);
            this.tdcLockLabel.setPosition(x, y - radius - 12);
            this.tdcLockLabel.setText(tdc.isLocked ? 'TDC' : `${Math.round(prog * 100)}%`);
            this.tdcLockLabel.setColor(tdc.isLocked ? '#6dff9e' : '#ffd76e');
        }
    }

    private drawDashedHudLine(
        g: Phaser.GameObjects.Graphics,
        x0: number,
        y0: number,
        x1: number,
        y1: number,
        color: number,
        alpha: number,
        dashPx: number
    ): void {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const dist = Math.hypot(dx, dy);
        if (dist < 4) return;
        const steps = Math.min(48, Math.max(2, Math.floor(dist / dashPx)));
        g.lineStyle(1.5, color, alpha);
        for (let i = 0; i < steps; i += 2) {
            const t0 = i / steps;
            const t1 = Math.min(1, (i + 1) / steps);
            g.lineBetween(x0 + dx * t0, y0 + dy * t0, x0 + dx * t1, y0 + dy * t1);
        }
    }

    private drawHydrophoneRing(hydro: HydrophoneOverlayData): void {
        drawHydrophoneOverlay(this.tacticalWorldGraphic, hydro, this.uiPulseTime);
    }

    private drawLorientResupplyBar(screenW: number, progress: number): void {
        const g = this.tacticalWorldGraphic;
        const barW = 164;
        const barH = 3.5;
        const x0 = screenW * 0.5 - barW * 0.5;
        const y0 = 72;
        g.fillStyle(0x07141c, 0.85);
        g.fillRoundedRect(x0 - 1, y0 - 1, barW + 2, barH + 2, 2);
        g.fillStyle(0x6dff9e, 0.95);
        g.fillRoundedRect(x0, y0, barW * Phaser.Math.Clamp(progress, 0, 1), barH, 1.5);
    }

    private redrawLogbookButton(): void {
        const active = this.logbookButtonHovered || this.logbookOpen;
        const bg = this.logbookButtonBg;
        bg.clear();
        bg.fillStyle(active ? 0x102230 : 0x071018, active ? 0.62 : 0.38);
        bg.lineStyle(0.85, active ? 0x62b6d9 : 0x4b687c, active ? 0.72 : 0.34);
        bg.fillRoundedRect(-17, -11, 34, 22, 5);
        bg.strokeRoundedRect(-17, -11, 34, 22, 5);

        const ic = this.logbookButtonIcon;
        ic.clear();
        ic.lineStyle(1.4, 0x7fe4ff, active ? 0.95 : 0.78);
        ic.strokeRect(-6, -5.5, 12, 11);
        ic.lineBetween(0, -5.5, 0, 5.5);
        ic.lineBetween(-4, -2.5, -1.5, -2.5);
        ic.lineBetween(-4, 0.5, -1.5, 0.5);
        ic.lineBetween(1.5, -2.5, 4, -2.5);
        ic.lineBetween(1.5, 0.5, 4, 0.5);
    }



    private createCatalinaAlarmPill(x: number, y: number): void {
        this.alarmContainer = this.add.container(x, y);
        this.alarmBgGraphic = this.add.graphics();
        this.alarmText = this.add
            .text(0, -1, '', {
                fontFamily: 'monospace',
                fontSize: '10px',
                fontStyle: 'bold',
                color: '#ffffff'
            })
            .setOrigin(0.5);

        this.alarmContainer.add([this.alarmBgGraphic, this.alarmText]);
        this.alarmContainer.setVisible(false);
    }

    private updateCatalinaAlarmPill(cs: CombatStatus): void {
        this.alarmContainer.setVisible(false);
        const cat = cs.catalina;
        if (!cat.active || cat.phase === 'departing') {
            this.lastAlarmPhase = '';
            return;
        }

        if (cat.phase !== this.lastAlarmPhase) {
            this.lastAlarmPhase = cat.phase;
            const brgText = Math.round(cat.bearingDeg).toString().padStart(3, '0');
            if (
                cat.phase === 'approaching' ||
                cat.phase === 'outbound_straight' ||
                cat.phase === 'turn_to_reengage'
            ) {
                this.statusPanels.pushCrewMessage(
                    `LOOKOUT: ALARM! Catalina at ${brgText}°!`,
                    CREW_DIALOGUE_COLORS.critical
                );
            } else if (cat.phase === 'attacking') {
                this.statusPanels.pushCrewMessage(
                    getCrewDialogue('catalinaAttack'),
                    CREW_DIALOGUE_COLORS.critical
                );
            }
        }
    }

    private toggleLogbook(): void {
        if (this.menuOpen || this.gameOverShown) return;
        if (this.logbookOpen) {
            this.closeLogbook();
            return;
        }
        if (this.helpOpen) {
            this.closeHelp();
        }
        const cs = this.combat?.getCombatStatus();
        if (!cs) return;
        this.logbookOpen = true;
        this.redrawLogbookButton();
        this.logbookOverlay.show(cs.score, cs.logEntries);
        if (session.mode !== 'MULTI') {
            this.scene.pause('Game');
            proceduralAudio.setGameplayPaused(true);
        }
        this.game.events.emit(HELP_PAUSE_EVENT, true);
    }

    private closeLogbook(): void {
        if (!this.logbookOpen) return;
        this.logbookOpen = false;
        this.redrawLogbookButton();
        this.logbookOverlay.hide();
        if (!this.helpOpen && !this.gameOverShown) {
            if (session.mode !== 'MULTI') {
                proceduralAudio.setGameplayPaused(false);
                this.scene.resume('Game');
            }
            this.game.events.emit(HELP_PAUSE_EVENT, false);
        }
    }

    private toggleHelp(): void {
        if (this.gameOverShown) return;
        if (this.helpOpen) {
            this.closeHelp();
            return;
        }
        this.helpOpen = true;
        if (this.menuOpen) {
            this.mainMenuOverlay.setVisible(false);
        }
        this.helpOverlay.setVisible(true);
        this.helpButton.setOpen(true);
        if (session.mode !== 'MULTI') {
            this.scene.pause('Game');
            proceduralAudio.setGameplayPaused(true);
            proceduralAudio.startSplashMusic();
        }
    }

    private closeHelp(): void {
        if (!this.helpOpen) return;
        this.helpOpen = false;
        this.helpOverlay.setVisible(false);
        this.helpButton.setOpen(false);
        if (this.menuOpen) {
            this.mainMenuOverlay.setVisible(true);
            return;
        }
        if (session.mode !== 'MULTI') {
            proceduralAudio.stopSplashMusic();
            proceduralAudio.setGameplayPaused(false);
            this.scene.resume('Game');
        }
    }

    private requestGunnerCameraMode(mode: GunnerCameraMode, emergencyExit = false): void {
        this.notifyCameraDirectorInput();
        this.scene.get('Game').events.emit(GUNNER_CAMERA_MODE_EVENT, mode, emergencyExit);
    }

    private notifyCameraDirectorInput(): void {
        this.scene.get('Game').events.emit(CAMERA_DIRECTOR_INPUT_EVENT);
    }

    private handleGunnerKeyboard(): void {
        if (
            (this.keys?.V && Phaser.Input.Keyboard.JustDown(this.keys.V)) ||
            (this.keys?.ESC && Phaser.Input.Keyboard.JustDown(this.keys.ESC))
        ) {
            this.requestGunnerCameraMode('ORBIT_3P');
            return;
        }
        if (this.keys?.C && Phaser.Input.Keyboard.JustDown(this.keys.C)) {
            this.submarine?.triggerCrashDive();
            this.requestGunnerCameraMode('ORBIT_3P', true);
            return;
        }
        if (this.lastGunnerMode === 'GUNNER_20') {
            this.flakSpaceHeld =
                (this.keys?.SPACE?.isDown ?? false) ||
                (this.keys?.F?.isDown ?? false);
            this.submarine?.setFlakTrigger(this.flakTouchHeld || this.flakSpaceHeld);
        } else {
            this.flakSpaceHeld = false;
            this.submarine?.setFlakTrigger(this.flakTouchHeld);
            if (this.keys?.F && Phaser.Input.Keyboard.JustDown(this.keys.F)) {
                this.submarine?.fireDeckGun();
            }
        }
    }

    private handleKeyboardToControls(dt: number): void {
        const godMode =
            (this.scene.get('Game') as { isGodMode?: () => boolean } | null)?.isGodMode?.() ??
            false;
        if (this.godCrosshairGfx && this.godModeLabel) {
            this.godCrosshairGfx.setVisible(godMode);
            this.godModeLabel.setVisible(godMode);
            if (godMode) {
                const cx = this.scale.width * 0.5;
                const cy = this.scale.height * 0.5;
                this.godCrosshairGfx.clear();
                this.godCrosshairGfx.lineStyle(1.5, 0x7ef9c8, 0.9);
                this.godCrosshairGfx.lineBetween(cx - 12, cy, cx - 4, cy);
                this.godCrosshairGfx.lineBetween(cx + 4, cy, cx + 12, cy);
                this.godCrosshairGfx.lineBetween(cx, cy - 12, cx, cy - 4);
                this.godCrosshairGfx.lineBetween(cx, cy + 4, cx, cy + 12);
                this.godCrosshairGfx.strokeCircle(cx, cy, 3);
                this.godModeLabel.setPosition(cx, cy + 20);
                return;
            }
        }

        const keyUp = this.cursors?.up ? Phaser.Input.Keyboard.JustDown(this.cursors.up) : false;
        const keyDown = this.cursors?.down ? Phaser.Input.Keyboard.JustDown(this.cursors.down) : false;
        const keyW = this.keys?.W ? Phaser.Input.Keyboard.JustDown(this.keys.W) : false;
        const keyS = this.keys?.S ? Phaser.Input.Keyboard.JustDown(this.keys.S) : false;
        if (keyUp || keyW) {
            this.throttleLever.step(1);
        }
        if (keyDown || keyS) {
            this.throttleLever.step(-1);
        }

        const left = (this.cursors?.left.isDown ?? false) || (this.keys?.A.isDown ?? false);
        const right = (this.cursors?.right.isDown ?? false) || (this.keys?.D.isDown ?? false);

        const rudderDir = (right ? 1 : 0) - (left ? 1 : 0);
        if (rudderDir !== 0) {
            this.rudderLever.setValue(
                this.rudderLever.getValue() +
                    rudderDir * CONTROLS_CONFIG.rudder.keyRateDegPerSec * dt,
                true
            );
        }
        this.rudderLever.updateAutoCenter(dt, rudderDir !== 0);

        // Níveis fixos de profundidade: Q sobe um nível (50->15->0), E desce um nível (0->15->50) ou E+E = Crash Dive
        if (this.keys?.Q && Phaser.Input.Keyboard.JustDown(this.keys.Q)) {
            this.depthLever.stepLevel(-1);
        }
        if (this.keys?.E && Phaser.Input.Keyboard.JustDown(this.keys.E)) {
            const nowMs = this.time.now;
            if (nowMs - this.lastETapTimeMs <= 320) {
                this.lastETapTimeMs = -1000;
                this.depthLever.setValue(Submarine3D.DEEP_DEPTH_M, false);
                this.submarine?.triggerCrashDive();
                this.notifyCameraDirectorInput();
            } else {
                this.lastETapTimeMs = nowMs;
                this.depthLever.stepLevel(1);
            }
        }

        // Atalhos diretos 1=0m, 2=15m (PER), 3=50m (DEEP)
        if (this.keys?.ONE && Phaser.Input.Keyboard.JustDown(this.keys.ONE)) {
            this.depthLever.setValue(0, true);
        }
        if (this.keys?.TWO && Phaser.Input.Keyboard.JustDown(this.keys.TWO)) {
            this.depthLever.setValue(Submarine3D.PERISCOPE_DEPTH_M, true);
        }
        if (this.keys?.THREE && Phaser.Input.Keyboard.JustDown(this.keys.THREE)) {
            this.depthLever.setValue(Submarine3D.DEEP_DEPTH_M, true);
        }

        if (this.keys?.C && Phaser.Input.Keyboard.JustDown(this.keys.C)) {
            this.submarine?.triggerCrashDive();
            this.notifyCameraDirectorInput();
        }
        if (this.keys?.SPACE && Phaser.Input.Keyboard.JustDown(this.keys.SPACE)) {
            this.fireButton.triggerFire();
        }
        if (this.keys?.P && Phaser.Input.Keyboard.JustDown(this.keys.P)) {
            const gameScene = this.scene.get('Game') as { triggerCatalinaForTest?: () => void };
            gameScene.triggerCatalinaForTest?.();
        }
    }
}
