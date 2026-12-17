import Phaser from 'phaser';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { CameraController } from '../engine3d/CameraController';
import type { CameraThreatKind } from '../config/cameraConfig';
import {
    CREW_DIALOGUE_COLORS,
    getCrewDialogue
} from '../config/crewDialogueConfig';
import { Effects3D } from '../engine3d/Effects3D';
import { buildBox } from '../engine3d/Geometry3D';
import { Corvette3D } from '../entities/Corvette3D';
import { DeckGunSystem } from '../entities/DeckGunSystem';
import { FlakGunSystem } from '../entities/FlakGunSystem';
import { NorthAtlanticMap3D } from '../entities/NorthAtlanticMap3D';
import { Submarine3D } from '../entities/Submarine3D';
import { ShipHitResult, TargetShip3D } from '../entities/TargetShip3D';
import { TorpedoSystem } from '../entities/TorpedoSystem';
import {
    COMBAT_MESSAGE_EVENT,
    CAMERA_DIRECTOR_INPUT_EVENT,
    CompassMarker,
    CombatMessage,
    CombatStatus,
    CombatStatusProvider,
    DEPTH_COMMAND_SYNC_EVENT,
    GUNNER_CAMERA_MODE_EVENT,
    GunnerCameraMode,
    FlakHitResult,
    ReticleTarget
} from '../GameTypes';
import { proceduralAudio } from '../ProceduralAudio';
import { AtlanticEncounterDirector } from '../systems/AtlanticEncounterDirector';
import { CombatAndAudioBridge } from '../systems/CombatAndAudioBridge';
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
    private readonly corvetteCompassMarkers: CompassMarker[] = [
        { id: '', kind: 'corvette', bearingDeg: 0, distanceM: 0, visible: false },
        { id: '', kind: 'corvette', bearingDeg: 0, distanceM: 0, visible: false },
        { id: '', kind: 'corvette', bearingDeg: 0, distanceM: 0, visible: false },
        { id: '', kind: 'corvette', bearingDeg: 0, distanceM: 0, visible: false }
    ];

    private readonly boundEmitCombatMessage = (msg: CombatMessage): void => {
        this.events.emit(COMBAT_MESSAGE_EVENT, msg);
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
        this.combatBridge.handleCatalinaFlakHit(result);
    };

    private combatStatusBuffer!: CombatStatus;
    private readonly reticleTargetBuffer: ReticleTarget = {
        kind: 'merchant',
        distanceMeters: 0,
        bearingDeg: 0
    };
    private readonly gunnerPreviewPose = {
        muzzleX: 0,
        muzzleY: 0,
        muzzleZ: 0,
        targetX: 0,
        targetZ: 0,
        elevationRad: 0
    };

    constructor() {
        super('Game');
    }

    public create(): void {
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
        this.submarine = new Submarine3D(
            this.world3d,
            this.fx,
            BALANCE_CONFIG.encounters.lorientSpawnX,
            BALANCE_CONFIG.encounters.lorientSpawnZ
        );
        this.submarine.headingRad = Phaser.Math.Angle.Wrap(
            Phaser.Math.DegToRad(BALANCE_CONFIG.encounters.lorientSpawnHeadingDeg)
        );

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
                onCorvetteShellImpact: (x, z) =>
                    this.combatBridge.handleCorvetteShellImpact(this.submarine, x, z),
                onStrafeCrewHit: (x, z) =>
                    this.combatBridge.inflictExposedCrewCasualty(this.submarine, x, z),
                onBombDetonated: (x, z) =>
                    this.combatBridge.handleAerialBombDetonated(this.submarine, x, z),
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
        this.initCombatStatusBuffer();

        this.world3d.setSkyAnchor(this.submarine.x, this.submarine.z);
        this.world3d.setSkyAndCloudsVisible(true);
        this.cameraController.update(0.016, this.submarine, true);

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
        this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            proceduralAudio.setGameplayActive(false);
            this.events.off(GUNNER_CAMERA_MODE_EVENT, onGunnerCameraMode);
            this.events.off(CAMERA_DIRECTOR_INPUT_EVENT, onCameraDirectorInput);
            if (this.scene.isActive('HudScene')) {
                this.scene.stop('HudScene');
            }
        });
    }

    public triggerCatalinaForTest(): void {
        this.director.triggerCatalinaForTest();
    }

    public getCombatStatus(): CombatStatus {
        const { width, height } = this.scale;
        const subTel = this.submarine.getTelemetry();
        const depthState = subTel.depthState;
        this.logbook.fillSnapshot(this.combatStatusBuffer.score);
        if (subTel.damage.isSinkingByFlooding) {
            this.combatBridge.handleSubmarineLoss();
        }

        const primary = this.fireControl.selectPrimaryTarget(
            this.submarine,
            this.director.freighters,
            this.director.corvettes
        );

        const hydro = this.sensors.buildHydrophoneData(
            width,
            height,
            this.time.now,
            depthState,
            subTel.headingDeg,
            subTel.stageConfig.hydrophoneArcDeg,
            subTel.stageConfig.hydrophoneRangeM,
            this.submarine,
            this.director.freighters,
            this.director.corvettes
        );
        const catalinaStatus = this.director.getNearestCatalinaStatus(
            this.submarine.x,
            this.submarine.z
        );
        const lorientStatus = this.director.buildLorientStatus();
        const compassMarkers = this.sensors.buildCompassMarkers(
            depthState,
            this.submarine,
            this.director.freighters,
            hydro.contacts,
            this.director.catalinas,
            lorientStatus
        );
        const tdcStatus = this.fireControl.buildTdcStatus(
            depthState,
            subTel,
            this.submarine,
            primary,
            width,
            height
        );
        const lookout = this.sensors.buildLookout360Data(
            width,
            height,
            depthState,
            this.submarine,
            this.director.freighters,
            this.director.corvettes
        );
        const nearestSurfaceDist =
            depthState === 'SURFACE' && lookout.sightings.length > 0
                ? lookout.sightings[0].distanceM
                : 9999;
        const targetDist = primary
            ? Math.hypot(primary.x - this.submarine.x, primary.z - this.submarine.z)
            : nearestSurfaceDist;
        let threatKind: CameraThreatKind | null = null;
        let threatId = '';
        let threatBearingDeg = 0;
        if (depthState === 'SURFACE') {
            if (catalinaStatus.active) {
                threatKind = 'CATALINA';
                threatId = 'catalina';
                threatBearingDeg = catalinaStatus.bearingDeg;
            } else {
                for (let i = 0; i < lookout.sightings.length; i++) {
                    const sighting = lookout.sightings[i];
                    if (sighting.kind !== 'corvette') continue;
                    threatKind = 'CORVETTE';
                    threatId = sighting.id;
                    threatBearingDeg = sighting.bearingDeg;
                    break;
                }
            }
        }
        this.cameraController.setThreatCandidate(threatKind, threatId, threatBearingDeg);
        const activeLookoutCount = this.submarine.getActiveLookoutCount();
        let corvetteMarkerIndex = 0;
        if (depthState === 'SURFACE') {
            for (let i = 0; i < lookout.sightings.length; i++) {
                const sighting = lookout.sightings[i];
                if (
                    sighting.kind !== 'corvette' ||
                    corvetteMarkerIndex >= this.corvetteCompassMarkers.length
                ) {
                    continue;
                }
                const marker = this.corvetteCompassMarkers[corvetteMarkerIndex++];
                marker.id = sighting.id;
                marker.bearingDeg = sighting.bearingDeg;
                marker.distanceM = sighting.distanceM;
                marker.visible = true;
            }
        }
        for (let i = corvetteMarkerIndex; i < this.corvetteCompassMarkers.length; i++) {
            this.corvetteCompassMarkers[i].visible = false;
        }

        const out = this.combatStatusBuffer;
        out.targetName = primary?.name ?? '';
        out.targetState = primary?.state ?? 'sunk';
        out.targetDistance = targetDist;
        out.targetHp = primary?.hp ?? 0;
        out.targetMaxHp =
            primary instanceof Corvette3D ? Corvette3D.MAX_HP : TargetShip3D.MAX_HP;
        out.targetSpotted = this.sensors.isTargetSpotted();
        out.lookoutNotice = lookout.notice;
        out.lookoutSightings = lookout.sightings;
        out.activeLookoutCount = activeLookoutCount;
        out.solutionAvailable = this.fireControl.isSolutionAvailable();
        out.hasSolution = this.fireControl.hasTorpedoSolution();
        out.shipsSunk = this.combatBridge.shipsSunk;
        out.tonnage = this.combatBridge.tonnage;
        out.compassMarkers = compassMarkers;
        out.corvetteMarkers = this.corvetteCompassMarkers;
        out.hydrophone = hydro;
        out.tdc = tdcStatus;
        out.catalina = catalinaStatus;
        out.zoneId = this.director.getZoneId();
        out.zoneLabel = this.director.getZoneLabel();
        out.patrolBoundaryWarning = this.combatBridge.patrolBoundaryWarning;
        out.lorient = lorientStatus;
        out.gunnerCameraMode = this.cameraController.mode;
        out.gunnerBlend = this.cameraController.gunnerBlend;
        const gunStatus = this.submarine.getDeckGunStatus();
        const flakStatus = this.submarine.getFlakStatus();
        const nearestCatalina = this.director.getNearestActiveCatalina(
            this.submarine.x,
            this.submarine.z
        );
        flakStatus.effectiveRangeM = this.computeFlakEffectiveRangeM(
            flakStatus.actualElevationDeg,
            nearestCatalina ? nearestCatalina.y : 28
        );
        flakStatus.targetRelativeBearingDeg = nearestCatalina
            ? Phaser.Math.RadToDeg(
                  Phaser.Math.Angle.Wrap(
                      Math.atan2(
                          nearestCatalina.x - this.submarine.x,
                          -(nearestCatalina.z - this.submarine.z)
                      ) - this.submarine.headingRad
                  )
              )
            : Number.NaN;
        out.canEnterGunnerCam = gunStatus.allowedByDepth && gunStatus.activeGunners > 0;
        out.flakGun = flakStatus;
        out.canEnterFlakCam = flakStatus.allowedByDepth && flakStatus.activeGunners > 0;
        const catScreen = out.catalinaScreen;
        if (nearestCatalina) {
            const projected = this.world3d.projectToScreen(
                nearestCatalina.x,
                nearestCatalina.y + 2.4,
                nearestCatalina.z,
                width,
                height
            );
            catScreen.x = projected.x;
            catScreen.y = projected.y;
            catScreen.visible = projected.visible;
        } else {
            catScreen.x = -9999;
            catScreen.y = -9999;
            catScreen.visible = false;
        }
        out.gunnerTargetBearingDeg = primary
            ? Phaser.Math.RadToDeg(
                  Phaser.Math.Angle.Wrap(
                      Math.atan2(primary.x - this.submarine.x, -(primary.z - this.submarine.z)) -
                          this.submarine.headingRad
                  )
              )
            : Number.NaN;
        out.reticleTarget = this.buildReticleTarget();
        return out;
    }

    private computeFlakEffectiveRangeM(actualElevationDeg: number, targetY: number): number {
        const deltaY = targetY - 4.3;
        const elevRad = Phaser.Math.DegToRad(actualElevationDeg);
        const v0 = BALANCE_CONFIG.submarine.flak20.muzzleSpeedMps;
        const g = BALANCE_CONFIG.submarine.flak20.gravityMps2;
        const vy = v0 * Math.sin(elevRad);
        const disc = vy * vy - 2 * g * deltaY;
        if (disc < 0) return -1;
        const t = (vy - Math.sqrt(disc)) / g;
        if (t <= 0) return -1;
        const horiz = v0 * Math.cos(elevRad) * t;
        return Math.hypot(horiz, deltaY);
    }

    private buildReticleTarget(): ReticleTarget | null {
        if (this.cameraController.mode !== 'GUNNER_88') return null;

        const eye = this.world3d.cameraEye;
        const cameraTarget = this.world3d.cameraTarget;
        const forwardX = cameraTarget.x - eye.x;
        const forwardZ = cameraTarget.z - eye.z;
        if (forwardX === 0 && forwardZ === 0) return null;
        const forwardAngle = Math.atan2(forwardX, -forwardZ);
        const maxAngularError = Phaser.Math.DegToRad(9);
        let nearestError = maxAngularError;
        let nearestDistance = 0;
        let nearestBearing = 0;
        let nearestKind: ReticleTarget['kind'] = 'merchant';
        let found = false;

        const targets = this.director.allShipTargets;
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i];
            if (target.state === 'sunk') continue;
            const dx = target.x - eye.x;
            const dz = target.z - eye.z;
            const distance = Math.hypot(dx, dz);
            if (distance <= 0) continue;
            const targetAngle = Math.atan2(dx, -dz);
            const relativeBearing = Phaser.Math.Angle.Wrap(targetAngle - forwardAngle);
            const angularError = Math.abs(relativeBearing);
            if (angularError > nearestError) continue;

            nearestError = angularError;
            nearestDistance = distance;
            nearestBearing = Phaser.Math.RadToDeg(relativeBearing);
            nearestKind = target instanceof Corvette3D ? 'corvette' : 'merchant';
            found = true;
        }

        for (let i = 0; i < this.director.catalinas.length; i++) {
            const cat = this.director.catalinas[i];
            if (!cat.isInScene) continue;
            const catStatus = cat.getStatus(this.submarine.x, this.submarine.z);
            if (!catStatus.active || catStatus.distanceM <= 0) continue;
            const targetAngle = Phaser.Math.DegToRad(catStatus.bearingDeg);
            const relativeBearing = Phaser.Math.Angle.Wrap(targetAngle - forwardAngle);
            const angularError = Math.abs(relativeBearing);
            if (angularError <= nearestError) {
                nearestError = angularError;
                nearestDistance = catStatus.distanceM;
                nearestBearing = Phaser.Math.RadToDeg(relativeBearing);
                nearestKind = 'catalina';
                found = true;
            }
        }

        if (!found) return null;
        this.reticleTargetBuffer.kind = nearestKind;
        this.reticleTargetBuffer.distanceMeters = nearestDistance;
        this.reticleTargetBuffer.bearingDeg = nearestBearing;
        return this.reticleTargetBuffer;
    }

    public override update(time: number, delta: number): void {
        const dt = Math.min(delta / 1000, 0.05);
        const timeSec = time * 0.001;

        this.submarine.update(delta);
        this.combatBridge.enforcePatrolCorridorAndCoasts(dt, this.submarine);

        const subTel = this.submarine.getTelemetry();
        const depthState = subTel.depthState;
        this.logbook.fillSnapshot(this.combatStatusBuffer.score);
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
        this.flakGun.update(
            dt,
            this.director.catalinas,
            this.submarine.x,
            this.submarine.z,
            this.boundFlakHit
        );

        // Atualiza torpedos, 88mm e 20mm usando pools fixos pré-alocados (Zero-GC)
        const coastalObstacles = this.atlanticMap.getProjectileObstacles();
        this.torpedoes.update(
            dt,
            this.director.allShipTargets,
            coastalObstacles,
            isDeep,
            this.boundTorpedoHit,
            this.boundTorpedoObstacleHit
        );
        this.deckGun.updateProjectiles(
            dt,
            this.director.allShipTargets,
            coastalObstacles,
            this.boundDeckGunHit,
            this.boundDeckGunSplash,
            this.boundDeckGunObstacleHit
        );

        this.combatBridge.resolveVesselToSubCollisions(
            this.submarine,
            this.director.freighters,
            this.director.corvettes
        );
        this.atlanticMap.update(
            dt,
            timeSec,
            this.director.isResupplyActive(),
            this.submarine.needsLorientResupply()
        );
        this.fireControl.setGuidesVisible(
            !this.cameraController.isGunnerMode &&
                this.cameraController.gunnerBlend <= 0.15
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
        this.cameraController.update(
            dt,
            this.submarine,
            false,
            this.gunnerPreviewPose.elevationRad,
            gunRangeM,
            depthState,
            subTel.rudderAngleDeg
        );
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
            isDeep || !this.world3d.skyVisible || this.world3d.cameraEye.y < 140;

        this.combatBridge.updateReactiveAudio(
            dt,
            this.submarine,
            subTel,
            this.director.corvettes,
            this.director.catalinas
        );
    }

    private updateAutomaticDeckGunAim(): void {
        let closestCorvette: Corvette3D | null = null;
        let closestCorvetteDist = DeckGunSystem.MAX_RANGE;
        for (let i = 0; i < this.director.corvettes.length; i++) {
            const target = this.director.corvettes[i];
            if (target.state === 'sunk') continue;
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
                if (target.state === 'sunk') continue;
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
            this.cameraController.addShake(0.32);
            proceduralAudio.playTorpedoLaunch();
        };
        this.submarine.onDeckGunFire = (req) => {
            this.logbook.recordShell88Fired();
            this.deckGun.fire(req);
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

    private initCombatStatusBuffer(): void {
        const subTel = this.submarine.getTelemetry();
        this.combatStatusBuffer = {
            targetName: '',
            targetState: 'sunk',
            targetDistance: 9999,
            targetHp: 0,
            targetMaxHp: TargetShip3D.MAX_HP,
            targetSpotted: false,
            lookoutNotice: '',
            lookoutSightings: [],
            activeLookoutCount: 0,
            solutionAvailable: false,
            hasSolution: false,
            shipsSunk: 0,
            tonnage: 0,
            compassMarkers: [],
            corvetteMarkers: this.corvetteCompassMarkers,
            hydrophone: this.sensors.buildHydrophoneData(
                1,
                1,
                0,
                'SURFACE',
                subTel.headingDeg,
                10,
                100,
                this.submarine,
                this.director.freighters,
                this.director.corvettes
            ),
            tdc: this.fireControl.buildTdcStatus(
                'SURFACE',
                subTel,
                this.submarine,
                null,
                1,
                1
            ),
            catalina: this.director.getNearestCatalinaStatus(0, 0),
            zoneId: 'MID_ATLANTIC',
            zoneLabel: 'MID-ATLANTIC GAP',
            patrolBoundaryWarning: false,
            lorient: this.director.buildLorientStatus(),
            gunnerCameraMode: 'ORBIT_3P',
            gunnerBlend: 0,
            canEnterGunnerCam: this.submarine.getDeckGunStatus().allowedByDepth,
            canEnterFlakCam: this.submarine.getFlakStatus().allowedByDepth,
            flakGun: this.submarine.getFlakStatus(),
            catalinaScreen: { x: -9999, y: -9999, visible: false },
            gunnerTargetBearingDeg: Number.NaN,
            reticleTarget: null,
            damage: this.submarine.getDamageReport(),
            score: {
                patrolNumber: 1,
                patrolTonnage: 0,
                careerTonnage: 0,
                bestPatrolTonnage: 0,
                patrolShipsSunk: 0,
                patrolCorvettesSunk: 0,
                patrolCatalinasDowned: 0,
                careerShipsSunk: 0,
                careerCorvettesSunk: 0,
                careerCatalinasDowned: 0,
                patrolTorpedoesFired: 0,
                patrolTorpedoHits: 0,
                patrolShells88Fired: 0,
                patrolShells88Hits: 0,
                rankTitle: 'Oberleutnant zur See',
                lastEventBannerTimer: 0,
                lastEventSummary: '',
                logWriteHead: 0
            },
            logEntries: this.logbook.getEntries()
        };
        this.logbook.fillSnapshot(this.combatStatusBuffer.score);
    }
}
