import Phaser from 'phaser';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { CameraController } from '../engine3d/CameraController';
import {
    CREW_DIALOGUE_COLORS,
    getCrewDialogue
} from '../config/crewDialogueConfig';
import { Effects3D } from '../engine3d/Effects3D';
import { buildBox } from '../engine3d/Geometry3D';
import { Corvette3D } from '../entities/Corvette3D';
import { DeckGunSystem, ShellTargetable } from '../entities/DeckGunSystem';
import { FlakGunSystem } from '../entities/FlakGunSystem';
import { NorthAtlanticMap3D } from '../entities/NorthAtlanticMap3D';
import { RemoteSubmarine3D } from '../entities/RemoteSubmarine3D';
import { Submarine3D } from '../entities/Submarine3D';
import { ShipHitResult, TargetShip3D } from '../entities/TargetShip3D';
import { TorpedoSystem, TorpedoTargetable } from '../entities/TorpedoSystem';
import { netSession } from '../net/NetSession';
import { computeMultiplayerSpawn, testSubHullCircleHit, type SpawnPoseOut } from '../net/MultiplayerRules';
import {
    FIRE_WEAPON_CATALINA_BOMB,
    FIRE_WEAPON_CATALINA_STRAFE,
    FIRE_WEAPON_CORVETTE_SHELL,
    FIRE_WEAPON_GUN88,
    FIRE_WEAPON_TORPEDO
} from '../net/protocol';
import { session } from '../net/SessionContext';
import {
    COMBAT_MESSAGE_EVENT,
    CAMERA_DIRECTOR_INPUT_EVENT,
    CombatMessage,
    CombatStatus,
    CombatStatusProvider,
    DEPTH_COMMAND_SYNC_EVENT,
    GUNNER_CAMERA_MODE_EVENT,
    GunnerCameraMode,
    FlakHitResult
} from '../GameTypes';
import { proceduralAudio } from '../ProceduralAudio';
import { AtlanticEncounterDirector } from '../systems/AtlanticEncounterDirector';
import { CombatAndAudioBridge } from '../systems/CombatAndAudioBridge';
import { CombatStatusAssembler } from '../systems/CombatStatusAssembler';
import { NetworkSyncSystem } from '../systems/NetworkSyncSystem';
import { FireControlSystem } from '../systems/FireControlSystem';
import { PatrolLogbookSystem, formatTonnage } from '../systems/PatrolLogbookSystem';
import { TacticalSensorsSystem } from '../systems/TacticalSensorsSystem';

/**
 * Cena principal 3D (orquestradora): conecta o motor WebGL (`ArcadeWorld3D`), entidades e
 * subsistemas táticos (`OrbitCameraController`, `AtlanticEncounterDirector`, `FireControlSystem`,
 * `TacticalSensorsSystem` e `CombatAndAudioBridge`) à `HudScene`.
 */
export class Game extends Phaser.Scene implements CombatStatusProvider {
    private world3d!: ArcadeWorld3D;
    private fx!: Effects3D;
    private atlanticMap!: NorthAtlanticMap3D;
    private submarine!: Submarine3D;
    private torpedoes!: TorpedoSystem;
    private deckGun!: DeckGunSystem;
    private flakGun!: FlakGunSystem;
    private seabedNode!: Node3D;

    private cameraController!: CameraController;
    private director!: AtlanticEncounterDirector;
    private fireControl!: FireControlSystem;
    private sensors!: TacticalSensorsSystem;
    private combatBridge!: CombatAndAudioBridge;
    private logbook!: PatrolLogbookSystem;
    private combatStatusAssembler!: CombatStatusAssembler;
    private networkSync!: NetworkSyncSystem;
    private readonly remoteSubmarines: RemoteSubmarine3D[] = [];
    private readonly allWeaponTargets: Array<TorpedoTargetable & ShellTargetable> = [];
    private mpMockActive = false;
    private mpMockTimeSec = 0;

    private godMode = false;
    private godYaw = 0;
    private godPitch = -0.15;
    private readonly godPos = new Phaser.Math.Vector3();
    private godLastPointerX = -1;
    private godLastPointerY = -1;
    private godKeys: {
        W: Phaser.Input.Keyboard.Key;
        S: Phaser.Input.Keyboard.Key;
        A: Phaser.Input.Keyboard.Key;
        D: Phaser.Input.Keyboard.Key;
        SHIFT: Phaser.Input.Keyboard.Key;
    } | null = null;

