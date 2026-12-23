import Phaser from 'phaser';
import { ArcadeWorld3D } from '../engine3d/ArcadeWorld3D';
import { Effects3D } from '../engine3d/Effects3D';
import { Catalina3D, CatalinaSubmarineContext } from '../entities/Catalina3D';
import { Corvette3D, CorvetteTargetContext } from '../entities/Corvette3D';
import { NorthAtlanticMap3D } from '../entities/NorthAtlanticMap3D';
import { Submarine3D } from '../entities/Submarine3D';
import { TargetShip3D } from '../entities/TargetShip3D';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import { getCatalinaSlotForZone } from '../net/MultiplayerRules';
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
    SubmarineTelemetry3D
} from '../GameTypes';
import type { IAudioSink } from '../core/IAudioSink';
import { proceduralAudio } from '../ProceduralAudio';
import { LorientServiceSystem } from './LorientServiceSystem';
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

    private readonly world3d: ArcadeWorld3D;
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

    private freighterSpawnTimer = 4.2;
    private corvetteSpawnTimer = 115;
    private catalinaSpawnTimer = 190;
    private readonly catalinaSlotCooldownSec = new Float64Array(
        AtlanticEncounterDirector.MAX_CATALINAS
    );
    private convoysSpawnedCount = 0;
    private convoysSunk = 0;
    private escalationTier = 0;
    private nextConvoyGroupId = 1;
    private readonly freighterGroupId = new Int32Array(
        AtlanticEncounterDirector.MAX_FREIGHTERS
    );
    private readonly freighterSunkByPlayer = new Uint8Array(
        AtlanticEncounterDirector.MAX_FREIGHTERS
    );
    private initialOpeningDone = false;

    private readonly fixedRoutes: FixedRouteSlot[] = [
        {
            active: false,
            cooldownSec: 4,
            shipIndices: [-1, -1, -1, -1],
            shipCount: 0,
            baseStartX: -1080,
            baseStartZ: -800,
            baseEndX: 1080,
            baseEndZ: -160,
            lastStartX: -1080,
            lastStartZ: -800,
            lastEndX: 1080,
            lastEndZ: -160,
            endX: 1080,
            endZ: -160,
            headingRad: Math.PI
        }
    ];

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
        this.world3d = world3d;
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

        // Pool fixo de até 4 cargueiros simultâneos (suporta comboios 2..4 na Costa Americana)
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
            cat.onEvaded = () => {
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
        if (slotIndex < 0 || slotIndex >= this.catalinaSlotCooldownSec.length) return;
        this.catalinaSlotCooldownSec[slotIndex] = Phaser.Math.FloatBetween(
            BALANCE_CONFIG.encounters.catalinaShotDownMinSec,
            BALANCE_CONFIG.encounters.catalinaShotDownMaxSec
        );
    }

    public syncPlayerSunkFreighters(): void {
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
                const newTier = Math.min(
                    this.convoysSunk,
                    BALANCE_CONFIG.encounters.escalation.length - 1
                );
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
        for (let i = 0; i < this.catalinaSlotCooldownSec.length; i++) {
            if (this.catalinaSlotCooldownSec[i] > 0) {
                this.catalinaSlotCooldownSec[i] = Math.max(
                    0,
                    this.catalinaSlotCooldownSec[i] - dt
                );
            }
        }
        this.updateZoneAndLorientBase(dt, subTel);
        this.updateZoneEncounterDirector(dt, subTel, shipsSunk, trackedVessel);
        this.updateFixedRoutes(dt);
        if (
            subTel.damage.fuelPct <= 0 &&
            (shipsSunk >= BALANCE_CONFIG.encounters.catalinaUnlockMerchantsSunk ||
                this.convoysSunk >= 1) &&
            !this.atlanticMap.isInsideLorientSafeZone(this.submarine.x, this.submarine.z)
        ) {
            const tierCfg = BALANCE_CONFIG.encounters.escalation[this.escalationTier];
            let activeCatalinas = 0;
            let freeSlot = -1;
            for (let i = 0; i < this.catalinas.length; i++) {
                if (this.catalinas[i].isInScene) {
                    activeCatalinas++;
                } else if (freeSlot < 0 && this.catalinaSlotCooldownSec[i] <= 0) {
                    freeSlot = i;
                }
            }
            if (activeCatalinas < tierCfg.maxCatalinas && freeSlot >= 0) {
                this.catalinas[freeSlot].setReattackStaggerOffset(
                    activeCatalinas * BALANCE_CONFIG.encounters.catalinaStaggerSec
                );
                this.catalinas[freeSlot].forceSpawn(
                    this.submarine.x,
                    this.submarine.z,
                    this.submarine.headingRad
                );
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

        const anchor = this.anchorRegistry.syncFromSubmarine(0, this.submarine, subTel);
        const subInLorientSafe =
            !this.localIsRenegade &&
            this.atlanticMap.isInsideLorientSafeZone(anchor.x, anchor.z);

        this.corvetteTargetCtx.x = anchor.x;
        this.corvetteTargetCtx.z = anchor.z;
        this.corvetteTargetCtx.vx = anchor.vx;
        this.corvetteTargetCtx.vz = anchor.vz;
        this.corvetteTargetCtx.depthState = anchor.depthState;

        for (let i = 0; i < this.corvettes.length; i++) {
            const cv = this.corvettes[i];
            cv.setSuppressFire(subInLorientSafe);
            cv.update(
                dt,
                timeSec,
                this.corvetteTargetCtx,
                subTel.stageConfig.aiDetectionMult,
                this.boundCorvetteShellImpact
            );
            if (cv.isAlive) {
                this.keepCorvetteOutOfLandAndSafeZone(cv);
            }
        }

        for (let i = 0; i < this.catalinas.length; i++) {
            const cat = this.catalinas[i];
            if (
                subInLorientSafe ||
                (cat.isInScene &&
                    this.atlanticMap.isInsideLorientSafeZone(cat.x, cat.z))
            ) {
                cat.abortPursuit(
                    NorthAtlanticMap3D.LORIENT_DOCK_X,
                    NorthAtlanticMap3D.LORIENT_DOCK_Z
                );
            }
        }

        this.catalinaSubCtx.x = this.submarine.x;
        this.catalinaSubCtx.y = this.submarine.y;
        this.catalinaSubCtx.z = this.submarine.z;
        this.catalinaSubCtx.headingRad = this.submarine.headingRad;
        this.catalinaSubCtx.depthM = subTel.depthM;
        this.catalinaSubCtx.depthState = subTel.depthState;
        this.catalinaSubCtx.periscopeWakeVis = subTel.periscopeWakeVis;
        this.catalinaSubCtx.periscopeExtension = subTel.periscopeExtension;
        this.catalinaSubCtx.lookoutRangeMult = this.submarine.getLookoutRangeMultiplier();
        this.catalinaSubCtx.exposedCrewCount = this.submarine.getExposedCrewCount();

        for (let i = 0; i < this.catalinas.length; i++) {
            this.catalinas[i].update(dt, timeSec, this.catalinaSubCtx);
        }
    }

    private updateZoneAndLorientBase(dt: number, subTel: SubmarineTelemetry3D): void {
        const prevZone = this.currentZoneId;
        const zone = this.atlanticMap.getZoneAt(this.submarine.x, this.submarine.z);
        this.currentZoneId = zone.id;
        this.currentZoneLabel = zone.label;

        if (prevZone !== zone.id) {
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

    private updateZoneEncounterDirector(
        dt: number,
        subTel: SubmarineTelemetry3D,
        shipsSunk: number,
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
            const d = Math.hypot(f.x - this.submarine.x, f.z - this.submarine.z);
            if (d > despawnDistM && f !== trackedVessel) {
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
            const d = Math.hypot(cv.x - this.submarine.x, cv.z - this.submarine.z);
            if (d > despawnDistM) {
                cv.deactivate();
                this.callbacks.onResetCorvetteSpot(i);
                continue;
            }
            if (cv.isAlive) {
                activeCorvettes++;
            }
        }

        const zone = this.currentZoneId;
        const inLorientSafe = zone === 'LORIENT_HARBOR';

        const desiredMinFreighters =
            zone === 'US_COAST' ? 2 : zone === 'MID_ATLANTIC' ? 1 : 0;
        const maxZoneFreighters =
            zone === 'US_COAST' ? 4 : zone === 'MID_ATLANTIC' ? 2 : inLorientSafe ? 0 : 1;

        if (activeFreighters < maxZoneFreighters && maxZoneFreighters > 0) {
            this.freighterSpawnTimer -= dt;
            if (
                this.freighterSpawnTimer <= 0 &&
                (activeFreighters < desiredMinFreighters || activeFreighters === 0)
            ) {
                const spawned = this.spawnZoneFreighterGroup(zone, subTel.depthState);
                this.initialOpeningDone = true;
                this.freighterSpawnTimer = spawned
                    ? zone === 'US_COAST'
                        ? Phaser.Math.FloatBetween(11, 19)
                        : zone === 'MID_ATLANTIC'
                          ? Phaser.Math.FloatBetween(14, 24)
                          : Phaser.Math.FloatBetween(42, 75)
                    : BALANCE_CONFIG.encounters.routePendingRecheckSec;
            }
        }

        if (inLorientSafe) {
            return;
        }

        const tierCfg = BALANCE_CONFIG.encounters.escalation[this.escalationTier];
        const baseMaxZoneCorvettes =
            zone === 'BISCAY_CHANNEL'
                ? tierCfg.maxCorvettes
                : zone === 'US_COAST'
                  ? Math.max(1, tierCfg.maxCorvettes - 1)
                  : shipsSunk >= 1
                    ? Math.max(1, tierCfg.maxCorvettes - 2)
                    : 0;
        const maxZoneCorvettes = Math.min(tierCfg.maxCorvettes, baseMaxZoneCorvettes);

        if (this.convoysSpawnedCount >= 2 && activeCorvettes < maxZoneCorvettes) {
            this.corvetteSpawnTimer -= dt;
            if (this.corvetteSpawnTimer <= 0) {
                const spawned = this.spawnZoneCorvette(zone, subTel.depthState);
                this.corvetteSpawnTimer = spawned
                    ? zone === 'BISCAY_CHANNEL'
                        ? Phaser.Math.FloatBetween(16, 32)
                        : zone === 'US_COAST'
                          ? Phaser.Math.FloatBetween(48, 84)
                          : Phaser.Math.FloatBetween(115, 195)
                    : BALANCE_CONFIG.encounters.routePendingRecheckSec;
            }
        }

        let activeCatalinas = 0;
        for (let i = 0; i < this.catalinas.length; i++) {
            if (this.catalinas[i].isInScene) {
                activeCatalinas++;
            }
        }
        // Cada slot de Catalina fica vinculado à sua zona geográfica (máx. 1 por área)
        const zoneSlot = getCatalinaSlotForZone(zone);
        const freeCatalinaSlot =
            zoneSlot >= 0 &&
            zoneSlot < this.catalinas.length &&
            !this.catalinas[zoneSlot].isInScene &&
            this.catalinaSlotCooldownSec[zoneSlot] <= 0
                ? zoneSlot
                : -1;

        const allowCatalina =
            (shipsSunk >= BALANCE_CONFIG.encounters.catalinaUnlockMerchantsSunk ||
                this.convoysSunk >= 1) &&
            activeCatalinas < tierCfg.maxCatalinas &&
            freeCatalinaSlot >= 0 &&
            (zone === 'BISCAY_CHANNEL' ||
                zone === 'US_COAST' ||
                (zone === 'MID_ATLANTIC' &&
                    Math.abs(this.submarine.x) > NorthAtlanticMap3D.WORLD_WIDTH * 0.17));

        if (allowCatalina) {
            this.catalinaSpawnTimer -= dt;
            if (this.catalinaSpawnTimer <= 0) {
                if (subTel.depthState !== 'DEEP') {
                    this.spawnZoneCatalina(zone, freeCatalinaSlot, activeCatalinas);
                    this.catalinaSpawnTimer =
                        zone === 'BISCAY_CHANNEL'
                            ? Phaser.Math.FloatBetween(18, 36)
                            : zone === 'US_COAST'
                              ? Phaser.Math.FloatBetween(45, 80)
                              : Phaser.Math.FloatBetween(185, 270);
                } else {
                    this.catalinaSpawnTimer = 10;
                }
            }
        }
    }

    private getCameraForwardYawRad(): number {
        const dx = this.world3d.cameraTarget.x - this.world3d.cameraEye.x;
        const dz = this.world3d.cameraTarget.z - this.world3d.cameraEye.z;
        return dx * dx + dz * dz > 1e-4 ? Math.atan2(dx, -dz) : this.submarine.headingRad;
    }

    private isValidSurfaceSpawnPoint(
        x: number,
        z: number,
        minDistM: number,
        lorientMarginM = 0
    ): boolean {
        if (
            x < -NorthAtlanticMap3D.HALF_WIDTH + 150 ||
            x > NorthAtlanticMap3D.HALF_WIDTH - 150 ||
            Math.abs(z) > NorthAtlanticMap3D.PATROL_HALF_Z - 80
        ) {
            return false;
        }
        if (
            this.atlanticMap.isPointOnLand(x, z) ||
            this.atlanticMap.isInsideLorientSafeZone(x, z, lorientMarginM)
        ) {
            return false;
        }
        const dx = x - this.submarine.x;
        const dz = z - this.submarine.z;
        return dx * dx + dz * dz >= minDistM * minDistM;
    }

    private sampleBearingOutsideCameraCone(
        camForwardYawRad: number,
        attempt: number,
        rearOnlyAttempts: number
    ): number {
        if (attempt < rearOnlyAttempts) {
            const side = Math.random() < 0.5 ? -1 : 1;
            return Phaser.Math.Angle.Wrap(
                camForwardYawRad + side * Phaser.Math.FloatBetween(Math.PI * 0.55, Math.PI)
            );
        }
        return Phaser.Math.FloatBetween(-Math.PI, Math.PI);
    }

    private spawnZoneFreighterGroup(zone: AtlanticZoneId, depthState: DepthState): boolean {
        let freeCount = 0;
        for (let i = 0; i < this.freighters.length; i++) {
            if (!this.freighters[i].isActiveInScene) {
                this.freeFreighterSlots[freeCount++] = i;
            }
        }
        if (freeCount === 0) return false;

        if (!this.initialOpeningDone) {
            const count = Math.min(freeCount, Math.random() < 0.5 ? 1 : 2);
            const distM = BALANCE_CONFIG.encounters.initialEncounterDistM;
            const longSpacing =
                TargetShip3D.HALF_LENGTH * 2 * BALANCE_CONFIG.encounters.convoyLongitudinalSpacingMult;
            const courseHeading = Phaser.Math.Angle.Wrap(Math.PI + Phaser.Math.FloatBetween(-0.22, 0.22));
            const sinH = Math.sin(courseHeading);
            const cosH = Math.cos(courseHeading);

            let foundOpening = false;
            for (let attempt = 0; attempt < 16; attempt++) {
                const baseBrg = Phaser.Math.FloatBetween(Math.PI * 0.08, Math.PI * 0.38);
                const sx = this.submarine.x + Math.sin(baseBrg) * distM;
                const sz = this.submarine.z - Math.cos(baseBrg) * distM;

                let allValid = true;
                for (let i = 0; i < count; i++) {
                    const ox = sx - sinH * (i * longSpacing);
                    const oz = sz + cosH * (i * longSpacing);
                    this.candShipX[i] = ox;
                    this.candShipZ[i] = oz;
                    if (
                        ox > NorthAtlanticMap3D.HALF_WIDTH - 180 ||
                        Math.abs(oz) > NorthAtlanticMap3D.PATROL_HALF_Z - 80 ||
                        this.atlanticMap.isPointOnLand(ox, oz) ||
                        this.atlanticMap.isInsideLorientSafeZone(ox, oz)
                    ) {
                        allValid = false;
                        break;
                    }
                }
                if (allValid) {
                    foundOpening = true;
                    break;
                }
            }

            if (!foundOpening) return false;

            const openGroupId = this.nextConvoyGroupId++;
            for (let i = 0; i < count; i++) {
                const slot = this.freeFreighterSlots[i];
                const ship = this.freighters[slot];
                this.freighterGroupId[slot] = openGroupId;
                this.freighterSunkByPlayer[slot] = 0;
                ship.spawnOnCourse(this.candShipX[i], this.candShipZ[i], courseHeading, {
                    speedOverride: Phaser.Math.FloatBetween(6.8, 8.8)
                });
                this.callbacks.onResetFreighterSpot(slot);
            }
            this.convoysSpawnedCount++;
            return true;
        }

        const minSpawnDist = BALANCE_CONFIG.encounters.minSurfaceSpawnDistanceM;
        const maxSpawnDist = BALANCE_CONFIG.encounters.maxSurfaceSpawnDistanceM;
        const camForwardYaw = this.getCameraForwardYawRad();

        let spawnedCount = 0;
        let groupCourseRad = 0;
        let groupSpeed = 4.6;

        if (zone === 'US_COAST') {
            const convoySize = Math.min(freeCount, Phaser.Math.Between(2, 4));
            const headingSouth =
                this.submarine.z > NorthAtlanticMap3D.PATROL_HALF_Z * 0.45
                    ? true
                    : this.submarine.z < -NorthAtlanticMap3D.PATROL_HALF_Z * 0.45
                      ? false
                      : Math.random() < 0.5;
            groupCourseRad = headingSouth ? Math.PI : 0;
            groupSpeed = Phaser.Math.FloatBetween(4.35, 4.85);

            const sinH = Math.sin(groupCourseRad);
            const cosH = Math.cos(groupCourseRad);
            const rightX = cosH;
            const rightZ = sinH;

            let freeCvIdx = -1;
            if (convoySize >= 3 && Math.random() < 0.72) {
                for (let c = 0; c < this.corvettes.length; c++) {
                    if (!this.corvettes[c].isActive) {
                        freeCvIdx = c;
                        break;
                    }
                }
            }

            let foundFormation = false;
            for (let attempt = 0; attempt < 16; attempt++) {
                const brg = this.sampleBearingOutsideCameraCone(camForwardYaw, attempt, 12);
                const dist = Phaser.Math.FloatBetween(minSpawnDist, maxSpawnDist);
                let anchorX = this.submarine.x + Math.sin(brg) * dist;
                let anchorZ = this.submarine.z - Math.cos(brg) * dist;

                let minHullDistSq = Infinity;
                for (let k = 0; k < convoySize; k++) {
                    const col = k % 2 === 0 ? -1 : 1;
                    const row = Math.floor(k / 2);
                    const lateral = convoySize === 2 ? col * 42 : col * 46;
                    const behind = row * 105 + (col > 0 ? 22 : 0);
                    const sx = anchorX + rightX * lateral - sinH * behind;
                    const sz = anchorZ + rightZ * lateral + cosH * behind;
                    this.candShipX[k] = sx;
                    this.candShipZ[k] = sz;
                    const dSq =
                        (sx - this.submarine.x) * (sx - this.submarine.x) +
                        (sz - this.submarine.z) * (sz - this.submarine.z);
                    if (dSq < minHullDistSq) minHullDistSq = dSq;
                }

                if (freeCvIdx >= 0) {
                    const ex = anchorX + sinH * 95 + cosH * 90;
                    const ez = anchorZ - cosH * 95 + sinH * 90;
                    this.candEscortX[0] = ex;
                    this.candEscortZ[0] = ez;
                    const dSq =
                        (ex - this.submarine.x) * (ex - this.submarine.x) +
                        (ez - this.submarine.z) * (ez - this.submarine.z);
                    if (dSq < minHullDistSq) minHullDistSq = dSq;
                }

                if (minHullDistSq < minSpawnDist * minSpawnDist) {
                    const pushBack = minSpawnDist - Math.sqrt(minHullDistSq) + 40;
                    anchorX -= sinH * pushBack;
                    anchorZ += cosH * pushBack;
                    for (let k = 0; k < convoySize; k++) {
                        const col = k % 2 === 0 ? -1 : 1;
                        const row = Math.floor(k / 2);
                        const lateral = convoySize === 2 ? col * 42 : col * 46;
                        const behind = row * 105 + (col > 0 ? 22 : 0);
                        this.candShipX[k] = anchorX + rightX * lateral - sinH * behind;
                        this.candShipZ[k] = anchorZ + rightZ * lateral + cosH * behind;
                    }
                    if (freeCvIdx >= 0) {
                        this.candEscortX[0] = anchorX + sinH * 95 + cosH * 90;
                        this.candEscortZ[0] = anchorZ - cosH * 95 + sinH * 90;
                    }
                }

                let allValid = true;
                for (let k = 0; k < convoySize; k++) {
                    if (!this.isValidSurfaceSpawnPoint(this.candShipX[k], this.candShipZ[k], minSpawnDist)) {
                        allValid = false;
                        break;
                    }
                }
                if (
                    allValid &&
                    freeCvIdx >= 0 &&
                    !this.isValidSurfaceSpawnPoint(this.candEscortX[0], this.candEscortZ[0], minSpawnDist)
                ) {
                    allValid = false;
                }

                if (allValid) {
                    foundFormation = true;
                    break;
                }
            }

            if (!foundFormation) return false;

            const usGroupId = this.nextConvoyGroupId++;
            for (let k = 0; k < convoySize; k++) {
                const slotIdx = this.freeFreighterSlots[k];
                this.freighterGroupId[slotIdx] = usGroupId;
                this.freighterSunkByPlayer[slotIdx] = 0;
                this.freighters[slotIdx].spawnOnCourse(
                    this.candShipX[k],
                    this.candShipZ[k],
                    groupCourseRad,
                    {
                        highValue: true,
                        speedOverride: groupSpeed,
                        presetSeed: 3 + k
                    }
                );
                this.freighters[slotIdx].setHiddenInDeep(depthState === 'DEEP');
                this.callbacks.onResetFreighterSpot(slotIdx);
                spawnedCount++;
            }

            if (freeCvIdx >= 0) {
                const freeCv = this.corvettes[freeCvIdx];
                freeCv.activateEscort(
                    this.candEscortX[0],
                    this.candEscortZ[0],
                    groupCourseRad,
                    groupSpeed
                );
                freeCv.setHiddenInDeep(depthState === 'DEEP');
                this.callbacks.onResetCorvetteSpot(freeCvIdx);
            }
        } else if (zone === 'MID_ATLANTIC') {
            const count = Math.min(freeCount, Math.random() < 0.55 ? 1 : 2);
            const headingEast = Math.random() < 0.5;
            groupCourseRad = headingEast ? Math.PI * 0.5 : -Math.PI * 0.5;
            groupSpeed = Phaser.Math.FloatBetween(3.9, 4.45);
            const sinH = Math.sin(groupCourseRad);

            let foundFormation = false;
            for (let attempt = 0; attempt < 16; attempt++) {
                const spawnAng = this.sampleBearingOutsideCameraCone(camForwardYaw, attempt, 12);
                const spawnDist = Phaser.Math.FloatBetween(minSpawnDist, maxSpawnDist);
                const leaderX = this.submarine.x + Math.sin(spawnAng) * spawnDist;
                const leaderZ = this.submarine.z - Math.cos(spawnAng) * spawnDist;

                let allValid = true;
                for (let k = 0; k < count; k++) {
                    const sx = leaderX - sinH * (k * 105);
                    const sz = leaderZ + k * 58;
                    this.candShipX[k] = sx;
                    this.candShipZ[k] = sz;
                    if (!this.isValidSurfaceSpawnPoint(sx, sz, minSpawnDist)) {
                        allValid = false;
                        break;
                    }
                }
                if (allValid) {
                    foundFormation = true;
                    break;
                }
            }

            if (!foundFormation) return false;

            const midGroupId = this.nextConvoyGroupId++;
            for (let k = 0; k < count; k++) {
                const slotIdx = this.freeFreighterSlots[k];
                this.freighterGroupId[slotIdx] = midGroupId;
                this.freighterSunkByPlayer[slotIdx] = 0;
                this.freighters[slotIdx].spawnOnCourse(
                    this.candShipX[k],
                    this.candShipZ[k],
                    groupCourseRad,
                    {
                        highValue: false,
                        speedOverride: groupSpeed
                    }
                );
                this.freighters[slotIdx].setHiddenInDeep(depthState === 'DEEP');
                this.callbacks.onResetFreighterSpot(slotIdx);
                spawnedCount++;
            }
        } else if (zone === 'BISCAY_CHANNEL') {
            let foundSpot = false;
            let sx = 0;
            let sz = 0;
            for (let attempt = 0; attempt < 16; attempt++) {
                const brg = this.sampleBearingOutsideCameraCone(camForwardYaw, attempt, 12);
                const dist = Phaser.Math.FloatBetween(minSpawnDist, maxSpawnDist);
                const cx = this.submarine.x + Math.sin(brg) * dist;
                const cz = this.submarine.z - Math.cos(brg) * dist;
                if (this.isValidSurfaceSpawnPoint(cx, cz, minSpawnDist, 80)) {
                    sx = cx;
                    sz = cz;
                    foundSpot = true;
                    break;
                }
            }
            if (!foundSpot) return false;

            const slotIdx = this.freeFreighterSlots[0];
            this.freighterGroupId[slotIdx] = this.nextConvoyGroupId++;
            this.freighterSunkByPlayer[slotIdx] = 0;
            groupCourseRad =
                sx > NorthAtlanticMap3D.HALF_WIDTH - 420 ? -Math.PI * 0.55 : Math.PI * 0.45;
            this.freighters[slotIdx].spawnOnCourse(sx, sz, groupCourseRad, {
                highValue: false
            });
            this.freighters[slotIdx].setHiddenInDeep(depthState === 'DEEP');
            this.callbacks.onResetFreighterSpot(slotIdx);
            spawnedCount = 1;
        }

        if (spawnedCount > 0) {
            if (depthState === 'DEEP') {
                this.callbacks.onCombatMessage({
                    title: getCrewDialogue(
                        spawnedCount >= 2 ? 'hydrophoneConvoy' : 'hydrophoneMerchant'
                    ),
                    color: CREW_DIALOGUE_COLORS.acoustic
                });
            } else if (depthState === 'PERISCOPE') {
                this.callbacks.onCombatMessage({
                    title: getCrewDialogue(
                        spawnedCount >= 2 ? 'periscopeConvoy' : 'periscopeContact'
                    ),
                    color: CREW_DIALOGUE_COLORS.acoustic
                });
            }
            return true;
        }
        return false;
    }

    private spawnZoneCorvette(_zone: AtlanticZoneId, depthState: DepthState): boolean {
        let freeCvIdx = -1;
        for (let i = 0; i < this.corvettes.length; i++) {
            if (!this.corvettes[i].isActive) {
                freeCvIdx = i;
                break;
            }
        }
        if (freeCvIdx < 0) return false;

        const orbitR = 75;
        const minSpawnDist = BALANCE_CONFIG.encounters.minSurfaceSpawnDistanceM;
        const maxSpawnDist = BALANCE_CONFIG.encounters.maxSurfaceSpawnDistanceM;
        const camForwardYaw = this.getCameraForwardYawRad();

        let cx = 0;
        let cz = 0;
        let foundSpot = false;
        for (let attempt = 0; attempt < 16; attempt++) {
            const spawnBearing = this.sampleBearingOutsideCameraCone(camForwardYaw, attempt, 12);
            const spawnDistance = Phaser.Math.FloatBetween(
                minSpawnDist + orbitR,
                Math.max(minSpawnDist + orbitR + 20, maxSpawnDist - orbitR)
            );
            const candX = this.submarine.x + Math.sin(spawnBearing) * spawnDistance;
            const candZ = this.submarine.z - Math.cos(spawnBearing) * spawnDistance;
            if (this.isValidSurfaceSpawnPoint(candX, candZ, minSpawnDist + orbitR, orbitR + 40)) {
                cx = candX;
                cz = candZ;
                foundSpot = true;
                break;
            }
        }

        if (!foundSpot) return false;

        const freeCv = this.corvettes[freeCvIdx];
        freeCv.activate(cx, cz, orbitR);
        freeCv.setHiddenInDeep(depthState === 'DEEP');
        this.callbacks.onResetCorvetteSpot(freeCvIdx);
        return true;
    }

    private spawnZoneCatalina(
        zone: AtlanticZoneId,
        slotIndex: number,
        activeCountBeforeSpawn: number
    ): void {
        const cat = this.catalinas[slotIndex];
        cat.setReattackStaggerOffset(
            activeCountBeforeSpawn * BALANCE_CONFIG.encounters.catalinaStaggerSec
        );
        const angularOffset = activeCountBeforeSpawn * Phaser.Math.DegToRad(95);
        if (zone === 'US_COAST') {
            const westBearing = Phaser.Math.Angle.Wrap(
                -Math.PI * 0.5 + Phaser.Math.FloatBetween(-0.52, 0.52) + angularOffset
            );
            cat.spawnFromDirection(this.submarine.x, this.submarine.z, westBearing);
        } else if (zone === 'BISCAY_CHANNEL') {
            const ukAirbaseX = NorthAtlanticMap3D.HALF_WIDTH - 40;
            const ukAirbaseZ = -340;
            const brgToUk = Math.atan2(
                ukAirbaseX - this.submarine.x,
                -(ukAirbaseZ - this.submarine.z)
            );
            const jittered = Phaser.Math.Angle.Wrap(
                brgToUk + Phaser.Math.FloatBetween(-0.38, 0.38) + angularOffset
            );
            cat.spawnFromDirection(this.submarine.x, this.submarine.z, jittered);
        } else {
            cat.forceSpawn(
                this.submarine.x,
                this.submarine.z,
                Phaser.Math.Angle.Wrap(this.submarine.headingRad + angularOffset)
            );
        }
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

    private updateFixedRoutes(dt: number): void {
        for (let r = 0; r < this.fixedRoutes.length; r++) {
            const route = this.fixedRoutes[r];
            if (!route.active) {
                route.cooldownSec -= dt;
                if (route.cooldownSec <= 0) {
                    this.spawnFixedRouteConvoy(route);
                }
                continue;
            }

            let anyAliveBeforeEnd = false;
            const fwdX = Math.sin(route.headingRad);
            const fwdZ = -Math.cos(route.headingRad);
            for (let i = 0; i < route.shipCount; i++) {
                const idx = route.shipIndices[i];
                if (idx < 0 || idx >= this.freighters.length) continue;
                const ship = this.freighters[idx];
                if (!ship.isActiveInScene || !ship.isAlive) continue;
                const toEnd = (route.endX - ship.x) * fwdX + (route.endZ - ship.z) * fwdZ;
                if (toEnd > 0) {
                    anyAliveBeforeEnd = true;
                } else {
                    this.freighterGroupId[idx] = 0;
                    this.freighterSunkByPlayer[idx] = 0;
                    ship.deactivate();
                }
            }

            if (!anyAliveBeforeEnd) {
                route.active = false;
                route.cooldownSec = BALANCE_CONFIG.encounters.routeRespawnCooldownSec;
                for (let i = 0; i < 4; i++) {
                    route.shipIndices[i] = -1;
                }
                route.shipCount = 0;
            }
        }
    }

    private tryPlaceFixedRouteConvoy(
        route: FixedRouteSlot,
        startX: number,
        startZ: number,
        endX: number,
        endZ: number,
        desiredCount: number,
        desiredEscorts: number,
        minDistM: number
    ): boolean {
        let freeFreighterCount = 0;
        for (let f = 0; f < this.freighters.length && freeFreighterCount < desiredCount; f++) {
            if (!this.freighters[f].isActiveInScene) {
                this.freeFreighterSlots[freeFreighterCount++] = f;
            }
        }
        if (freeFreighterCount === 0) return false;

        const count = freeFreighterCount;
        const headingRad = Math.atan2(endX - startX, -(endZ - startZ));
        const sinH = Math.sin(headingRad);
        const cosH = Math.cos(headingRad);
        const longSpacing =
            TargetShip3D.HALF_LENGTH * 2 * BALANCE_CONFIG.encounters.convoyLongitudinalSpacingMult;
        const latSpacing =
            TargetShip3D.COLLISION_RADIUS * 0.65 * BALANCE_CONFIG.encounters.convoyLateralSpacingMult;

        let sx = startX;
        let sz = startZ;
        let minHullDistSq = Infinity;

        for (let i = 0; i < count; i++) {
            const col = count >= 3 ? i % 2 : 0;
            const row = count >= 3 ? Math.floor(i / 2) : i;
            const latOffset = count >= 3 ? (col === 0 ? -latSpacing * 0.5 : latSpacing * 0.5) : 0;
            const px = sx - sinH * (row * longSpacing) + cosH * latOffset;
            const pz = sz + cosH * (row * longSpacing) + sinH * latOffset;
            this.candShipX[i] = px;
            this.candShipZ[i] = pz;
            const dSq =
                (px - this.submarine.x) * (px - this.submarine.x) +
                (pz - this.submarine.z) * (pz - this.submarine.z);
            if (dSq < minHullDistSq) minHullDistSq = dSq;
        }

        let escortCount = 0;
        for (let c = 0; c < this.corvettes.length && escortCount < desiredEscorts; c++) {
            if (!this.corvettes[c].isAlive && !this.corvettes[c].isActive) {
                const side = escortCount === 0 ? -1 : 1;
                const exPos = sx + sinH * 90 + cosH * (side * 115);
                const ezPos = sz - cosH * 90 + sinH * (side * 115);
                this.candEscortX[escortCount] = exPos;
                this.candEscortZ[escortCount] = ezPos;
                const dSq =
                    (exPos - this.submarine.x) * (exPos - this.submarine.x) +
                    (ezPos - this.submarine.z) * (ezPos - this.submarine.z);
                if (dSq < minHullDistSq) minHullDistSq = dSq;
                escortCount++;
            }
        }

        if (minHullDistSq < minDistM * minDistM) {
            const pushBack = minDistM - Math.sqrt(minHullDistSq) + 40;
            sx -= sinH * pushBack;
            sz += cosH * pushBack;
            for (let i = 0; i < count; i++) {
                const col = count >= 3 ? i % 2 : 0;
                const row = count >= 3 ? Math.floor(i / 2) : i;
                const latOffset = count >= 3 ? (col === 0 ? -latSpacing * 0.5 : latSpacing * 0.5) : 0;
                this.candShipX[i] = sx - sinH * (row * longSpacing) + cosH * latOffset;
                this.candShipZ[i] = sz + cosH * (row * longSpacing) + sinH * latOffset;
            }
            for (let e = 0; e < escortCount; e++) {
                const side = e === 0 ? -1 : 1;
                this.candEscortX[e] = sx + sinH * 90 + cosH * (side * 115);
                this.candEscortZ[e] = sz - cosH * 90 + sinH * (side * 115);
            }
        }

        for (let i = 0; i < count; i++) {
            if (!this.isValidSurfaceSpawnPoint(this.candShipX[i], this.candShipZ[i], minDistM)) {
                return false;
            }
        }
        for (let e = 0; e < escortCount; e++) {
            if (!this.isValidSurfaceSpawnPoint(this.candEscortX[e], this.candEscortZ[e], minDistM)) {
                return false;
            }
        }

        route.lastStartX = sx;
        route.lastStartZ = sz;
        route.lastEndX = endX;
        route.lastEndZ = endZ;
        route.endX = endX;
        route.endZ = endZ;
        route.headingRad = Math.atan2(endX - sx, -(endZ - sz));

        const fixedGroupId = this.nextConvoyGroupId++;
        for (let i = 0; i < count; i++) {
            const fIdx = this.freeFreighterSlots[i];
            this.freighterGroupId[fIdx] = fixedGroupId;
            this.freighterSunkByPlayer[fIdx] = 0;
            this.freighters[fIdx].spawnOnCourse(
                this.candShipX[i],
                this.candShipZ[i],
                route.headingRad,
                { speedOverride: Phaser.Math.FloatBetween(5.2, 7.6) }
            );
            this.callbacks.onResetFreighterSpot(fIdx);
            route.shipIndices[i] = fIdx;
        }
        route.shipCount = count;
        route.active = true;
        this.convoysSpawnedCount++;

        let ePlaced = 0;
        for (let c = 0; c < this.corvettes.length && ePlaced < escortCount; c++) {
            const cv = this.corvettes[c];
            if (!cv.isAlive && !cv.isActive) {
                cv.activateEscort(
                    this.candEscortX[ePlaced],
                    this.candEscortZ[ePlaced],
                    route.headingRad,
                    6.2
                );
                this.callbacks.onResetCorvetteSpot(c);
                ePlaced++;
            }
        }

        return true;
    }

    private spawnFixedRouteConvoy(route: FixedRouteSlot): void {
        const minSubDist = BALANCE_CONFIG.encounters.minSurfaceSpawnDistanceM;
        const tierCfg = BALANCE_CONFIG.encounters.escalation[this.escalationTier];
        const desiredCount = Phaser.Math.Between(1, 4);
        const desiredEscorts = Phaser.Math.Between(
            tierCfg.minConvoyEscorts,
            tierCfg.maxConvoyEscorts
        );

        if (
            this.tryPlaceFixedRouteConvoy(
                route,
                route.lastStartX,
                route.lastStartZ,
                route.lastEndX,
                route.lastEndZ,
                desiredCount,
                desiredEscorts,
                minSubDist
            )
        ) {
            return;
        }

        if (
            this.tryPlaceFixedRouteConvoy(
                route,
                route.lastEndX,
                route.lastEndZ,
                route.lastStartX,
                route.lastStartZ,
                desiredCount,
                desiredEscorts,
                minSubDist
            )
        ) {
            return;
        }

        route.active = false;
        route.cooldownSec = BALANCE_CONFIG.encounters.routePendingRecheckSec;
    }
}
