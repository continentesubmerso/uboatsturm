import Phaser from 'phaser';
import { ArcadeWorld3D } from '../engine3d/ArcadeWorld3D';
import { Effects3D } from '../engine3d/Effects3D';
import { Catalina3D, CatalinaSubmarineContext } from '../entities/Catalina3D';
import { Corvette3D, CorvetteTargetContext } from '../entities/Corvette3D';
import { NorthAtlanticMap3D } from '../entities/NorthAtlanticMap3D';
import { ATLANTIC_GEO } from '../entities/AtlanticGeography';
import { Submarine3D } from '../entities/Submarine3D';
import { TargetShip3D } from '../entities/TargetShip3D';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import {
    CATALINA_LOOKOUT_ALERT_M,
    CATALINA_UNLOCK_CORVETTES_SUNK,
    CONVOY_LAT_SPACING_M,
    CONVOY_LONG_SPACING_M,
    INITIAL_ENCOUNTER_DIST_M,
    INITIAL_ENCOUNTER_SHIP_COUNT,
    INITIAL_ENCOUNTER_SPEED_MAX_MPS,
    INITIAL_ENCOUNTER_SPEED_MIN_MPS,
    MIN_ENCOUNTER_SPAWN_DIST_M,
    OPENING_CONVOY_DELAY_SEC,
    PHASE_0_FALLBACK_SEC,
    computeEscalationTier
} from '../net/sharedConstants';
import { getCatalinaSlotForZone } from '../net/MultiplayerRules';
import { NORTH_ATLANTIC_THEATER } from '../world/NorthAtlanticTheater';
import {
    computeEncounterPhase,
    computePhaseSpawnProfile,
    sampleHunterThreatSpawn,
    sampleOpeningInterceptConvoy,
    sampleReliefWindowSec,
    sampleWestboundConvoySpawn,
    shouldRecycleEastboundShip,
    type AnchorLike,
    type EncounterCycleState,
    type ProgressionMetricsOut,
    type ProgressionPhase,
    type ThreatSpawnOut
} from './EncounterProgressionRules';
import {
    CREW_DIALOGUE_COLORS,
    getCrewDialogue
} from '../config/crewDialogueConfig';
import {
    AtlanticZoneId,
    CatalinaAlertStatus,
    CombatMessage,
    DepthState,
    LorientBaseStatus,
    SUB_FLAG_RENEGADE,
    SUB_FLAG_SPAWN_PROTECTED,
    SubmarineTelemetry3D
} from '../GameTypes';
import { session } from '../net/SessionContext';
import type { IAudioSink } from '../core/IAudioSink';
import { proceduralAudio } from '../ProceduralAudio';
import { LorientServiceSystem } from './LorientServiceSystem';
import { CatalinaZoneDirector } from './CatalinaZoneDirector';
import { PlayerAnchorRegistry } from './PlayerAnchorRegistry';
import { idxToShipState, WorldSnapshotBuf } from './EncounterNetCodec';

export type TrackableSurfaceVessel = TargetShip3D | Corvette3D;

export interface EncounterDirectorCallbacks {
    onCombatMessage: (msg: CombatMessage) => void;
    onCameraShake: (amount: number) => void;
    onResetFreighterSpot: (index: number) => void;
    onResetCorvetteSpot: (index: number) => void;
    onCorvetteShellImpact: (x: number, z: number) => void;
    onStrafeCrewHit: (x: number, z: number) => boolean;
    onBombDetonated: (x: number, z: number) => void;
    onCorvetteShellFired?: (
        corvetteIdx: number,
        muzzleX: number,
        muzzleY: number,
        muzzleZ: number,
        bearingRad: number,
        flightDist: number
    ) => void;
    onCatalinaBombReleased?: (
        catalinaIdx: number,
        x: number,
        y: number,
        z: number,
        headingRad: number,
        inheritSpeed: number
    ) => void;
    onCatalinaStrafeFired?: (
        catalinaIdx: number,
        x: number,
        y: number,
        z: number,
        yawRad: number,
        pitchRad: number
    ) => void;
    onLorientResupplyComplete?: () => void;
}

/**
 * Diretor dinâmico do Atlântico Norte: gerencia pools pré-alocados (cargueiros, corvetas e PBY Catalina),
 * transição de setores, spawns contextuais, contenção costeira da IA e doca de reparo/reabastecimento de Lorient.
 */
export interface FixedRouteSlot {
    active: boolean;
    cooldownSec: number;
    shipIndices: [number, number, number, number];
    shipCount: number;
    baseStartX: number;
    baseStartZ: number;
    baseEndX: number;
    baseEndZ: number;
    lastStartX: number;
    lastStartZ: number;
    lastEndX: number;
    lastEndZ: number;
    endX: number;
    endZ: number;
    headingRad: number;
}

export class AtlanticEncounterDirector {
    public static readonly MAX_FREIGHTERS = BALANCE_CONFIG.encounters.maxFreighters;
    public static readonly MAX_CORVETTES = BALANCE_CONFIG.encounters.maxCorvettes;
    public static readonly MAX_CATALINAS = BALANCE_CONFIG.encounters.maxCatalinas;
    public readonly freighters: TargetShip3D[] = [];
    public readonly corvettes: Corvette3D[] = [];
    /** Lista fixa pré-alocada (Zero-GC) combinando cargueiros e corvetas para armas e sensores. */
    public readonly allShipTargets: TrackableSurfaceVessel[] = [];
    public readonly catalinas: Catalina3D[] = [];

    private readonly atlanticMap: NorthAtlanticMap3D;
    private readonly submarine: Submarine3D;
    private readonly callbacks: EncounterDirectorCallbacks;
    private readonly audio: IAudioSink;
    private readonly lorientService: LorientServiceSystem;
    public readonly anchorRegistry = new PlayerAnchorRegistry();
    public replicaMode = false;
    public localIsRenegade = false;
    private readonly boundCorvetteShellImpact: (x: number, z: number) => void;