    private readonly boundEmitCombatMessage = (msg: CombatMessage): void => {
        this.events.emit(COMBAT_MESSAGE_EVENT, msg);
    };
    private bgWorker: Worker | null = null;
    private bgWorkerUrl: string | null = null;
    private bgFallbackTimer: number | null = null;
    private bgLastTickMs = 0;
    private readonly boundOnVisibilityChange = (): void => {
        this.handleVisibilityChange();
    };
    private readonly boundAddCameraShake = (amount: number): void => {
        this.cameraController.addShake(amount);
    };
    private readonly boundNotifySunkTracked = (): void => {
        this.fireControl.notifyVesselSunkIfTracked();
        this.director.syncPlayerSunkFreighters();
    };
    private readonly boundTorpedoHit = (
        hitRes: ShipHitResult,
        hx: number,
        _hy: number,
        hz: number
    ): void => {
        const remote = this.findRemoteSubAt(hx, hz, 1.4);
        if (remote) {
            this.fx.surfaceExplosion(hx, hz, 1.0);
            const dist = Math.hypot(hx - this.submarine.x, hz - this.submarine.z);
            proceduralAudio.playExplosion(1.0, dist);
            this.networkSync.submitFriendlyFireClaim(remote.slotId, 0, hx, hz, 45);
            return;
        }
        if (session.mode === 'MULTI' && !session.isHost && !session.mpMock) {
            let bestKind = -1;
            let bestIdx = -1;
            let bestDist = 100;
            for (let i = 0; i < this.director.freighters.length; i++) {
                const f = this.director.freighters[i];
                if (f.state === 'sunk') continue;
                const d = Math.hypot(f.x - hx, f.z - hz);
                if (d < bestDist) {
                    bestDist = d;
                    bestKind = 0;
                    bestIdx = i;
                }
            }
            for (let i = 0; i < this.director.corvettes.length; i++) {
                const cv = this.director.corvettes[i];
                if (cv.state === 'sunk') continue;
                const d = Math.hypot(cv.x - hx, cv.z - hz);
                if (d < bestDist) {
                    bestDist = d;
                    bestKind = 1;
                    bestIdx = i;
                }
            }
            if (bestIdx >= 0) {
                this.fx.surfaceExplosion(hx, hz, 1.0);
                proceduralAudio.playExplosion(
                    1.0,
                    Math.hypot(hx - this.submarine.x, hz - this.submarine.z)
                );
                netSession.sendHitClaim(bestKind, bestIdx, 0, hx, hz, 45);
            }
            return;
        }
        this.combatBridge.handleShipHit(
            this.submarine,
            hitRes,
            'TORPEDO',
            hx,
            hz,
            this.boundNotifySunkTracked
        );
    };
    private readonly boundTorpedoObstacleHit = (
        ox: number,
        _oy: number,
        oz: number
    ): void => {
        this.cameraController.addShake(0.55);
        const dist = Math.hypot(ox - this.submarine.x, oz - this.submarine.z);
        proceduralAudio.playExplosion(0.75, dist);
    };
    private readonly boundDeckGunHit = (
        hitRes: ShipHitResult,
        hx: number,
        hz: number
    ): void => {
        const remote = this.findRemoteSubAt(hx, hz, 4.4);
        if (remote) {
            this.fx.surfaceExplosion(hx, hz, 0.7);
            const dist = Math.hypot(hx - this.submarine.x, hz - this.submarine.z);
            proceduralAudio.playExplosion(0.8, dist);
            this.networkSync.submitFriendlyFireClaim(remote.slotId, 1, hx, hz, 22);
            return;
        }
        if (session.mode === 'MULTI' && !session.isHost && !session.mpMock) {
            let bestKind = -1;
            let bestIdx = -1;
            let bestDist = 100;
            for (let i = 0; i < this.director.freighters.length; i++) {
                const f = this.director.freighters[i];
                if (f.state === 'sunk') continue;
                const d = Math.hypot(f.x - hx, f.z - hz);
                if (d < bestDist) {
                    bestDist = d;
                    bestKind = 0;
                    bestIdx = i;
                }
            }
            for (let i = 0; i < this.director.corvettes.length; i++) {
                const cv = this.director.corvettes[i];
                if (cv.state === 'sunk') continue;
                const d = Math.hypot(cv.x - hx, cv.z - hz);
                if (d < bestDist) {
                    bestDist = d;
                    bestKind = 1;
                    bestIdx = i;
                }
            }
            if (bestIdx >= 0) {
                this.fx.surfaceExplosion(hx, hz, 0.7);
                proceduralAudio.playExplosion(
                    0.8,
                    Math.hypot(hx - this.submarine.x, hz - this.submarine.z)
                );
                netSession.sendHitClaim(bestKind, bestIdx, 1, hx, hz, 22);
            }
            return;
        }
        this.combatBridge.handleShipHit(
            this.submarine,
            hitRes,
            '88MM',
            hx,
            hz,
            this.boundNotifySunkTracked
        );
    };
    private readonly boundDeckGunSplash = (sx: number, sz: number): void => {
        const dist = Math.hypot(sx - this.submarine.x, sz - this.submarine.z);
        if (this.atlanticMap.isPointOnLand(sx, sz)) {
            this.fx.surfaceExplosion(sx, sz, 0.45);
            proceduralAudio.playExplosion(0.6, dist);
        } else {
            const camera = this.world3d.cameraEye;
            const waterY = this.world3d.getWaveHeightAt(sx, sz);
            const acousticDistance = Math.hypot(
                sx - camera.x,
                waterY - camera.y,
                sz - camera.z
            );
            proceduralAudio.playWaterSplash(
                0.88,
                dist,
                Math.max(0.03, acousticDistance / 343)
            );
        }
    };
    private readonly boundDeckGunObstacleHit = (ox: number, oz: number): void => {
        const dist = Math.hypot(ox - this.submarine.x, oz - this.submarine.z);
        proceduralAudio.playExplosion(0.62, dist);
    };
    private readonly boundFlakHit = (
        result: FlakHitResult,
        _x: number,
        _y: number,
        _z: number
    ): void => {
        if (session.mode === 'MULTI' && !session.isHost && !session.mpMock) {
            let bestIdx = -1;
            let bestDist = 140;
            for (let i = 0; i < this.director.catalinas.length; i++) {
                const cat = this.director.catalinas[i];
                if (!cat.isInScene) continue;
                const d = Math.hypot(cat.x - _x, cat.z - _z);
                if (d < bestDist) {
                    bestDist = d;
                    bestIdx = i;
                }
            }
            if (bestIdx >= 0) {
                proceduralAudio.playFlakImpact();
                netSession.sendHitClaim(3, bestIdx, 2, _x, _z, 1);
            }
            return;
        }
        this.combatBridge.handleCatalinaFlakHit(result);
    };
    private readonly boundFlakRemoteSubHit = (
        remote: RemoteSubmarine3D,
        x: number,
        z: number
    ): void => {
        proceduralAudio.playFlakImpact();
        this.networkSync.submitFriendlyFireClaim(remote.slotId, 2, x, z, 2);
    };