    // Buffers pré-alocados (Zero-GC) para validação de formação de comboios e escoltas
    private readonly freeFreighterSlots: number[] = new Array(
        AtlanticEncounterDirector.MAX_FREIGHTERS
    ).fill(-1);
    private readonly candShipX = new Float64Array(4);
    private readonly candShipZ = new Float64Array(4);
    private readonly candEscortX = new Float64Array(2);
    private readonly candEscortZ = new Float64Array(2);

    private currentZoneId: AtlanticZoneId = 'MID_ATLANTIC';
    private currentZoneLabel = 'MID-ATLANTIC GAP';

    private freighterSpawnTimer = OPENING_CONVOY_DELAY_SEC;
    private corvetteSpawnTimer = 18;
    private catalinaSpawnTimer: number = BALANCE_CONFIG.encounters.catalinaInitialSpawnDelaySec;
    private readonly catalinaTargetSlot = new Int8Array(
        AtlanticEncounterDirector.MAX_CATALINAS
    ).fill(-1);
    private readonly catalinaDirector = new CatalinaZoneDirector(
        AtlanticEncounterDirector.MAX_CATALINAS
    );
    private get catalinaSlotCooldownSec(): Float64Array {
        return this.catalinaDirector.slotCooldownSec;
    }
    private progressionPhase: ProgressionPhase = 'PHASE_0_OPENING';
    private cycleState: EncounterCycleState = 'PEAK';
    private openingConvoySpawned = false;
    private phase0Completed = false;
    private phase0ElapsedSec = 0;
    private reliefTimerSec = 0;
    private peakEncounterActive = false;
    private convoysSpawnedCount = 0;
    private convoysSunk = 0;
    private corvettesSpawnedCount = 0;
    private corvettesSunk = 0;
    private escalationTier = 0;
    private nextConvoyGroupId = 1;
    private nextAnchorPickIdx = 0;
    private readonly freighterGroupId = new Int32Array(
        AtlanticEncounterDirector.MAX_FREIGHTERS
    );
    private readonly freighterSunkByPlayer = new Uint8Array(
        AtlanticEncounterDirector.MAX_FREIGHTERS
    );
    private readonly corvetteCountedSunk = new Uint8Array(
        AtlanticEncounterDirector.MAX_CORVETTES
    );
    private readonly anchorViews: AnchorLike[] = [];
    private readonly threatSpawnScratch: ThreatSpawnOut = {
        x: 0,
        z: 0,
        headingRad: 0,
        bearingFromTargetRad: 0,
        distM: 0
    };
    private readonly metricsScratch: ProgressionMetricsOut = {
        convoyIntervalSec: 38,
        corvetteIntervalSec: 65,
        convoySize: 2,
        escortCount: 1,
        maxCorvettes: 1,
        maxCatalinas: 1
    };

    private readonly corvetteTargetCtx: CorvetteTargetContext = {
        x: 0,
        z: 0,
        vx: 0,
        vz: 0,
        depthState: 'SURFACE'
    };

    private readonly catalinaSubCtx: CatalinaSubmarineContext = {
        x: 0,
        y: 0,
        z: 0,
        headingRad: 0,
        depthM: 0,
        depthState: 'SURFACE',
        periscopeWakeVis: false,
        periscopeExtension: 0,
        lookoutRangeMult: 1,
        exposedCrewCount: 4
    };

    constructor(
        world3d: ArcadeWorld3D,
        fx: Effects3D,
        atlanticMap: NorthAtlanticMap3D,
        submarine: Submarine3D,
        callbacks: EncounterDirectorCallbacks,
        audio: IAudioSink = proceduralAudio
    ) {
        this.atlanticMap = atlanticMap;
        this.submarine = submarine;
        this.callbacks = callbacks;
        this.audio = audio;
        this.lorientService = new LorientServiceSystem(
            atlanticMap,
            audio,
            callbacks.onCombatMessage,
            callbacks.onLorientResupplyComplete
        );
        this.boundCorvetteShellImpact = (x, z) => this.callbacks.onCorvetteShellImpact(x, z);

        for (let i = 0; i < PlayerAnchorRegistry.MAX_PLAYERS; i++) {
            this.anchorViews.push({
                alive: false,
                x: 0,
                z: 0,
                depthState: 0,
                flags: 0
            });
        }

        // Pool fixo de cargueiros simultâneos (Zero-GC)
        for (let i = 0; i < AtlanticEncounterDirector.MAX_FREIGHTERS; i++) {
            const ship = new TargetShip3D(world3d, fx);
            ship.hide();
            ship.onSecondaryExplosion = (wx, wz) => {
                const dist = Math.hypot(wx - this.submarine.x, wz - this.submarine.z);
                this.audio.playExplosion(1.1, dist);
            };
            this.freighters.push(ship);
            this.allShipTargets.push(ship);
        }

        // Pool fixo de até 2 corvetas Classe Flower (escolta costeira + bloqueio ASW da Biscaia)
        for (let i = 0; i < AtlanticEncounterDirector.MAX_CORVETTES; i++) {
            const cv = new Corvette3D(world3d, fx);
            cv.deactivate();
            cv.onGunFire = (wx, wz) => {
                const dist = Math.hypot(wx - this.submarine.x, wz - this.submarine.z);
                this.audio.playCannonFire(false, dist);
            };
            cv.onShellFired = (mx, my, mz, bearingRad, flightDist) => {
                this.callbacks.onCorvetteShellFired?.(i, mx, my, mz, bearingRad, flightDist);
            };
            this.corvettes.push(cv);
            this.allShipTargets.push(cv);
        }

        // Pool fixo de até MAX_CATALINAS aeronaves PBY Catalina (controladas pelo diretor de zonas)
        for (let i = 0; i < AtlanticEncounterDirector.MAX_CATALINAS; i++) {
            const cat = new Catalina3D(world3d, fx);
            cat.onAlarmTriggered = (_distanceM, lookoutRangeMult) => {
                const localDist = Math.hypot(cat.x - this.submarine.x, cat.z - this.submarine.z);
                if (localDist > CATALINA_LOOKOUT_ALERT_M + 50) return;
                this.callbacks.onCameraShake(0.45);
                this.audio.playKlaxon();
                this.callbacks.onCombatMessage({
                    title: lookoutRangeMult >= 1
                        ? getCrewDialogue('catalinaSpotted2km')
                        : lookoutRangeMult > 0
                          ? getCrewDialogue('catalinaSpotted1km')
                          : getCrewDialogue('airAttack'),
                    color: CREW_DIALOGUE_COLORS.critical
                });
            };
            cat.onAttackStarted = () => {
                const localDist = Math.hypot(cat.x - this.submarine.x, cat.z - this.submarine.z);
                if (localDist > CATALINA_LOOKOUT_ALERT_M + 50) return;
                this.callbacks.onCombatMessage({
                    title: getCrewDialogue('airAttack'),
                    color: CREW_DIALOGUE_COLORS.critical
                });
            };
            cat.onStrafeBurst = (wx, wz) => {
                const dist = Math.hypot(wx - this.submarine.x, wz - this.submarine.z);
                this.audio.playMachineGunBurst(dist);
            };
            cat.onStrafeImpact = (x, z) => {
                fx.strafingSplash(x, z);
                const dist = Math.hypot(x - this.submarine.x, z - this.submarine.z);
                this.audio.playStrafeWaterSplash(dist);
            };
            cat.onStrafeCrewHit = (x, z) => this.callbacks.onStrafeCrewHit(x, z);
            cat.onBombDetonated = (x, z) => this.callbacks.onBombDetonated(x, z);
            cat.onBombReleased = (x, y, z, headingRad, inheritSpeed) => {
                this.callbacks.onCatalinaBombReleased?.(i, x, y, z, headingRad, inheritSpeed);
            };
            cat.onStrafeFired = (x, y, z, yawRad, pitchRad) => {
                this.callbacks.onCatalinaStrafeFired?.(i, x, y, z, yawRad, pitchRad);
            };
            cat.onEvaded = () => {
                const localDist = Math.hypot(cat.x - this.submarine.x, cat.z - this.submarine.z);
                if (localDist > CATALINA_LOOKOUT_ALERT_M + 200) return;
                this.callbacks.onCombatMessage({
                    title: getCrewDialogue('catalinaEvaded'),
                    color: CREW_DIALOGUE_COLORS.success
                });
            };
            this.catalinas.push(cat);
        }
    }

    public getZoneId(): AtlanticZoneId {
        return this.currentZoneId;
    }

    public getZoneLabel(): string {
        return this.currentZoneLabel;
    }

    public isResupplyActive(): boolean {
        return this.lorientService.isResupplyActive();
    }

    public getConvoysSunk(): number {
        return this.convoysSunk;
    }

    public getEscalationTier(): number {
        return this.escalationTier;
    }

    public onPromoteToHost(): void {
        const tierCfg = BALANCE_CONFIG.encounters.escalation[this.escalationTier];
        let activeCorvettes = 0;
        for (let c = 0; c < this.corvettes.length; c++) {
            this.corvettes[c].setEscalationProfile(
                tierCfg.corvetteReloadMult,
                tierCfg.corvetteChaseRangeM
            );
            if (this.corvettes[c].isActive) activeCorvettes++;
        }
        this.convoysSpawnedCount = Math.max(1, this.convoysSpawnedCount, this.convoysSunk);
        this.corvettesSpawnedCount = Math.max(
            this.corvettesSpawnedCount,
            activeCorvettes + this.convoysSunk
        );
        this.phase0Completed = this.convoysSunk >= 1 || this.corvettesSpawnedCount >= 1;
        this.openingConvoySpawned = true;
        this.progressionPhase = computeEncounterPhase(
            this.convoysSunk,
            this.corvettesSunk,
            this.phase0Completed
        );
        this.cycleState = 'PEAK';
        this.peakEncounterActive = activeCorvettes > 0;
    }

    public applyWorldSnapshot(snap: WorldSnapshotBuf, isKeyframe: boolean): void {
        for (let i = 0; i < this.freighters.length && i < snap.freighters.length; i++) {
            const s = snap.freighters[i];
            this.freighters[i].applyReplicaState(
                s.active,
                idxToShipState(s.stateIdx),
                s.x,
                s.z,
                s.headingRad,
                s.hp
            );
        }
        for (let i = 0; i < this.corvettes.length && i < snap.corvettes.length; i++) {
            const s = snap.corvettes[i];
            this.corvettes[i].applyReplicaState(
                s.active,
                idxToShipState(s.stateIdx),
                s.x,
                s.z,
                s.headingRad,
                s.hp
            );
        }
        for (let i = 0; i < this.catalinas.length && i < snap.catalinas.length; i++) {
            const s = snap.catalinas[i];
            this.catalinas[i].applyReplicaState(s.active, s.x, s.y, s.z, s.headingRad);
        }
        if (isKeyframe) {
            this.convoysSunk = snap.convoysSunk;
            this.escalationTier = snap.escalationTier;
        }
    }

    public setHiddenInDeep(isDeep: boolean): void {
        this.atlanticMap.setHiddenInDeep(isDeep);
        for (let i = 0; i < this.freighters.length; i++) {
            this.freighters[i].setHiddenInDeep(isDeep);
        }
        for (let i = 0; i < this.corvettes.length; i++) {
            this.corvettes[i].setHiddenInDeep(isDeep);
        }
        for (let i = 0; i < this.catalinas.length; i++) {
            this.catalinas[i].setHiddenInDeep(isDeep);
        }
    }

    public notifyCatalinaShotDown(slotIndex: number): void {
        this.catalinaDirector.notifyShotDown(slotIndex);
    }