    private readonly gunnerPreviewPose = {
        muzzleX: 0,
        muzzleY: 0,
        muzzleZ: 0,
        targetX: 0,
        targetZ: 0,
        elevationRad: 0
    };
    private readonly spawnScratch: SpawnPoseOut = { x: 0, z: 0, headingRad: 0 };

    constructor() {
        super('Game');
    }

    public create(): void {
        this.godMode = false;
        this.mpMockActive = false;
        this.mpMockTimeSec = 0;
        proceduralAudio.setGameplayActive(true);

        this.world3d = new ArcadeWorld3D(this);
        this.fx = new Effects3D(this.world3d);

        // Leito marinho amplo com grade espacial acompanhando a câmera
        this.world3d.registerGeometry('env-seabed', buildBox(1400, 0.4, 1400));
        this.seabedNode = this.world3d.addMesh(
            'env-seabed',
            0x091b24,
            0,
            CameraController.SEABED_Y,
            0
        );
        this.seabedNode.grid = true;

        // Mapa Arcade do Atlântico Norte contínuo Oeste–Leste (Costa EUA, Grã-Bretanha, França/Lorient)
        this.atlanticMap = new NorthAtlanticMap3D(this.world3d);

        // Submarino U-Boot Type VIIC iniciando próximo a Lorient (Bunkers Keroman), proa para Oeste
        const initialSpawn = session.mpMock
            ? BALANCE_CONFIG.multiplayer.spawnSlots[0]
            : {
                  x: BALANCE_CONFIG.encounters.lorientSpawnX,
                  z: BALANCE_CONFIG.encounters.lorientSpawnZ,
                  headingDeg: BALANCE_CONFIG.encounters.lorientSpawnHeadingDeg
              };
        this.submarine = new Submarine3D(
            this.world3d,
            this.fx,
            initialSpawn.x,
            initialSpawn.z
        );
        this.submarine.headingRad = Phaser.Math.Angle.Wrap(
            Phaser.Math.DegToRad(initialSpawn.headingDeg)
        );

        // Pool fixo de até 4 U-Boots remotos (Zero-GC; ocultos no Singleplayer)
        this.remoteSubmarines.length = 0;
        for (let i = 0; i < BALANCE_CONFIG.multiplayer.maxPlayers - 1; i++) {
            this.remoteSubmarines.push(new RemoteSubmarine3D(this.world3d, this.fx));
        }
        this.networkSync = new NetworkSyncSystem(this.remoteSubmarines);
        this.networkSync.bind();
        if (session.mpMock) {
            this.activateMpMock();
        }

        // Sistemas de armas (Torpedos + Canhão 88mm)
        this.torpedoes = new TorpedoSystem(this.world3d, this.fx);
        this.deckGun = new DeckGunSystem(this.world3d, this.fx);
        this.flakGun = new FlakGunSystem(this.world3d, this.fx);

        // Subsistemas táticos modulares
        this.fireControl = new FireControlSystem(this.world3d, this.submarine.headingRad);
        this.sensors = new TacticalSensorsSystem(
            this.world3d,
            AtlanticEncounterDirector.MAX_FREIGHTERS,
            AtlanticEncounterDirector.MAX_CORVETTES,
            AtlanticEncounterDirector.MAX_CATALINAS
        );
        this.cameraController = new CameraController(
            this,
            this.world3d,
            this.submarine.headingRad
        );
        this.logbook = new PatrolLogbookSystem();
        this.combatBridge = new CombatAndAudioBridge(
            this.world3d,
            this.fx,
            this.atlanticMap,
            this.logbook,
            this.boundEmitCombatMessage,
            this.boundAddCameraShake
        );
        this.director = new AtlanticEncounterDirector(
            this.world3d,
            this.fx,
            this.atlanticMap,
            this.submarine,
            {
                onCombatMessage: this.boundEmitCombatMessage,
                onCameraShake: this.boundAddCameraShake,
                onResetFreighterSpot: (idx) => this.sensors.resetFreighterSpot(idx),
                onResetCorvetteSpot: (idx) => this.sensors.resetCorvetteSpot(idx),
                onCorvetteShellImpact: (x, z) => {
                    this.combatBridge.handleCorvetteShellImpact(this.submarine, x, z);
                    this.networkSync.notifyHostAiImpact('corvette_shell', x, z);
                },
                onStrafeCrewHit: (x, z) => {
                    const remoteHit = this.networkSync.notifyHostAiImpact('catalina_strafe', x, z);
                    const localHit =
                        Math.hypot(x - this.submarine.x, z - this.submarine.z) <= 28
                            ? this.combatBridge.inflictExposedCrewCasualty(this.submarine, x, z)
                            : false;
                    return localHit || remoteHit;
                },
                onBombDetonated: (x, z) => {
                    this.combatBridge.handleAerialBombDetonated(this.submarine, x, z);
                    this.networkSync.notifyHostAiImpact('catalina_bomb', x, z);
                },
                onCorvetteShellFired: (corvetteIdx, mx, my, mz, bearingRad, flightDist) => {
                    if (session.mode === 'MULTI' && session.isHost && !session.mpMock) {
                        netSession.sendFire(
                            FIRE_WEAPON_CORVETTE_SHELL,
                            corvetteIdx,
                            mx,
                            my,
                            mz,
                            bearingRad,
                            flightDist
                        );
                    }
                },
                onCatalinaBombReleased: (catalinaIdx, x, y, z, headingRad, inheritSpeed) => {
                    if (session.mode === 'MULTI' && session.isHost && !session.mpMock) {
                        netSession.sendFire(
                            FIRE_WEAPON_CATALINA_BOMB,
                            catalinaIdx,
                            x,
                            y,
                            z,
                            headingRad,
                            inheritSpeed
                        );
                    }
                },
                onCatalinaStrafeFired: (catalinaIdx, x, y, z, yawRad, pitchRad) => {
                    if (session.mode === 'MULTI' && session.isHost && !session.mpMock) {
                        netSession.sendFire(
                            FIRE_WEAPON_CATALINA_STRAFE,
                            catalinaIdx,
                            x,
                            y,
                            z,
                            yawRad,
                            pitchRad
                        );
                    }
                },
                onLorientResupplyComplete: () => {
                    const crewAlive = 6 - this.submarine.getLostCombatCrewCount();
                    const res = this.logbook.commitPatrolAtLorient(crewAlive, 6);
                    if (res.committed) {
                        this.combatBridge.shipsSunk = 0;
                        this.combatBridge.tonnage = 0;
                        this.boundEmitCombatMessage({
                            title: `LORIENT: Patrol #${res.completedPatrolNumber} (+${formatTonnage(res.totalAdded)}, bonus +${res.bonusPct}%)`,
                            color: CREW_DIALOGUE_COLORS.success
                        });
                    }
                }
            }
        );
        for (let i = 0; i < this.director.catalinas.length; i++) {
            const cat = this.director.catalinas[i];
            cat.onSuppressed = () => this.combatBridge.handleCatalinaSuppressed();
            cat.onShotDown = (x, z) => {
                this.director.notifyCatalinaShotDown(i);
                this.combatBridge.handleCatalinaShotDown(this.submarine, x, z);
            };
        }

        this.wireSubmarineCallbacks();
        this.allWeaponTargets.length = 0;
        for (let i = 0; i < this.director.allShipTargets.length; i++) {
            this.allWeaponTargets.push(this.director.allShipTargets[i]);
        }
        for (let i = 0; i < this.remoteSubmarines.length; i++) {
            this.allWeaponTargets.push(this.remoteSubmarines[i]);
        }
        this.networkSync.setDirector(this.director, this.boundEmitCombatMessage, this.logbook);
        this.networkSync.setCombatSystems(
            this.torpedoes,
            this.deckGun,
            this.flakGun,
            this.combatBridge
        );
        this.combatStatusAssembler = new CombatStatusAssembler({
            world3d: this.world3d,
            submarine: this.submarine,
            remoteSubmarines: this.remoteSubmarines,
            director: this.director,
            fireControl: this.fireControl,
            sensors: this.sensors,
            cameraController: this.cameraController,
            combatBridge: this.combatBridge,
            logbook: this.logbook
        });

        this.world3d.setSkyAnchor(this.submarine.x, this.submarine.z);
        this.world3d.setSkyAndCloudsVisible(true);
        this.cameraController.update(0.016, this.submarine, true);

        if (this.input.keyboard) {
            this.godKeys = this.input.keyboard.addKeys({
                W: Phaser.Input.Keyboard.KeyCodes.W,
                S: Phaser.Input.Keyboard.KeyCodes.S,
                A: Phaser.Input.Keyboard.KeyCodes.A,
                D: Phaser.Input.Keyboard.KeyCodes.D,
                SHIFT: Phaser.Input.Keyboard.KeyCodes.SHIFT
            }) as Game['godKeys'];
            this.input.keyboard.on('keydown-G', (ev: KeyboardEvent) => {
                if (ev.repeat) return;
                const tag = (ev.target as HTMLElement | null)?.tagName;
                if (tag === 'INPUT' || tag === 'TEXTAREA') return;
                this.toggleGodMode();
            });
        }
        this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
            if (!this.godMode) return;
            if (this.godLastPointerX >= 0 && this.godLastPointerY >= 0) {
                const dx = pointer.x - this.godLastPointerX;
                const dy = pointer.y - this.godLastPointerY;
                this.godYaw = Phaser.Math.Angle.Wrap(this.godYaw + dx * 0.0035);
                this.godPitch = Phaser.Math.Clamp(this.godPitch - dy * 0.0035, -1.35, 1.35);
            }
            this.godLastPointerX = pointer.x;
            this.godLastPointerY = pointer.y;
        });

        if (!this.scene.isActive('HudScene')) {
            this.scene.launch('HudScene', {
                submarine: this.submarine,
                combat: this
            });
        }

        const onGunnerCameraMode = (mode: GunnerCameraMode, emergencyExit = false): void => {
            if (mode === 'GUNNER_88') {
                const gun = this.submarine.getDeckGunStatus();
                if (!gun.allowedByDepth || gun.activeGunners <= 0) {
                    return;
                }
            } else if (mode === 'GUNNER_20') {
                const flak = this.submarine.getFlakStatus();
                if (!flak.allowedByDepth || flak.activeGunners <= 0) {
                    return;
                }
            }
            this.cameraController.setMode(mode, emergencyExit);
        };
        const onCameraDirectorInput = (): void => {
            this.cameraController.notifyPlayerInput();
        };
        this.events.on(GUNNER_CAMERA_MODE_EVENT, onGunnerCameraMode);
        this.events.on(CAMERA_DIRECTOR_INPUT_EVENT, onCameraDirectorInput);
        document.addEventListener('visibilitychange', this.boundOnVisibilityChange);
        this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            proceduralAudio.setGameplayActive(false);
            this.networkSync?.unbind();
            this.events.off(GUNNER_CAMERA_MODE_EVENT, onGunnerCameraMode);
            this.events.off(CAMERA_DIRECTOR_INPUT_EVENT, onCameraDirectorInput);
            document.removeEventListener('visibilitychange', this.boundOnVisibilityChange);
            this.stopBackgroundTicker();
            if (this.scene.isActive('HudScene')) {
                this.scene.stop('HudScene');
            }
        });
    }

    private handleVisibilityChange(): void {
        if (session.mode !== 'MULTI' || this.mpMockActive) {
            this.stopBackgroundTicker();
            return;
        }
        if (document.hidden) {
            this.startBackgroundTicker();
        } else {
            this.stopBackgroundTicker();
        }
    }

    private startBackgroundTicker(): void {
        if (this.bgWorker || this.bgFallbackTimer !== null) return;
        this.bgLastTickMs = performance.now();
        try {
            const blob = new Blob(
                ['let t=setInterval(()=>postMessage(0),50);onmessage=()=>{clearInterval(t);};'],
                { type: 'application/javascript' }
            );
            this.bgWorkerUrl = URL.createObjectURL(blob);
            this.bgWorker = new Worker(this.bgWorkerUrl);
            this.bgWorker.onmessage = () => this.stepBackgroundMultiplayer();
        } catch {
            this.bgFallbackTimer = window.setInterval(() => this.stepBackgroundMultiplayer(), 50);
        }
    }

    private stopBackgroundTicker(): void {
        if (this.bgWorker) {
            this.bgWorker.terminate();
            this.bgWorker = null;
        }
        if (this.bgWorkerUrl) {
            URL.revokeObjectURL(this.bgWorkerUrl);
            this.bgWorkerUrl = null;
        }
        if (this.bgFallbackTimer !== null) {
            window.clearInterval(this.bgFallbackTimer);
            this.bgFallbackTimer = null;
        }
    }

    private stepBackgroundMultiplayer(): void {
        if (!document.hidden || session.mode !== 'MULTI' || this.mpMockActive) {
            this.stopBackgroundTicker();
            return;
        }
        const now = performance.now();
        let remainingMs = Math.min(now - this.bgLastTickMs, 200);
        this.bgLastTickMs = now;
        while (remainingMs >= 16) {
            const stepMs = Math.min(remainingMs, 50);
            remainingMs -= stepMs;
            const dt = stepMs * 0.001;
            const timeSec = now * 0.001;
            this.submarine.update(stepMs);
            this.combatBridge.enforcePatrolCorridorAndCoasts(dt, this.submarine);
            const subTel = this.submarine.getTelemetry();
            if (subTel.damage.isSinkingByFlooding) {
                this.combatBridge.handleSubmarineLoss();
            }
            if (session.isHost) {
                this.director.updateZoneAndDirector(
                    dt,
                    subTel,
                    this.combatBridge.shipsSunk,
                    this.fireControl.getTrackedVessel()
                );
                this.director.updateEntities(dt, timeSec, subTel);
            }
            this.networkSync.update(dt, this.submarine, subTel);
        }
    }

    private findRemoteSubAt(hx: number, hz: number, extraRadius = 4.0): RemoteSubmarine3D | null {
        for (let i = 0; i < this.remoteSubmarines.length; i++) {
            const r = this.remoteSubmarines[i];
            if (!r.active) continue;
            if (testSubHullCircleHit(hx, hz, r.x, r.z, r.headingRad, extraRadius)) return r;
        }
        return null;
    }

    public startMultiplayerSession(slotId: number, isHost: boolean): void {
        session.mode = 'MULTI';
        session.mpMock = false;
        session.localSlot = slotId;
        session.isHost = isHost;
        this.mpMockActive = false;

        const spawn = computeMultiplayerSpawn(slotId, this.remoteSubmarines, this.spawnScratch);
        this.submarine.x = spawn.x;
        this.submarine.z = spawn.z;
        this.submarine.headingRad = Phaser.Math.Angle.Wrap(spawn.headingRad);
        this.submarine.applyEmblem(session.emblemId);
        this.director.replicaMode = !isHost;
        this.networkSync.bind();
        this.networkSync.activateSpawnProtection();
    }

    public respawnMultiplayer(): void {
        const spawn = computeMultiplayerSpawn(
            session.localSlot,
            this.remoteSubmarines,
            this.spawnScratch
        );
        this.networkSync.clearLocalRenegadeOnRespawn();
        this.combatBridge.resetForRespawn();
        this.submarine.resetAfterCriticalDamage();
        this.submarine.x = spawn.x;
        this.submarine.z = spawn.z;
        this.submarine.headingRad = Phaser.Math.Angle.Wrap(spawn.headingRad);
        this.cameraController.setMode('ORBIT_3P', true);
        this.fireControl.setGuidesVisible(false);
        this.events.emit(DEPTH_COMMAND_SYNC_EVENT, 0);
    }

    public activateMpMock(): void {
        if (this.mpMockActive) return;
        this.mpMockActive = true;
        this.mpMockTimeSec = 0;
        session.mode = 'MULTI';
        session.mpMock = true;

        const mockCalls = ['U47', 'U552', 'U99', 'U123'];
        const mockEmblems = [2, 3, 5, 6];
        const slots = BALANCE_CONFIG.multiplayer.spawnSlots;
        for (let i = 0; i < this.remoteSubmarines.length; i++) {
            const sub = this.remoteSubmarines[i];
            const slot = slots[i + 1];
            sub.setActive(true);
            sub.applyMeta(i + 1, mockCalls[i], mockEmblems[i], 0);
            sub.applyPose(
                slot.x,
                0,
                slot.z,
                Phaser.Math.DegToRad(slot.headingDeg),
                'SURFACE',
                0,
                0
            );
        }
    }

    private updateMpMock(dt: number): void {
        this.mpMockTimeSec += dt;
        const slots = BALANCE_CONFIG.multiplayer.spawnSlots;
        const orbitR = 32;
        for (let i = 0; i < this.remoteSubmarines.length; i++) {
            const sub = this.remoteSubmarines[i];
            if (!sub.active) continue;
            const slot = slots[i + 1];
            const ang = this.mpMockTimeSec * (0.14 + i * 0.02) + i * 1.5;
            const x = slot.x + Math.cos(ang) * orbitR;
            const z = slot.z + Math.sin(ang) * orbitR;
            const headingRad = ang + Math.PI * 0.5;
            sub.throttleStage = 'HF';
            sub.speedMps = 8;
            sub.applyPose(x, 0, z, headingRad, 'SURFACE', 0, dt);
            const distM = Math.hypot(x - this.submarine.x, z - this.submarine.z);
            sub.updateVisuals(dt, distM, this.submarine.getTelemetry().depthState === 'DEEP');
        }
    }

    public triggerCatalinaForTest(): void {
        this.director.triggerCatalinaForTest();
    }

    public getCombatStatus(): CombatStatus {
        return this.combatStatusAssembler.assemble(
            this.scale.width,
            this.scale.height,
            this.time.now
        );
    }

    public override update(time: number, delta: number): void {
        if (!document.hidden && (this.bgWorker || this.bgFallbackTimer !== null)) {
            this.stopBackgroundTicker();
        }
        const dt = Math.min(delta / 1000, 0.05);
        const timeSec = time * 0.001;

        this.submarine.update(delta);
        this.combatBridge.enforcePatrolCorridorAndCoasts(dt, this.submarine);

        const subTel = this.submarine.getTelemetry();
        const depthState = subTel.depthState;
        this.logbook.fillSnapshot(this.combatStatusAssembler.getBuffer().score);
        if (subTel.damage.isSinkingByFlooding) {
            this.combatBridge.handleSubmarineLoss();
        }
        const isDeep = depthState === 'DEEP';
        const activeGunners =
            this.cameraController.mode === 'GUNNER_20'
                ? this.submarine.getActiveFlakCount()
                : this.submarine.getActiveGunnerCount();
        if (depthState === 'DEEP' || subTel.crashDiving) {
            this.cameraController.cancelThreatFocus();
        }

        if (
            this.cameraController.isGunnerMode &&
            (depthState !== 'SURFACE' ||
                subTel.depthCommandM > Submarine3D.SURFACE_THRESHOLD_M ||
                subTel.crashDiving ||
                activeGunners <= 0)
        ) {
            this.cameraController.setMode(
                'ORBIT_3P',
                subTel.crashDiving ||
                    depthState !== 'SURFACE' ||
                    subTel.depthCommandM > Submarine3D.SURFACE_THRESHOLD_M ||
                    activeGunners <= 0
            );
        }

        // Céu diurno low-poly e nuvens visíveis em 0m e ocultos em 15m/50m
        const subFullySubmerged = subTel.depthM >= 10.5 || isDeep;
        this.world3d.setSkyAnchor(this.submarine.x, this.submarine.z);
        this.world3d.setSkyAndCloudsVisible(!subFullySubmerged);
        this.world3d.skyFogFade = subFullySubmerged
            ? 1
            : Phaser.Math.Clamp(
                  (subTel.depthM - Submarine3D.SURFACE_THRESHOLD_M) / 8.5,
                  0,
                  1
              );

        // Oculta visualmente superfície/costas ao entrar em DEEP (50m)
        this.director.setHiddenInDeep(isDeep);

        // Atualiza zona atual, Base Segura de Lorient, Diretor Dinâmico e Vigia 360°
        this.director.updateZoneAndDirector(
            dt,
            subTel,
            this.combatBridge.shipsSunk,
            this.fireControl.getTrackedVessel()
        );
        this.sensors.updateLookout360AndAlerts(
            dt,
            depthState,
            subTel.stageConfig.aiDetectionMult,
            this.submarine,
            this.director.freighters,
            this.director.corvettes,
            this.fireControl.getTrackedVessel(),
            this.fireControl.isTdcLocked(),
            this.boundEmitCombatMessage
        );

        // Atualiza entidades ativas (cargueiros, corvetas e PBY Catalina)
        this.director.updateEntities(dt, timeSec, subTel);

        if (this.mpMockActive) {
            this.updateMpMock(dt);
        } else {
            this.networkSync.update(dt, this.submarine, subTel);
        }

        const flakStatus = this.submarine.getFlakStatus();
        const flakThirdPerson =
            this.cameraController.mode === 'ORBIT_3P' &&
            this.cameraController.gunnerBlend <= 0.001 &&
            flakStatus.allowedByDepth;
        const flakAutoAim = this.fireControl.updateFlakPreAim(
            this.submarine,
            this.director.catalinas,
            this.submarine.getActiveLookoutCount(),
            flakThirdPerson
        );
        this.submarine.updateFlakGun(dt, flakThirdPerson, flakAutoAim);
        const readOnlyHits = session.mode === 'MULTI' && !session.isHost && !session.mpMock;
        this.flakGun.update(
            dt,
            this.director.catalinas,
            this.submarine.x,
            this.submarine.z,
            this.boundFlakHit,
            this.remoteSubmarines,
            this.boundFlakRemoteSubHit,
            this.submarine,
            readOnlyHits
        );

        // Atualiza torpedos, 88mm e 20mm usando pools fixos pré-alocados (Zero-GC)
        const coastalObstacles = this.atlanticMap.getProjectileObstacles();
        this.torpedoes.update(
            dt,
            this.allWeaponTargets,
            coastalObstacles,
            isDeep,
            this.boundTorpedoHit,
            this.boundTorpedoObstacleHit,
            this.submarine,
            readOnlyHits
        );
        this.deckGun.updateProjectiles(
            dt,
            this.allWeaponTargets,
            coastalObstacles,
            this.boundDeckGunHit,
            this.boundDeckGunSplash,
            this.boundDeckGunObstacleHit,
            this.submarine,
            readOnlyHits
        );

        this.combatBridge.resolveVesselToSubCollisions(
            this.submarine,
            this.director.freighters,
            this.director.corvettes,
            this.remoteSubmarines
        );
        this.atlanticMap.update(
            dt,
            timeSec,
            this.director.isResupplyActive(),
            this.submarine.needsLorientResupply()
        );
        this.fireControl.updatePeriscopeTdcAndGuides(
            dt,
            timeSec,
            depthState,
            this.submarine,
            this.director.freighters,
            this.director.corvettes,
            this.sensors.isTargetSpotted(),
            this.boundEmitCombatMessage
        );
        if (
            depthState === 'SURFACE' &&
            activeGunners > 0 &&
            !this.cameraController.isGunnerMode &&
            this.sensors.isTargetSpotted()
        ) {
            this.updateAutomaticDeckGunAim();
        }
        this.submarine.getDeckGunTrajectoryPose(this.gunnerPreviewPose);
        const gunRangeM = Math.hypot(
            this.gunnerPreviewPose.targetX - this.gunnerPreviewPose.muzzleX,
            this.gunnerPreviewPose.targetZ - this.gunnerPreviewPose.muzzleZ
        );
        this.fx.update(dt);
        if (this.godMode) {
            this.updateGodModeCamera(dt);
        } else {
            this.cameraController.update(
                dt,
                this.submarine,
                false,
                this.gunnerPreviewPose.elevationRad,
                gunRangeM,
                depthState,
                subTel.rudderAngleDeg
            );
        }
        this.fireControl.setGuidesVisible(
            !this.cameraController.isGunnerMode &&
                this.cameraController.gunnerBlend <= 0.15
        );
        this.deckGun.updateGunnerPreview(
            this.gunnerPreviewPose,
            this.cameraController.mode === 'GUNNER_88'
                ? this.cameraController.gunnerBlend
                : 0
        );

        this.seabedNode.x = Math.round(this.world3d.cameraTarget.x / 20) * 20;
        this.seabedNode.z = Math.round(this.world3d.cameraTarget.z / 20) * 20;
        this.seabedNode.visible =
            isDeep || this.world3d.underwaterBlend > 0.02 || this.world3d.cameraEye.y < 0.5;

        this.combatBridge.updateReactiveAudio(
            dt,
            this.submarine,
            subTel,
            this.director.corvettes,
            this.director.catalinas
        );
    }

    public isGodMode(): boolean {
        return this.godMode;
    }

    public toggleGodMode(): void {
        this.godMode = !this.godMode;
        if (this.godMode) {
            this.godPos.copy(this.world3d.cameraEye);
            const dx = this.world3d.cameraTarget.x - this.godPos.x;
            const dy = this.world3d.cameraTarget.y - this.godPos.y;
            const dz = this.world3d.cameraTarget.z - this.godPos.z;
            const horiz = Math.hypot(dx, dz);
            this.godYaw = Math.atan2(dx, -dz);
            this.godPitch = Phaser.Math.Clamp(Math.atan2(dy, Math.max(1e-4, horiz)), -1.35, 1.35);
            this.godLastPointerX = -1;
            this.godLastPointerY = -1;
        }
    }

    private updateGodModeCamera(dt: number): void {
        const cosPitch = Math.cos(this.godPitch);
        const fwdX = Math.sin(this.godYaw) * cosPitch;
        const fwdY = Math.sin(this.godPitch);
        const fwdZ = -Math.cos(this.godYaw) * cosPitch;
        const rightX = Math.cos(this.godYaw);
        const rightZ = Math.sin(this.godYaw);

        const moveFwd =
            (this.godKeys?.W.isDown ? 1 : 0) - (this.godKeys?.S.isDown ? 1 : 0);
        const moveStrafe =
            (this.godKeys?.D.isDown ? 1 : 0) - (this.godKeys?.A.isDown ? 1 : 0);
        const speed = this.godKeys?.SHIFT.isDown ? 950 : 450;

        if (moveFwd !== 0 || moveStrafe !== 0) {
            this.godPos.x += (fwdX * moveFwd + rightX * moveStrafe) * speed * dt;
            this.godPos.y += fwdY * moveFwd * speed * dt;
            this.godPos.z += (fwdZ * moveFwd + rightZ * moveStrafe) * speed * dt;
            if (this.godPos.y < 2.0) {
                this.godPos.y = 2.0;
            }
        }

        this.world3d.setSkyAnchor(this.godPos.x, this.godPos.z);
        this.world3d.setSkyAndCloudsVisible(true);
        this.world3d.cameraEye.copy(this.godPos);
        this.world3d.cameraTarget.set(
            this.godPos.x + fwdX * 100,
            this.godPos.y + fwdY * 100,
            this.godPos.z + fwdZ * 100
        );
    }

    private updateAutomaticDeckGunAim(): void {
        let closestCorvette: Corvette3D | null = null;
        let closestCorvetteDist = DeckGunSystem.MAX_RANGE;
        for (let i = 0; i < this.director.corvettes.length; i++) {
            const target = this.director.corvettes[i];
            if (!target.isAlive) continue;
            const distance = Math.hypot(target.x - this.submarine.x, target.z - this.submarine.z);
            if (distance >= DeckGunSystem.MIN_RANGE && distance <= closestCorvetteDist) {
                closestCorvette = target;
                closestCorvetteDist = distance;
            }
        }

        let targetX = 0;
        let targetZ = 0;
        let foundTarget = closestCorvette !== null;
        if (closestCorvette) {
            targetX = closestCorvette.x;
            targetZ = closestCorvette.z;
        } else {
            let closestFreighter: TargetShip3D | null = null;
            let closestFreighterDist = DeckGunSystem.MAX_RANGE;
            for (let i = 0; i < this.director.freighters.length; i++) {
                const target = this.director.freighters[i];
                if (!target.isAlive) continue;
                const distance = Math.hypot(target.x - this.submarine.x, target.z - this.submarine.z);
                if (distance >= DeckGunSystem.MIN_RANGE && distance <= closestFreighterDist) {
                    closestFreighter = target;
                    closestFreighterDist = distance;
                }
            }
            if (closestFreighter) {
                targetX = closestFreighter.x;
                targetZ = closestFreighter.z;
                foundTarget = true;
            }
        }
        if (foundTarget) {
            this.submarine.setDeckGunDesiredWorld(targetX, targetZ);
        }
    }

    private wireSubmarineCallbacks(): void {
        this.submarine.onTorpedoLaunch = (req) => {
            this.logbook.recordTorpedoFired();
            this.torpedoes.launch(req);
            if (session.mode === 'MULTI' && !session.mpMock) {
                netSession.sendFire(
                    FIRE_WEAPON_TORPEDO,
                    0xff,
                    req.x,
                    req.y,
                    req.z,
                    req.heading,
                    req.speed
                );
            }
            this.cameraController.addShake(0.32);
            proceduralAudio.playTorpedoLaunch();
        };
        this.submarine.onDeckGunFire = (req) => {
            this.logbook.recordShell88Fired();
            this.deckGun.fire(req);
            if (session.mode === 'MULTI' && !session.mpMock) {
                const bearing = Math.atan2(
                    req.targetX - req.muzzleX,
                    -(req.targetZ - req.muzzleZ)
                );
                netSession.sendFire(
                    FIRE_WEAPON_GUN88,
                    0xff,
                    req.muzzleX,
                    req.muzzleY,
                    req.muzzleZ,
                    bearing,
                    req.elevationRad
                );
            }
            this.cameraController.addShake(0.24);
            proceduralAudio.playCannonFire(true, 0);
        };
        this.submarine.onDeckGunReloaded = () => {
            proceduralAudio.playBreechReloadClick();
            this.boundEmitCombatMessage({
                title: getCrewDialogue('deckGunReload'),
                color: CREW_DIALOGUE_COLORS.routine
            });
        };
        this.submarine.onFlakFire = (req) => {
            this.flakGun.fire(req);
            this.networkSync.notifyLocalFlakShot(this.submarine);
            proceduralAudio.playFlak20Shot();
            this.cameraController.addShake(0.018);
        };
        this.submarine.onFlakReloaded = () => {
            proceduralAudio.playFlakMagazineClick();
        };
        this.submarine.onCombatMessage = this.boundEmitCombatMessage;
        this.submarine.onCrashDive = () => {
            this.cameraController.cancelThreatFocus();
            this.cameraController.setMode('ORBIT_3P', true);
            proceduralAudio.playKlaxon();
        };
        this.submarine.onEmergencySurface = () => {
            this.cameraController.addShake(0.55);
            proceduralAudio.playCrewCasualtyAlert();
        };
        this.submarine.onDepthCommandForced = (meters) => {
            this.events.emit(DEPTH_COMMAND_SYNC_EVENT, meters);
        };
    }
}