    public syncPlayerSunkFreighters(): void {
        for (let c = 0; c < this.corvettes.length; c++) {
            const cv = this.corvettes[c];
            if (this.corvetteCountedSunk[c] === 0 && (cv.state === 'sinking' || cv.state === 'sunk')) {
                if (cv.hp <= 0 && cv.state === 'sinking') {
                    this.corvetteCountedSunk[c] = 1;
                    this.corvettesSunk++;
                }
            }
        }
        let changed = false;
        for (let i = 0; i < this.freighters.length; i++) {
            const f = this.freighters[i];
            const gid = this.freighterGroupId[i];
            if (gid <= 0 || this.freighterSunkByPlayer[i] !== 0) continue;
            if (f.state === 'sinking' || f.state === 'sunk') {
                this.freighterSunkByPlayer[i] = 1;
                changed = true;
            }
        }
        if (!changed) return;

        for (let i = 0; i < this.freighters.length; i++) {
            const gid = this.freighterGroupId[i];
            if (gid <= 0) continue;
            let allSunkInGroup = true;
            for (let j = 0; j < this.freighters.length; j++) {
                if (this.freighterGroupId[j] !== gid) continue;
                if (this.freighterSunkByPlayer[j] === 0) {
                    allSunkInGroup = false;
                    break;
                }
            }
            if (allSunkInGroup) {
                for (let j = 0; j < this.freighters.length; j++) {
                    if (this.freighterGroupId[j] === gid) {
                        this.freighterGroupId[j] = 0;
                        this.freighterSunkByPlayer[j] = 0;
                    }
                }
                this.convoysSunk++;
                const newTier = computeEscalationTier(this.convoysSunk);
                if (newTier > this.escalationTier) {
                    this.escalationTier = newTier;
                    const tierCfg = BALANCE_CONFIG.encounters.escalation[this.escalationTier];
                    for (let c = 0; c < this.corvettes.length; c++) {
                        this.corvettes[c].setEscalationProfile(
                            tierCfg.corvetteReloadMult,
                            tierCfg.corvetteChaseRangeM
                        );
                    }
                    this.callbacks.onCombatMessage({
                        title: getCrewDialogue('escalationTierUp'),
                        color: CREW_DIALOGUE_COLORS.warning
                    });
                }
            }
        }
    }

    public getNearestActiveCatalina(subX: number, subZ: number): Catalina3D | null {
        let nearest: Catalina3D | null = null;
        let nearestDistSq = Number.POSITIVE_INFINITY;
        for (let i = 0; i < this.catalinas.length; i++) {
            const cat = this.catalinas[i];
            if (!cat.isInScene) continue;
            const dx = cat.x - subX;
            const dz = cat.z - subZ;
            const dSq = dx * dx + dz * dz;
            if (dSq < nearestDistSq) {
                nearestDistSq = dSq;
                nearest = cat;
            }
        }
        return nearest;
    }

    public getNearestCatalinaStatus(subX: number, subZ: number): CatalinaAlertStatus {
        const nearest = this.getNearestActiveCatalina(subX, subZ);
        return (nearest ?? this.catalinas[0]).getStatus(subX, subZ);
    }

    public triggerCatalinaForTest(): void {
        if (this.atlanticMap.isInsideLorientSafeZone(this.submarine.x, this.submarine.z)) {
            return;
        }
        for (let i = 0; i < this.catalinas.length; i++) {
            if (!this.catalinas[i].isInScene) {
                this.catalinas[i].forceSpawn(
                    this.submarine.x,
                    this.submarine.z,
                    this.submarine.headingRad
                );
                return;
            }
        }
    }

    public buildLorientStatus(): LorientBaseStatus {
        return this.lorientService.buildStatus(this.submarine, this.localIsRenegade);
    }

    public updateZoneAndDirector(
        dt: number,
        subTel: SubmarineTelemetry3D,
        shipsSunk: number,
        trackedVessel: TrackableSurfaceVessel | null
    ): void {
        this.catalinaDirector.stepCooldowns(dt);
        this.updateZoneAndLorientBase(dt, subTel);
        if (this.replicaMode) return;
        this.syncAnchorViews(subTel);
        this.updateZoneEncounterDirector(dt, subTel, shipsSunk, trackedVessel);
        if (
            subTel.damage.fuelPct <= 0 &&
            this.phase0Completed &&
            (this.corvettesSunk >= CATALINA_UNLOCK_CORVETTES_SUNK ||
                this.anchorRegistry.hasAnyHunted()) &&
            !this.catalinaDirector.isGlobalCooldownActive() &&
            !this.atlanticMap.isInsideLorientSafeZone(this.submarine.x, this.submarine.z)
        ) {
            const stage = this.convoysSunk + Math.floor(this.corvettesSunk * 0.5);
            const metrics = computePhaseSpawnProfile(
                this.progressionPhase,
                stage,
                this.metricsScratch
            );
            let activeCatalinas = 0;
            let freeSlot = -1;
            for (let i = 0; i < this.catalinas.length; i++) {
                if (this.catalinas[i].isInScene) {
                    activeCatalinas++;
                } else if (freeSlot < 0 && this.catalinaSlotCooldownSec[i] <= 0) {
                    freeSlot = i;
                }
            }
            if (activeCatalinas < metrics.maxCatalinas && freeSlot >= 0) {
                if (
                    sampleHunterThreatSpawn(
                        NORTH_ATLANTIC_THEATER,
                        this.anchorViews,
                        this.submarine.x,
                        this.submarine.z,
                        2150,
                        2400,
                        true,
                        this.threatSpawnScratch
                    )
                ) {
                    this.catalinas[freeSlot].spawnFromDirection(
                        this.submarine.x,
                        this.submarine.z,
                        this.threatSpawnScratch.bearingFromTargetRad,
                        this.threatSpawnScratch.distM
                    );
                }
            }
        }
    }

    public updateEntities(dt: number, timeSec: number, subTel: SubmarineTelemetry3D): void {
        if (this.replicaMode) {
            for (let i = 0; i < this.freighters.length; i++) {
                this.freighters[i].updateReplicaVisuals(dt);
            }
            for (let i = 0; i < this.corvettes.length; i++) {
                this.corvettes[i].updateVisualShells(dt);
            }
            for (let i = 0; i < this.catalinas.length; i++) {
                this.catalinas[i].updateVisualBombs(dt);
            }
            return;
        }
        for (let i = 0; i < this.freighters.length; i++) {
            const ship = this.freighters[i];
            ship.update(dt, timeSec);
            if (ship.isAlive) {
                this.keepFreighterInNavigableWaters(ship);
            }
        }

        const localSlot = session.mode === 'MULTI' ? session.localSlot : 0;
        const localFlags = this.localIsRenegade ? SUB_FLAG_RENEGADE : 0;
        const localAnchor = this.anchorRegistry.syncFromSubmarine(
            localSlot,
            this.submarine,
            subTel,
            localFlags
        );

        for (let i = 0; i < this.corvettes.length; i++) {
            const cv = this.corvettes[i];
            const target =
                this.anchorRegistry.getNearestAlive(cv.x, cv.z, true, true) ?? localAnchor;
            const targetInLorientSafe =
                (target.flags & SUB_FLAG_RENEGADE) === 0 &&
                this.atlanticMap.isInsideLorientSafeZone(target.x, target.z);
            this.corvetteTargetCtx.x = target.x;
            this.corvetteTargetCtx.z = target.z;
            this.corvetteTargetCtx.vx = target.vx;
            this.corvetteTargetCtx.vz = target.vz;
            this.corvetteTargetCtx.depthState = target.depthState;

            cv.setSuppressFire(targetInLorientSafe);
            cv.update(
                dt,
                timeSec,
                this.corvetteTargetCtx,
                target.slotId === localSlot ? subTel.stageConfig.aiDetectionMult : 1.0,
                this.boundCorvetteShellImpact
            );
            if (cv.isAlive) {
                this.keepCorvetteOutOfLandAndSafeZone(cv);
            }
        }

        for (let i = 0; i < this.catalinas.length; i++) {
            const cat = this.catalinas[i];
            if (cat.isCrashing) {
                cat.update(dt, timeSec, this.catalinaSubCtx);
                continue;
            }
            if (!cat.isInScene) {
                this.catalinaTargetSlot[i] = -1;
            }
            let target =
                this.catalinaTargetSlot[i] >= 0
                    ? this.anchorRegistry.anchors[this.catalinaTargetSlot[i]]
                    : null;
            if (
                target &&
                (!target.alive ||
                    target.depthState === 'DEEP' ||
                    (target.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0 ||
                    ((target.flags & SUB_FLAG_RENEGADE) === 0 &&
                        this.atlanticMap.isInsideLorientSafeZone(target.x, target.z)))
            ) {
                target = null;
                this.catalinaTargetSlot[i] = -1;
            }
            if (!target) {
                let bestDistSq = Infinity;
                for (let s = 0; s < this.anchorRegistry.anchors.length; s++) {
                    const a = this.anchorRegistry.anchors[s];
                    if (
                        !a.alive ||
                        a.depthState === 'DEEP' ||
                        (a.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0 ||
                        ((a.flags & SUB_FLAG_RENEGADE) === 0 &&
                            this.atlanticMap.isInsideLorientSafeZone(a.x, a.z))
                    ) {
                        continue;
                    }
                    const dx = a.x - cat.x;
                    const dz = a.z - cat.z;
                    const dSq = dx * dx + dz * dz;
                    if (dSq < bestDistSq) {
                        bestDistSq = dSq;
                        target = a;
                    }
                }
                if (target) {
                    this.catalinaTargetSlot[i] = target.slotId;
                } else {
                    if (cat.isInScene) {
                        cat.abortPursuit(
                            NorthAtlanticMap3D.LORIENT_DOCK_X,
                            NorthAtlanticMap3D.LORIENT_DOCK_Z
                        );
                    }
                    continue;
                }
            }
            const targetInLorientSafe =
                (target.flags & SUB_FLAG_RENEGADE) === 0 &&
                this.atlanticMap.isInsideLorientSafeZone(target.x, target.z);
            if (
                targetInLorientSafe ||
                (cat.isInScene &&
                    this.atlanticMap.isInsideLorientSafeZone(cat.x, cat.z))
            ) {
                cat.abortPursuit(
                    NorthAtlanticMap3D.LORIENT_DOCK_X,
                    NorthAtlanticMap3D.LORIENT_DOCK_Z
                );
            }

            this.catalinaSubCtx.x = target.x;
            this.catalinaSubCtx.y = target.y;
            this.catalinaSubCtx.z = target.z;
            this.catalinaSubCtx.headingRad = target.headingRad;
            this.catalinaSubCtx.depthM = target.depthM;
            this.catalinaSubCtx.depthState = target.depthState;
            this.catalinaSubCtx.periscopeWakeVis = target.periscopeWakeVis;
            this.catalinaSubCtx.periscopeExtension = target.periscopeExtension;
            this.catalinaSubCtx.lookoutRangeMult = target.lookoutRangeMult;
            this.catalinaSubCtx.exposedCrewCount = target.exposedCrewCount;

            cat.update(dt, timeSec, this.catalinaSubCtx);
        }
    }

    private updateZoneAndLorientBase(dt: number, subTel: SubmarineTelemetry3D): void {
        const prevZone = this.currentZoneId;
        const zone = this.atlanticMap.getZoneAt(this.submarine.x, this.submarine.z);
        this.currentZoneId = zone.id;
        this.currentZoneLabel = zone.label;

        if (prevZone !== zone.id && this.phase0Completed && this.cycleState === 'PEAK') {
            if (zone.id === 'US_COAST') {
                this.freighterSpawnTimer = Math.min(this.freighterSpawnTimer, 4.0);
                this.catalinaSpawnTimer = Math.min(this.catalinaSpawnTimer, 34);
                this.corvetteSpawnTimer = Math.min(this.corvetteSpawnTimer, 38);
            } else if (zone.id === 'BISCAY_CHANNEL') {
                this.catalinaSpawnTimer = Math.min(this.catalinaSpawnTimer, 11);
                this.corvetteSpawnTimer = Math.min(this.corvetteSpawnTimer, 9);
            } else if (zone.id === 'MID_ATLANTIC') {
                this.freighterSpawnTimer = Math.min(this.freighterSpawnTimer, 7.5);
            }
        }

        this.lorientService.update(dt, this.submarine, subTel, this.localIsRenegade);
    }

    private syncAnchorViews(subTel: SubmarineTelemetry3D): void {
        const localSlot = session.mode === 'MULTI' ? session.localSlot : 0;
        const localFlags = this.localIsRenegade ? SUB_FLAG_RENEGADE : 0;
        this.anchorRegistry.syncFromSubmarine(
            localSlot,
            this.submarine,
            subTel,
            localFlags
        );
        for (let i = 0; i < this.anchorViews.length; i++) {
            const src = this.anchorRegistry.anchors[i];
            const dst = this.anchorViews[i];
            dst.alive = src.alive;
            dst.x = src.x;
            dst.z = src.z;
            dst.depthState =
                src.depthState === 'DEEP' ? 2 : src.depthState === 'PERISCOPE' ? 1 : 0;
            dst.flags = src.flags;
        }
    }

    private pickActivePlayerAnchor(
        requireVisibleAir: boolean,
        excludeLorient: boolean
    ): AnchorLike | null {
        const n = this.anchorViews.length;
        for (let step = 0; step < n; step++) {
            const idx = (this.nextAnchorPickIdx + step) % n;
            const a = this.anchorViews[idx];
            if (!a.alive) continue;
            if (requireVisibleAir) {
                if (a.depthState === 2 || (a.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0) {
                    continue;
                }
            }
            if (excludeLorient) {
                if (
                    (a.flags & SUB_FLAG_RENEGADE) === 0 &&
                    this.atlanticMap.isInsideLorientSafeZone(a.x, a.z)
                ) {
                    continue;
                }
                if (
                    Math.hypot(
                        a.x - NorthAtlanticMap3D.LORIENT_DOCK_X,
                        a.z - NorthAtlanticMap3D.LORIENT_DOCK_Z
                    ) < ATLANTIC_GEO.LORIENT_AI_SPAWN_EXCLUSION_M
                ) {
                    continue;
                }
            }
            this.nextAnchorPickIdx = (idx + 1) % n;
            return a;
        }
        return null;
    }

    private updateZoneEncounterDirector(
        dt: number,
        subTel: SubmarineTelemetry3D,
        _shipsSunk: number,
        trackedVessel: TrackableSurfaceVessel | null
    ): void {
        if (this.replicaMode) {
            return;
        }
        const despawnDistM = BALANCE_CONFIG.encounters.surfaceDespawnDistanceM;

        let activeFreighters = 0;
        for (let i = 0; i < this.freighters.length; i++) {
            const f = this.freighters[i];
            if (!f.isActiveInScene) continue;
            const d = this.anchorRegistry.getMinDistToAnyAlive(f.x, f.z);
            const hitEastExit =
                f.isAlive && shouldRecycleEastboundShip(NORTH_ATLANTIC_THEATER, f.x, f.z);
            if ((d > despawnDistM && f !== trackedVessel) || hitEastExit) {
                this.freighterGroupId[i] = 0;
                this.freighterSunkByPlayer[i] = 0;
                f.hide();
                this.callbacks.onResetFreighterSpot(i);
                continue;
            }
            if (f.isAlive) {
                activeFreighters++;
            }
        }

        let activeCorvettes = 0;
        for (let i = 0; i < this.corvettes.length; i++) {
            const cv = this.corvettes[i];
            if (!cv.isActive) continue;
            const d = this.anchorRegistry.getMinDistToAnyAlive(cv.x, cv.z);
            if (d > despawnDistM) {
                cv.deactivate();
                this.callbacks.onResetCorvetteSpot(i);
                continue;
            }
            if (cv.isAlive) {
                activeCorvettes++;
            }
        }

        const refAnchor =
            this.pickActivePlayerAnchor(false, false) ?? this.anchorViews[0];

        // Fase 0 — Abertura Didática: mar vazio no início, depois 1 comboio (2 mercantes, 0 corvetas, 0 Catalinas)
        if (!this.phase0Completed) {
            this.progressionPhase = 'PHASE_0_OPENING';
            if (!this.openingConvoySpawned) {
                this.freighterSpawnTimer -= dt;
                if (this.freighterSpawnTimer <= 0) {
                    const spawned = this.spawnWestboundConvoy(
                        refAnchor,
                        INITIAL_ENCOUNTER_SHIP_COUNT,
                        0,
                        INITIAL_ENCOUNTER_DIST_M,
                        INITIAL_ENCOUNTER_DIST_M + 60,
                        subTel.depthState,
                        true
                    );
                    if (spawned) {
                        this.openingConvoySpawned = true;
                        this.phase0ElapsedSec = 0;
                    } else {
                        this.freighterSpawnTimer = BALANCE_CONFIG.encounters.routePendingRecheckSec;
                    }
                }
            } else {
                this.phase0ElapsedSec += dt;
                if (
                    this.convoysSunk >= 1 ||
                    activeFreighters === 0 ||
                    this.phase0ElapsedSec >= PHASE_0_FALLBACK_SEC
                ) {
                    this.phase0Completed = true;
                    this.progressionPhase = computeEncounterPhase(
                        this.convoysSunk,
                        this.corvettesSunk,
                        true
                    );
                    this.cycleState = 'RELIEF';
                    this.reliefTimerSec = sampleReliefWindowSec();
                    this.peakEncounterActive = false;
                }
            }
            return;
        }

        // Fases 1, 2, 3 + Ciclo Dente de Serra (PICO <-> ALÍVIO)
        this.progressionPhase = computeEncounterPhase(
            this.convoysSunk,
            this.corvettesSunk,
            true
        );
        const stage = this.convoysSunk + Math.floor(this.corvettesSunk * 0.5);
        const metrics = computePhaseSpawnProfile(
            this.progressionPhase,
            stage,
            this.metricsScratch
        );

        let activeCatalinas = 0;
        for (let i = 0; i < this.catalinas.length; i++) {
            if (this.catalinas[i].isInScene) {
                activeCatalinas++;
            }
        }
        const anyHunted = this.anchorRegistry.hasAnyHunted();

        if (this.cycleState === 'RELIEF') {
            this.reliefTimerSec -= dt;
            if (this.reliefTimerSec <= 0) {
                this.cycleState = 'PEAK';
                this.freighterSpawnTimer = 0;
                this.corvetteSpawnTimer = 0;
                this.peakEncounterActive = false;
            }
            if (!anyHunted) {
                return;
            }
        } else if (
            this.peakEncounterActive &&
            activeFreighters === 0 &&
            activeCorvettes === 0 &&
            activeCatalinas === 0
        ) {
            this.cycleState = 'RELIEF';
            this.reliefTimerSec = sampleReliefWindowSec();
            this.peakEncounterActive = false;
            return;
        }

        if (this.cycleState === 'PEAK') {
            const allowStacking = this.progressionPhase === 'PHASE_3_CLIMAX';
            if (
                activeFreighters < AtlanticEncounterDirector.MAX_FREIGHTERS &&
                (allowStacking || (!this.peakEncounterActive && activeFreighters === 0 && activeCorvettes === 0))
            ) {
                this.freighterSpawnTimer -= dt;
                if (this.freighterSpawnTimer <= 0 || activeFreighters === 0) {
                    const minD = BALANCE_CONFIG.encounters.minSurfaceSpawnDistanceM;
                    const maxD = BALANCE_CONFIG.encounters.maxSurfaceSpawnDistanceM;
                    const spawned = this.spawnWestboundConvoy(
                        refAnchor,
                        metrics.convoySize,
                        metrics.escortCount,
                        minD,
                        maxD,
                        subTel.depthState,
                        false
                    );
                    if (spawned) {
                        this.peakEncounterActive = true;
                        this.freighterSpawnTimer = metrics.convoyIntervalSec;
                    } else {
                        this.freighterSpawnTimer = BALANCE_CONFIG.encounters.routePendingRecheckSec;
                    }
                }
            }

            if (
                allowStacking &&
                activeCorvettes < metrics.maxCorvettes &&
                this.corvetteSpawnTimer > 0
            ) {
                this.corvetteSpawnTimer -= dt;
            } else if (allowStacking && activeCorvettes < metrics.maxCorvettes) {
                const target = this.pickActivePlayerAnchor(false, true) ?? refAnchor;
                const spawned = this.spawnHunterCorvette(target, subTel.depthState);
                this.corvetteSpawnTimer = spawned
                    ? metrics.corvetteIntervalSec
                    : BALANCE_CONFIG.encounters.routePendingRecheckSec;
            }
        }

        // Catalina: desbloqueia após 2ª corveta afundada (ou HUNTED); cooldown global 5-9 min
        const catalinaUnlocked =
            this.corvettesSunk >= CATALINA_UNLOCK_CORVETTES_SUNK || anyHunted;

        if (
            catalinaUnlocked &&
            (this.cycleState === 'PEAK' || anyHunted) &&
            !this.catalinaDirector.isGlobalCooldownActive() &&
            activeCatalinas < metrics.maxCatalinas
        ) {
            const catTarget = this.pickActivePlayerAnchor(true, true);
            if (catTarget) {
                const targetZone = this.atlanticMap.getZoneAt(catTarget.x, catTarget.z).id;
                const airZone =
                    targetZone === 'LORIENT_HARBOR' ? 'BISCAY_CHANNEL' : targetZone;
                const zoneSlot = getCatalinaSlotForZone(airZone);
                if (
                    zoneSlot >= 0 &&
                    zoneSlot < this.catalinas.length &&
                    !this.catalinas[zoneSlot].isInScene &&
                    this.catalinaDirector.canSpawnInSlot(zoneSlot)
                ) {
                    this.catalinaSpawnTimer -= dt;
                    if (this.catalinaSpawnTimer <= 0) {
                        if (
                            sampleHunterThreatSpawn(
                                NORTH_ATLANTIC_THEATER,
                                this.anchorViews,
                                catTarget.x,
                                catTarget.z,
                                2150,
                                2400,
                                true,
                                this.threatSpawnScratch
                            )
                        ) {
                            this.catalinas[zoneSlot].spawnFromDirection(
                                catTarget.x,
                                catTarget.z,
                                this.threatSpawnScratch.bearingFromTargetRad,
                                this.threatSpawnScratch.distM
                            );
                            this.catalinaSpawnTimer = Phaser.Math.FloatBetween(24, 48);
                        } else {
                            this.catalinaSpawnTimer =
                                BALANCE_CONFIG.encounters.routePendingRecheckSec;
                        }
                    }
                }
            }
        }
    }

    private spawnWestboundConvoy(
        refAnchor: AnchorLike,
        desiredShips: number,
        desiredEscorts: number,
        minDistM: number,
        maxDistM: number,
        depthState: DepthState,
        isOpening: boolean
    ): boolean {
        let freeCount = 0;
        for (let i = 0; i < this.freighters.length && freeCount < desiredShips; i++) {
            if (!this.freighters[i].isActiveInScene) {
                this.freeFreighterSlots[freeCount++] = i;
            }
        }
        if (freeCount === 0) return false;

        let escortCount = 0;
        for (let c = 0; c < this.corvettes.length && escortCount < desiredEscorts; c++) {
            if (!this.corvettes[c].isActive) {
                escortCount++;
            }
        }

        const longSpacing = CONVOY_LONG_SPACING_M;
        const latSpacing = CONVOY_LAT_SPACING_M;

        const courseHeading = isOpening
            ? sampleOpeningInterceptConvoy(
                  NORTH_ATLANTIC_THEATER,
                  this.anchorViews,
                  refAnchor.x,
                  refAnchor.z,
                  freeCount,
                  longSpacing,
                  latSpacing,
                  this.candShipX,
                  this.candShipZ,
                  this.candEscortX,
                  this.candEscortZ
              )
            : sampleWestboundConvoySpawn(
                  NORTH_ATLANTIC_THEATER,
                  this.anchorViews,
                  refAnchor.x,
                  refAnchor.z,
                  freeCount,
                  escortCount,
                  longSpacing,
                  latSpacing,
                  minDistM,
                  maxDistM,
                  this.candShipX,
                  this.candShipZ,
                  this.candEscortX,
                  this.candEscortZ
              );
        if (Number.isNaN(courseHeading)) return false;

        const groupId = this.nextConvoyGroupId++;
        const groupSpeed = isOpening
            ? Phaser.Math.FloatBetween(
                  INITIAL_ENCOUNTER_SPEED_MIN_MPS,
                  INITIAL_ENCOUNTER_SPEED_MAX_MPS
              )
            : Phaser.Math.FloatBetween(4.8, 6.6);

        for (let i = 0; i < freeCount; i++) {
            const slotIdx = this.freeFreighterSlots[i];
            this.freighterGroupId[slotIdx] = groupId;
            this.freighterSunkByPlayer[slotIdx] = 0;
            this.freighters[slotIdx].spawnOnCourse(
                this.candShipX[i],
                this.candShipZ[i],
                courseHeading,
                {
                    highValue: !isOpening && freeCount >= 3,
                    speedOverride: groupSpeed,
                    presetSeed: isOpening ? undefined : 3 + i
                }
            );
            this.freighters[slotIdx].setHiddenInDeep(depthState === 'DEEP');
            this.callbacks.onResetFreighterSpot(slotIdx);
        }
        this.convoysSpawnedCount++;

        let ePlaced = 0;
        for (let c = 0; c < this.corvettes.length && ePlaced < escortCount; c++) {
            const cv = this.corvettes[c];
            if (!cv.isActive) {
                this.corvetteCountedSunk[c] = 0;
                cv.activateEscort(
                    this.candEscortX[ePlaced],
                    this.candEscortZ[ePlaced],
                    courseHeading,
                    groupSpeed
                );
                cv.setHiddenInDeep(depthState === 'DEEP');
                this.callbacks.onResetCorvetteSpot(c);
                this.corvettesSpawnedCount++;
                ePlaced++;
            }
        }

        if (!isOpening) {
            if (depthState === 'DEEP') {
                this.callbacks.onCombatMessage({
                    title: getCrewDialogue(
                        freeCount >= 2 ? 'hydrophoneConvoy' : 'hydrophoneMerchant'
                    ),
                    color: CREW_DIALOGUE_COLORS.acoustic
                });
            } else if (depthState === 'PERISCOPE') {
                this.callbacks.onCombatMessage({
                    title: getCrewDialogue(
                        freeCount >= 2 ? 'periscopeConvoy' : 'periscopeContact'
                    ),
                    color: CREW_DIALOGUE_COLORS.acoustic
                });
            }
        }
        return true;
    }

    private spawnHunterCorvette(target: AnchorLike, depthState: DepthState): boolean {
        let freeCvIdx = -1;
        for (let i = 0; i < this.corvettes.length; i++) {
            if (!this.corvettes[i].isActive) {
                freeCvIdx = i;
                break;
            }
        }
        if (freeCvIdx < 0) return false;

        const minSpawnDist = Math.max(
            MIN_ENCOUNTER_SPAWN_DIST_M,
            BALANCE_CONFIG.encounters.minSurfaceSpawnDistanceM
        );
        const maxSpawnDist = BALANCE_CONFIG.encounters.maxSurfaceSpawnDistanceM;

        if (
            !sampleHunterThreatSpawn(
                NORTH_ATLANTIC_THEATER,
                this.anchorViews,
                target.x,
                target.z,
                minSpawnDist,
                maxSpawnDist,
                false,
                this.threatSpawnScratch
            )
        ) {
            return false;
        }

        const freeCv = this.corvettes[freeCvIdx];
        this.corvetteCountedSunk[freeCvIdx] = 0;
        freeCv.activateHunter(
            this.threatSpawnScratch.x,
            this.threatSpawnScratch.z,
            target.x,
            target.z
        );
        freeCv.setHiddenInDeep(depthState === 'DEEP');
        this.callbacks.onResetCorvetteSpot(freeCvIdx);
        this.corvettesSpawnedCount++;
        return true;
    }

    private keepFreighterInNavigableWaters(ship: TargetShip3D): void {
        const col = this.atlanticMap.resolveCircleCollision(
            ship.x,
            ship.z,
            TargetShip3D.COLLISION_RADIUS + 42
        );
        if (col.collided) {
            ship.steerAwayFromBoundary(col.x, col.z, col.normalX, col.normalZ);
        }

        const maxCorridorZ = NorthAtlanticMap3D.PATROL_HALF_Z + 120;
        if (Math.abs(ship.z) > maxCorridorZ) {
            const sign = Math.sign(ship.z);
            ship.steerAwayFromBoundary(ship.x, sign * maxCorridorZ, 0, -sign);
        }
    }

    private keepCorvetteOutOfLandAndSafeZone(cv: Corvette3D): void {
        const col = this.atlanticMap.resolveCircleCollision(
            cv.x,
            cv.z,
            Corvette3D.COLLISION_RADIUS + 38
        );
        if (col.collided) {
            cv.repelFromObstacle(col.x, col.z, col.normalX, col.normalZ);
        }

        const dx = cv.x - NorthAtlanticMap3D.LORIENT_DOCK_X;
        const dz = cv.z - NorthAtlanticMap3D.LORIENT_DOCK_Z;
        const dist = Math.hypot(dx, dz);
        const safeR = NorthAtlanticMap3D.LORIENT_SAFE_RADIUS_M + 15;
        if (dist < safeR) {
            const nx = dist > 1 ? dx / dist : -1;
            const nz = dist > 1 ? dz / dist : 0;
            cv.repelFromObstacle(
                NorthAtlanticMap3D.LORIENT_DOCK_X + nx * safeR,
                NorthAtlanticMap3D.LORIENT_DOCK_Z + nz * safeR,
                nx,
                nz
            );
        }

        const maxCorridorZ = NorthAtlanticMap3D.PATROL_HALF_Z + 90;
        if (Math.abs(cv.z) > maxCorridorZ) {
            const sign = Math.sign(cv.z);
            cv.repelFromObstacle(cv.x, sign * maxCorridorZ, 0, -sign);
        }
    }
}
