import Phaser from 'phaser';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { Effects3D } from '../engine3d/Effects3D';
import {
    buildBox,
    buildCylinderY,
    buildEllipticalHullZ,
    buildSectorFanXZ
} from '../engine3d/Geometry3D';
import { ENTITY_SCALE_CONFIG } from '../config/entityScaleConfig';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import {
    CATALINA_BOMB_GRAVITY,
    CATALINA_BOMB_INHERIT_SPEED_MULT,
    CATALINA_BOMB_INIT_VY,
    CATALINA_LOOKOUT_ALERT_M,
    CATALINA_PERISCOPE_ALERT_M
} from '../net/sharedConstants';
import { angleWrap, clamp, linear, shortestAngleBetween } from '../core/MathUtil';
import type { CatalinaAlertStatus, DepthState, FlakHitResult } from '../GameTypes';

const rnd = Phaser.Math.FloatBetween;

interface PooledTracer {
    node: Node3D;
    active: boolean;
    visualOnly?: boolean;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    age: number;
    maxLife: number;
}

interface PooledAerialBomb {
    node: Node3D;
    active: boolean;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    visualOnly?: boolean;
}

function segmentIntersectsAabb(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    halfX: number,
    halfY: number,
    halfZ: number,
    centerY: number
): number {
    let tMin = 0;
    let tMax = 1;
    let start = x0;
    let delta = x1 - x0;
    let min = -halfX;
    let max = halfX;
    if (Math.abs(delta) < 1e-6) {
        if (start < min || start > max) return -1;
    } else {
        let t1 = (min - start) / delta;
        let t2 = (max - start) / delta;
        if (t1 > t2) {
            const swap = t1;
            t1 = t2;
            t2 = swap;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) return -1;
    }

    start = y0 - centerY;
    delta = y1 - y0;
    min = -halfY;
    max = halfY;
    if (Math.abs(delta) < 1e-6) {
        if (start < min || start > max) return -1;
    } else {
        let t1 = (min - start) / delta;
        let t2 = (max - start) / delta;
        if (t1 > t2) {
            const swap = t1;
            t1 = t2;
            t2 = swap;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) return -1;
    }

    start = z0;
    delta = z1 - z0;
    min = -halfZ;
    max = halfZ;
    if (Math.abs(delta) < 1e-6) {
        return start >= min && start <= max ? tMin : -1;
    }
    let t1 = (min - start) / delta;
    let t2 = (max - start) / delta;
    if (t1 > t2) {
        const swap = t1;
        t1 = t2;
        t2 = swap;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    return tMin <= tMax ? tMin : -1;
}

export interface CatalinaSubmarineContext {
    x: number;
    y: number;
    z: number;
    headingRad: number;
    depthM: number;
    depthState: DepthState;
    periscopeWakeVis: boolean;
    periscopeExtension: number;
    /** Multiplicador do raio de alerta dos vigias na superfície (1.0 = 2 vigias, 0.5 = 1, 0 = nenhum) */
    lookoutRangeMult: number;
    /** Quantidade de tripulantes ainda expostos fora da escotilha */
    exposedCrewCount: number;
}

/**
 * Evento Aéreo PBY Catalina ("ALARM!"):
 * - Instanciado longe no horizonte (950m–1120m) para entrada gradual sem pop-in no céu.
 * - Dispara o alerta antecipado na bússola/HUD assim que cruza o raio de detecção dos vigias.
 * - Entre 320m e 70m (com U-Boot na superfície 0m), executa rajadas de metralhadora (traçantes + splashes)
 *   capazes de ferir mortalmente tripulantes expostos no convés/torre.
 * - Entre 70m e 0m, solta 2 a 4 bombas/cargas aéreas low-poly sob as asas com gravidade e inércia frontal.
 */
export class Catalina3D {
    private static readonly BASE_MODEL_SCALE = 0.54;
    public static readonly MODEL_SCALE = ENTITY_SCALE_CONFIG.catalina.x;
    private static readonly SCALE_X = ENTITY_SCALE_CONFIG.catalina.x;
    private static readonly SCALE_Y = ENTITY_SCALE_CONFIG.catalina.y;
    private static readonly SCALE_Z = ENTITY_SCALE_CONFIG.catalina.z;
    private static readonly ALTITUDE_Y = 33.6;
    private static readonly ATTACK_ALTITUDE_Y = 24.6;
    private static readonly CRUISE_SPEED = 41.5;

    /** Distância de spawn no horizonte para entrada suave sem pop-in */
    private static readonly SPAWN_DIST_MIN_M = 2150;
    private static readonly SPAWN_DIST_MAX_M = 2400;
    /** Raio base de detecção do Catalina por dois vigias na ponte. */
    private static readonly BASE_LOOKOUT_ALERT_M = CATALINA_LOOKOUT_ALERT_M;
    private static readonly PERISCOPE_ALERT_M = CATALINA_PERISCOPE_ALERT_M;

    private static readonly STRAFE_START_DIST_M = BALANCE_CONFIG.encounters.catalina.strafeStartDistM;
    private static readonly STRAFE_END_DIST_M = BALANCE_CONFIG.encounters.catalina.strafeEndDistM;
    private static readonly BOMB_DROP_START_DIST_M = BALANCE_CONFIG.encounters.catalina.bombOverflightRangeM;
    private static readonly TRACER_POOL_SIZE = 18;
    private static readonly BOMB_POOL_SIZE = 4;

    public x = 0;
    public y = Catalina3D.ALTITUDE_Y;
    public z = 0;
    public headingRad = 0;

    private readonly world: ArcadeWorld3D;
    private readonly fx: Effects3D;

    private readonly planeRoot: Node3D;
    private readonly bankNode: Node3D;
    private leftProp!: Node3D;
    private rightProp!: Node3D;
    private replicaHasTarget = false;
    private replicaTargetX = 0;
    private replicaTargetY = 28;
    private replicaTargetZ = 0;
    private replicaTargetHeadingRad = 0;
    private replicaVx = 0;
    private replicaVz = 0;
    private replicaSinceSnapSec = 0;
    private noseMuzzleFlash!: Node3D;

    private readonly surfaceShadowGroup: Node3D;
    private readonly searchConeMesh: Node3D;
    private readonly searchRingMesh: Node3D;
    private readonly shadowSilhouetteMesh: Node3D;

    private readonly tracers: PooledTracer[] = [];
    private readonly bombs: PooledAerialBomb[] = [];

    private phase: CatalinaAlertStatus['phase'] = 'inactive';
    /** Só aparece depois do afundamento do 2º cargueiro (liberado pela cena) */
    private enabled = false;
    private spawnCooldown = 0;
    private spawnDistanceM = 1040;
    private alarmTriggered = false;
    public isSuppressed = false;
    private evadeTargetHeadingRad = 0;
    private evadeTurnSign = 1;
    private hasEvadeTarget = false;
    private reengageTurnSign: -1 | 1 = 1;
    private attackRunFlakHits = 0;
    private totalFlakHits = 0;
    private reactionTotalSec = 12.0;
    private reactionRemainingSec = 0;
    private phaseTimer = 0;
    private crashSmokeTimer = 0;
    private crashFireTimer = 0;
    private damageSmokeTimer = 0;
    private damageSparkTimer = 0;
    private damageSmokeSide = -1;
    private damageSpeedMult = 1.0;
    private crashTurnDirection = 1;
    private crashSpeed = 0;
    private crashVy = 0;
    private crashPitchRad = 0;
    private crashPropSpeed = 38;
    private readonly crashSmokePosition = { x: 0, y: 0, z: 0 };
    private readonly damageSmokePosition = { x: 0, y: 0, z: 0 };
    private readonly crashSmokeSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: -1.2,
        vy: 1.8,
        vz: -1.2,
        gravity: 0.3,
        life: 0.8,
        s0: 0.55,
        s1: 2.2,
        a0: 0.78,
        color: 0x171b1e
    };
    private readonly impactFireSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 1.8,
        vz: 0,
        gravity: 0.8,
        life: 0.22,
        s0: 0.46,
        s1: 0.06,
        a0: 1,
        color: 0xffc64a,
        colorEnd: 0x7d2918
    };
    private readonly impactDebrisSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 1.4,
        vz: 0,
        gravity: 8,
        drag: 1.1,
        life: 0.28,
        s0: 0.12,
        s1: 0.025,
        a0: 1,
        color: 0xffd166
    };
    private readonly damageSmokeSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: -0.65,
        vy: 1.3,
        vz: 0.45,
        gravity: 0.12,
        drag: 0.2,
        life: 2.15,
        s0: 0.48,
        s1: 1.6,
        a0: 0.56,
        color: 0xb9c0c2,
        colorEnd: 0x686f72
    };
    private readonly criticalSmokeSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: -0.85,
        vy: 1.75,
        vz: 0.6,
        gravity: 0.08,
        drag: 0.12,
        life: 2.8,
        s0: 0.72,
        s1: 2.5,
        a0: 0.8,
        color: 0x383c3e,
        colorEnd: 0x111416
    };
    private readonly damageSparkSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 2.2,
        vz: 0,
        gravity: 5.5,
        drag: 0.5,
        life: 0.24,
        s0: 0.2,
        s1: 0.025,
        a0: 0.95,
        color: 0xffa638
    };
    private readonly crashFireSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 1.4,
        vz: 0,
        gravity: 0.4,
        life: 0.3,
        s0: 0.72,
        s1: 0.08,
        a0: 0.92,
        color: 0xff782e,
        colorEnd: 0x6d1914
    };
    private readonly statusBuffer: CatalinaAlertStatus = {
        active: false,
        inScene: false,
        phase: 'inactive',
        suppressed: false,
        reactionRemainingSec: 0,
        reactionTotalSec: 12,
        bearingDeg: 0,
        distanceM: 9999
    };

    // Estado da rajada de metralhadora (320m -> 70m)
    private strafeBurstTimer = 0;
    private strafeShotsLeftInBurst = 0;
    private muzzleFlashTimer = 0;
    private crewCasualtyCooldown = 0;

    // Estado do lançamento sequencial de 2 a 4 bombas (70m -> 0m)
    private committedToAttack = false;
    private bombsToDropCount = 0;
    private bombsDroppedCount = 0;
    private bombRippleTimer = 0;

    private circleCenterX = 0;
    private circleCenterZ = 0;
    private planeScaleFactor = 1;
    private hiddenByDeepFog = false;

    public onAlarmTriggered?: (distanceM: number, lookoutRangeMult: number) => void;
    public onAttackStarted?: () => void;
    public onStrafeBurst?: (wx: number, wz: number) => void;
    public onStrafeFired?: (
        x: number,
        y: number,
        z: number,
        yawRad: number,
        pitchRad: number
    ) => void;
    public onStrafeImpact?: (wx: number, wz: number) => void;
    public onStrafeCrewHit?: (wx: number, wz: number) => boolean;
    public onBombDetonated?: (wx: number, wz: number) => void;
    public onBombReleased?: (
        x: number,
        y: number,
        z: number,
        headingRad: number,
        inheritSpeed: number
    ) => void;
    public onEvaded?: () => void;
    public onSuppressed?: () => void;
    public onShotDown?: (wx: number, wz: number) => void;

    constructor(world: ArcadeWorld3D, fx: Effects3D) {
        this.world = world;
        this.fx = fx;

        this.registerGeometries();

        this.planeRoot = world.addContainer(0, Catalina3D.ALTITUDE_Y, 0);
        this.planeRoot.setScale(
            Catalina3D.SCALE_X,
            Catalina3D.SCALE_Y,
            Catalina3D.SCALE_Z
        );
        this.planeRoot.maxDrawDist = 1750;
        this.planeRoot.cullRadius = Math.ceil(
            18 *
                (Math.max(Catalina3D.SCALE_X, Catalina3D.SCALE_Y, Catalina3D.SCALE_Z) /
                Catalina3D.BASE_MODEL_SCALE)
        );
        this.bankNode = new Node3D(null);
        this.planeRoot.add(this.bankNode);
        this.assembleCatalina();
        this.planeRoot.visible = false;

        // Sombra + cone de busca projetados na superfície do oceano (desativados a longa distância)
        this.surfaceShadowGroup = world.addContainer(0, 0.2, 0);
        this.surfaceShadowGroup.cullRadius = 115;
        this.surfaceShadowGroup.maxDrawDist = 680;
        this.shadowSilhouetteMesh = new Node3D('cat-shadow-disc', 0x050d14);
        this.shadowSilhouetteMesh.unlit = true;
        this.shadowSilhouetteMesh.alpha = 0.36;
        this.shadowSilhouetteMesh.maxDrawDist = 520;

        this.searchConeMesh = new Node3D('cat-search-cone', 0xff3b30).setPosition(0, 0.04, 0);
        this.searchConeMesh.unlit = true;
        this.searchConeMesh.doubleSided = true;
        this.searchConeMesh.alpha = 0.11;

        this.searchRingMesh = new Node3D('cat-search-ring', 0xff5a45).setPosition(0, 0.06, -68);
        this.searchRingMesh.unlit = true;
        this.searchRingMesh.alpha = 0.16;

        this.surfaceShadowGroup.add([
            this.shadowSilhouetteMesh,
            this.searchConeMesh,
            this.searchRingMesh
        ]);
        this.surfaceShadowGroup.visible = false;

        // Pool fixo de traçantes de metralhadora (zero alocação em tempo de execução)
        for (let i = 0; i < Catalina3D.TRACER_POOL_SIZE; i++) {
            const color = i % 2 === 0 ? 0xffe26a : 0xff8d2e;
            const node = world.addMesh('cat-tracer', color);
            node.unlit = true;
            node.visible = false;
            node.cullRadius = 4;
            node.maxDrawDist = 650;
            this.tracers.push({
                node,
                active: false,
                x: 0,
                y: 0,
                z: 0,
                vx: 0,
                vy: 0,
                vz: 0,
                age: 0,
                maxLife: 1.5
            });
        }

        // Pool fixo de 4 bombas/cargas aéreas low-poly sob as asas
        for (let i = 0; i < Catalina3D.BOMB_POOL_SIZE; i++) {
            const root = world.addContainer(0, -100, 0);
            root.cullRadius = 3;
            root.maxDrawDist = 680;
            const body = new Node3D('cat-bomb-body', 0x222930).setRotation(Math.PI * 0.5, 0, 0);
            const band = new Node3D('cat-box', 0xc9a24b).setPosition(0, 0, -0.32).setScale(0.52, 0.52, 0.12);
            const finH = new Node3D('cat-box', 0x191f24).setPosition(0, 0, 0.68).setScale(0.76, 0.08, 0.36);
            const finV = new Node3D('cat-box', 0x191f24).setPosition(0, 0, 0.68).setScale(0.08, 0.76, 0.36);
            root.add([body, band, finH, finV]);
            root.setScale(0.62);
            root.visible = false;
            this.bombs.push({
                node: root,
                active: false,
                x: 0,
                y: 0,
                z: 0,
                vx: 0,
                vy: 0,
                vz: 0
            });
        }
    }

    public triggerReplicaCrash(): void {
        if (this.phase === 'inactive' || this.phase === 'crashing') return;
        const repSpd = Math.hypot(this.replicaVx, this.replicaVz);
        this.crashSpeed =
            repSpd > 10
                ? clamp(repSpd, 24, Catalina3D.CRUISE_SPEED * 1.1)
                : Catalina3D.CRUISE_SPEED * 0.9;
        this.crashVy = -1.2;
        this.crashPitchRad = this.bankNode.rotationX;
        this.crashPropSpeed = 38;
        this.crashTurnDirection =
            this.bankNode.rotationZ !== 0
                ? this.bankNode.rotationZ > 0
                    ? -1
                    : 1
                : Math.sin(this.headingRad) >= 0
                  ? 1
                  : -1;
        this.phase = 'crashing';
        this.phaseTimer = 0;
        this.crashSmokeTimer = 0;
        this.crashFireTimer = 0;
        this.alarmTriggered = false;
        this.replicaVx = 0;
        this.replicaVz = 0;
        if (!this.hiddenByDeepFog) {
            this.emitCrashStartBurst();
        }
    }

    public applyReplicaState(
        active: boolean,
        x: number,
        y: number,
        z: number,
        headingRad: number
    ): void {
        if (this.phase === 'crashing') return;
        if (!active) {
            this.phase = 'inactive';
            this.alarmTriggered = false;
            this.replicaHasTarget = false;
            this.replicaVx = 0;
            this.replicaVz = 0;
            this.planeRoot.visible = false;
            this.surfaceShadowGroup.visible = false;
            return;
        }
        const jumpDist = Math.hypot(x - this.x, z - this.z);
        const shouldSnap =
            this.phase === 'inactive' ||
            !this.replicaHasTarget ||
            jumpDist > 120;
        if (shouldSnap) {
            this.phase = 'approaching';
            this.bankNode.rotationX = 0;
            this.bankNode.rotationZ = 0;
            this.planeRoot.rotationZ = 0;
            this.x = x;
            this.y = y;
            this.z = z;
            this.headingRad = headingRad;
            this.replicaVx = 0;
            this.replicaVz = 0;
            this.planeRoot.setPosition(x, y, z);
            this.planeRoot.rotationY = -headingRad;
        } else {
            const dtSnap = clamp(this.replicaSinceSnapSec, 0.08, 0.6);
            this.replicaVx = (x - this.replicaTargetX) / dtSnap;
            this.replicaVz = (z - this.replicaTargetZ) / dtSnap;
        }
        this.replicaTargetX = x;
        this.replicaTargetY = y;
        this.replicaTargetZ = z;
        this.replicaTargetHeadingRad = headingRad;
        this.replicaSinceSnapSec = 0;
        this.replicaHasTarget = true;
        const wasAlarmed = this.alarmTriggered;
        const distToCamTarget = Math.hypot(
            x - this.world.cameraTarget.x,
            z - this.world.cameraTarget.z
        );
        if (this.hiddenByDeepFog || distToCamTarget > Catalina3D.BASE_LOOKOUT_ALERT_M + 100) {
            this.alarmTriggered = false;
        } else if (distToCamTarget <= Catalina3D.BASE_LOOKOUT_ALERT_M) {
            this.alarmTriggered = true;
            if (!wasAlarmed) {
                this.reactionTotalSec = Math.max(3.0, distToCamTarget / Catalina3D.CRUISE_SPEED);
                this.reactionRemainingSec = this.reactionTotalSec;
                this.onAlarmTriggered?.(distToCamTarget, 1);
            }
        }
        this.planeRoot.visible = !this.hiddenByDeepFog;
    }

    public setHiddenInDeep(hidden: boolean): void {
        this.hiddenByDeepFog = hidden;
        const active = this.phase !== 'inactive';
        this.planeRoot.visible = active && !hidden;
        if (hidden) {
            this.surfaceShadowGroup.visible = false;
        }
        for (let i = 0; i < this.tracers.length; i++) {
            if (this.tracers[i].active) {
                this.tracers[i].node.visible = !hidden;
            }
        }
        for (let i = 0; i < this.bombs.length; i++) {
            if (this.bombs[i].active) {
                this.bombs[i].node.visible = !hidden;
            }
        }
    }

    /** Libera o spawner: a cada 10–180 s (aleatório), um Catalina por vez. */
    public enableSpawning(): void {
        if (this.enabled) {
            return;
        }
        this.enabled = true;
        this.spawnCooldown = rnd(10, 180);
    }

    public get isSpawningEnabled(): boolean {
        return this.enabled;
    }

    /** Verdadeiro enquanto a aeronave está presente na cena (aproximando, atacando, circulando ou partindo). */
    public get isInScene(): boolean {
        return this.phase !== 'inactive';
    }

    public get isCrashing(): boolean {
        return this.phase === 'crashing';
    }

    public get isAlerted(): boolean {
        return this.phase !== 'inactive' && this.alarmTriggered;
    }

    /** Permite disparo imediato opcional (ex: tecla P de teste). */
    public setReattackStaggerOffset(_offsetSec: number): void {}

    public forceSpawn(subX: number, subZ: number, subHeadingRad: number): void {
        if (this.phase !== 'inactive') {
            return;
        }
        this.startApproach(subX, subZ, subHeadingRad);
    }

    /** Inicia patrulha aérea partindo de uma direção/costa específica (ex.: Costa Oeste EUA ou Sul da Grã-Bretanha). */
    public spawnFromDirection(
        subX: number,
        subZ: number,
        bearingFromSubRad: number,
        distOverrideM?: number
    ): boolean {
        if (this.phase !== 'inactive') {
            return false;
        }
        this.startApproachFromBearing(subX, subZ, bearingFromSubRad, distOverrideM);
        return true;
    }

    /** Interrompe imediatamente a perseguição (ex.: U-Boot entrou na Zona Segura de Lorient). */
    public abortPursuit(repelFromX?: number, repelFromZ?: number): void {
        if (
            this.phase === 'inactive' ||
            this.phase === 'departing' ||
            this.phase === 'crashing'
        ) {
            return;
        }
        this.phase = 'departing';
        this.damageSmokeTimer = 0;
        this.damageSparkTimer = 0;
        this.damageSpeedMult = 1.0;
        this.phaseTimer = 0;
        this.committedToAttack = false;
        this.bombsToDropCount = 0;
        this.strafeShotsLeftInBurst = 0;
        if (repelFromX !== undefined && repelFromZ !== undefined) {
            this.headingRad = Math.atan2(this.x - repelFromX, -(this.z - repelFromZ));
        } else {
            this.headingRad = Phaser.Math.Angle.Wrap(this.headingRad + Math.PI * 0.85);
        }
    }

    public getStatus(subX: number, subZ: number): CatalinaAlertStatus {
        const out = this.statusBuffer;
        const inScene = this.phase !== 'inactive';
        const dx = this.x - subX;
        const dz = this.z - subZ;
        const dist = inScene ? Math.hypot(dx, dz) : 9999;
        out.active =
            inScene &&
            this.alarmTriggered &&
            dist <= Catalina3D.BASE_LOOKOUT_ALERT_M + 50;
        out.inScene = inScene;
        out.phase = out.active ? this.phase : 'inactive';
        out.suppressed = this.isSuppressed;
        out.reactionRemainingSec = out.active ? Math.max(0, this.reactionRemainingSec) : 0;
        out.reactionTotalSec = this.reactionTotalSec;
        if (out.active) {
            out.distanceM = dist;
            out.bearingDeg = Phaser.Math.Wrap(
                Phaser.Math.RadToDeg(Math.atan2(dx, -dz)),
                0,
                360
            );
        } else {
            out.bearingDeg = 0;
            out.distanceM = dist;
        }
        return out;
    }

    public applyNetFlakHit(wx: number, wz: number): FlakHitResult | null {
        if (this.phase === 'inactive' || this.phase === 'crashing') return null;
        if (!this.hiddenByDeepFog) {
            this.impactFireSpawn.x = wx;
            this.impactFireSpawn.y = this.y;
            this.impactFireSpawn.z = wz;
            this.impactDebrisSpawn.x = wx;
            this.impactDebrisSpawn.y = this.y;
            this.impactDebrisSpawn.z = wz;
            this.impactDebrisSpawn.vx = 0;
            this.impactDebrisSpawn.vy = 1.4;
            this.impactDebrisSpawn.vz = 0;
            this.fx.spawn('fire', this.impactFireSpawn);
            this.fx.spawn('debris', this.impactDebrisSpawn);
        }
        this.totalFlakHits++;
        this.attackRunFlakHits++;
        if (this.totalFlakHits >= BALANCE_CONFIG.submarine.flak20.hitsToShootDown) {
            this.beginFlakCrash();
            return 'shotDown';
        }
        if (this.attackRunFlakHits >= BALANCE_CONFIG.submarine.flak20.hitsToSuppress) {
            this.suppressAttackRun();
            return 'suppressed';
        }
        return 'hit';
    }

    public testFlakSegmentHit(
        x0: number,
        y0: number,
        z0: number,
        x1: number,
        y1: number,
        z1: number,
        projectileRadius: number,
        subX: number,
        subZ: number,
        impactPosition: { x: number; y: number; z: number },
        dryRun = false
    ): FlakHitResult | null {
        if (this.phase === 'inactive' || this.phase === 'crashing') return null;

        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const dx0 = x0 - this.x;
        const dz0 = z0 - this.z;
        const dx1 = x1 - this.x;
        const dz1 = z1 - this.z;
        const localX0 = cosH * dx0 + sinH * dz0;
        const localZ0 = -sinH * dx0 + cosH * dz0;
        const localX1 = cosH * dx1 + sinH * dz1;
        const localZ1 = -sinH * dx1 + cosH * dz1;
        const scaleX = Catalina3D.SCALE_X * this.planeScaleFactor;
        const scaleY = Catalina3D.SCALE_Y * this.planeScaleFactor;
        const scaleZ = Catalina3D.SCALE_Z * this.planeScaleFactor;

        const distToSub = Math.hypot(this.x - subX, this.z - subZ);
        const longRangeAssist = Phaser.Math.Clamp((distToSub - 300) * 0.0055, 0, 5.5);
        const effectiveRadius = projectileRadius + longRangeAssist;

        const fuselageT = segmentIntersectsAabb(
            localX0,
            y0 - this.y,
            localZ0,
            localX1,
            y1 - this.y,
            localZ1,
            3.2 * scaleX + effectiveRadius,
            2.6 * scaleY + effectiveRadius,
            12.2 * scaleZ + effectiveRadius,
            1.35 * scaleY
        );
        const wingT =
            fuselageT < 0
                ? segmentIntersectsAabb(
                        localX0,
                        y0 - this.y,
                        localZ0,
                        localX1,
                        y1 - this.y,
                        localZ1,
                        18.5 * scaleX + effectiveRadius,
                        2.1 * scaleY + effectiveRadius,
                        4.4 * scaleZ + effectiveRadius,
                        3.15 * scaleY
                    )
                : -1;
        const hitT = fuselageT >= 0 ? fuselageT : wingT;
        if (hitT < 0) return null;

        impactPosition.x = x0 + (x1 - x0) * hitT;
        impactPosition.y = y0 + (y1 - y0) * hitT;
        impactPosition.z = z0 + (z1 - z0) * hitT;
        if (!this.hiddenByDeepFog) {
            this.impactFireSpawn.x = impactPosition.x;
            this.impactFireSpawn.y = impactPosition.y;
            this.impactFireSpawn.z = impactPosition.z;
            this.impactDebrisSpawn.x = impactPosition.x;
            this.impactDebrisSpawn.y = impactPosition.y;
            this.impactDebrisSpawn.z = impactPosition.z;
            this.impactDebrisSpawn.vx = (x1 - x0) * -2.4;
            this.impactDebrisSpawn.vy = 1.4 + (y1 - y0) * -1.2;
            this.impactDebrisSpawn.vz = (z1 - z0) * -2.4;
            this.fx.spawn('fire', this.impactFireSpawn);
            this.fx.spawn('debris', this.impactDebrisSpawn);
        }

        if (dryRun) {
            return 'hit';
        }

        this.totalFlakHits++;
        if (
            this.phase === 'attacking' ||
            ((this.phase === 'approaching' ||
                this.phase === 'outbound_straight' ||
                this.phase === 'turn_to_reengage') &&
                Math.hypot(this.x - subX, this.z - subZ) <= 2000)
        ) {
            this.attackRunFlakHits++;
            if (this.attackRunFlakHits >= BALANCE_CONFIG.submarine.flak20.hitsToSuppress) {
                this.suppressAttackRun();
                if (this.totalFlakHits >= BALANCE_CONFIG.submarine.flak20.hitsToShootDown) {
                    this.beginFlakCrash();
                    return 'shotDown';
                }
                return 'suppressed';
            }
        }
        if (this.totalFlakHits >= BALANCE_CONFIG.submarine.flak20.hitsToShootDown) {
            this.beginFlakCrash();
            return 'shotDown';
        }
        return 'hit';
    }

    public update(dt: number, timeSec: number, sub: CatalinaSubmarineContext): void {
        this.updateDamageTrail(dt);
        // Sempre atualiza projéteis traçantes e bombas em queda livre mesmo se o avião estiver partindo
        this.updatePooledTracers(dt, sub);
        this.updatePooledBombs(dt);

        if (this.crewCasualtyCooldown > 0) {
            this.crewCasualtyCooldown = Math.max(0, this.crewCasualtyCooldown - dt);
        }
        if (this.muzzleFlashTimer > 0) {
            this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - dt);
            this.noseMuzzleFlash.visible = this.muzzleFlashTimer > 0 && !this.hiddenByDeepFog;
        } else {
            this.noseMuzzleFlash.visible = false;
        }

        if (this.phase === 'inactive') {
            if (!this.enabled) {
                return;
            }
            this.spawnCooldown -= dt;
            if (this.spawnCooldown <= 0) {
                if (sub.depthState !== 'DEEP') {
                    this.startApproach(sub.x, sub.z, sub.headingRad);
                } else {
                    this.spawnCooldown = 12;
                }
            }
            return;
        }

        const distCam = Math.hypot(
            this.x - this.world.cameraEye.x,
            this.z - this.world.cameraEye.z
        );
        const distToSub = Math.hypot(sub.x - this.x, sub.z - this.z);

        // Checa cruzamento do raio de alerta antecipado dos vigias (ou periscópio)
        if (!this.alarmTriggered && this.phase === 'approaching') {
            const alertRadius =
                sub.depthState === 'SURFACE'
                    ? Catalina3D.BASE_LOOKOUT_ALERT_M * sub.lookoutRangeMult
                    : sub.depthState === 'PERISCOPE' && sub.periscopeExtension >= 0.5
                      ? Catalina3D.PERISCOPE_ALERT_M
                      : 0;
            if (alertRadius > 0 && distToSub <= alertRadius) {
                this.alarmTriggered = true;
                this.reactionTotalSec = Math.max(3.0, distToSub / Catalina3D.CRUISE_SPEED);
                this.reactionRemainingSec = this.reactionTotalSec;
                this.onAlarmTriggered?.(distToSub, sub.lookoutRangeMult);
            }
        }

        // Gira hélices dos motores Pratt & Whitney Twin Wasp
        if (distCam <= 1800) {
            this.leftProp.rotationZ += 38 * dt;
            this.rightProp.rotationZ -= 38 * dt;
        }

        let targetBank = 0;

        if (
            sub.depthState === 'DEEP' &&
            this.phase !== 'departing' &&
            this.phase !== 'crashing'
        ) {
            this.phase = 'departing';
            this.phaseTimer = 0;
            this.committedToAttack = false;
            this.bombsToDropCount = this.bombsDroppedCount;
            this.strafeShotsLeftInBurst = 0;
            this.hasEvadeTarget = false;
            if (this.alarmTriggered) {
                this.onEvaded?.();
            }
        }

        switch (this.phase) {
            case 'approaching': {
                if (this.alarmTriggered) {
                    this.reactionRemainingSec = Math.max(
                        0,
                        (distToSub - 45) / Catalina3D.CRUISE_SPEED
                    );
                }

                // Acompanha a posição conhecida do U-Boat enquanto visível na superfície ou com rastro de periscópio
                const subSpottedByPlane =
                    sub.depthState === 'SURFACE' ||
                    (sub.depthState === 'PERISCOPE' &&
                        (sub.periscopeWakeVis || sub.periscopeExtension >= 0.5));
                if (subSpottedByPlane) {
                    this.circleCenterX = sub.x;
                    this.circleCenterZ = sub.z;
                }

                const toX = this.circleCenterX - this.x;
                const toZ = this.circleCenterZ - this.z;
                const desiredHeading = Math.atan2(toX, -toZ);
                const diff = Phaser.Math.Angle.Wrap(desiredHeading - this.headingRad);
                this.headingRad = Phaser.Math.Angle.Wrap(
                    this.headingRad + diff * Math.min(1, 2.0 * dt)
                );
                targetBank = Phaser.Math.Clamp(-diff * 0.9, -0.35, 0.35);

                const sinH = Math.sin(this.headingRad);
                const cosH = Math.cos(this.headingRad);
                this.x += sinH * Catalina3D.CRUISE_SPEED * this.damageSpeedMult * dt;
                this.z += -cosH * Catalina3D.CRUISE_SPEED * this.damageSpeedMult * dt;

                // Desce levemente para corrida de ataque ao entrar nos 340m caso o U-Boat esteja visível
                const targetAlt =
                    subSpottedByPlane && distToSub <= 340
                        ? Catalina3D.ATTACK_ALTITUDE_Y
                        : Catalina3D.ALTITUDE_Y + Math.sin(timeSec * 1.8) * 0.55;
                this.y = Phaser.Math.Linear(this.y, targetAlt, 1 - Math.exp(-2.8 * dt));

                // Rajada de metralhadora (Strafing Run) entre 320m e 70m contra o U-Boot em 0m (inclusive recolhendo tripulação)
                this.tryUpdateStrafingRun(dt, distToSub, sub);

                const distToZone = Math.hypot(
                    this.circleCenterX - this.x,
                    this.circleCenterZ - this.z
                );
                if (distToSub <= Catalina3D.BOMB_DROP_START_DIST_M || distToZone <= 68) {
                    this.evaluateAttackOrSearch(sub, distToSub);
                }
                break;
            }

            case 'attacking': {
                this.phaseTimer += dt;
                const sinH = Math.sin(this.headingRad);
                const cosH = Math.cos(this.headingRad);
                const attackSpeed = Catalina3D.CRUISE_SPEED * 1.08 * this.damageSpeedMult;
                this.x += sinH * attackSpeed * dt;
                this.z += -cosH * attackSpeed * dt;

                const swoopY =
                    Catalina3D.ATTACK_ALTITUDE_Y -
                    Math.sin(Math.min(1, this.phaseTimer / 2.1) * Math.PI) * 3.2;
                this.y = Phaser.Math.Linear(this.y, swoopY, 1 - Math.exp(-5 * dt));

                // Solta 2 a 4 bombas low-poly sob as asas ao cruzar entre 70m e 0m
                if (this.committedToAttack && this.bombsDroppedCount < this.bombsToDropCount) {
                    this.bombRippleTimer -= dt;
                    if (this.bombRippleTimer <= 0 && (distToSub <= 74 || this.bombsDroppedCount > 0)) {
                        this.releaseNextBomb(attackSpeed);
                        this.bombRippleTimer = 0.15;
                    }
                }

                if (this.phaseTimer >= 2.3) {
                    this.phaseTimer = 0;
                    if (!this.isSuppressed && sub.depthState !== 'DEEP') {
                        this.phase = 'outbound_straight';
                    } else {
                        this.phase = 'departing';
                    }
                }
                break;
            }

            case 'outbound_straight': {
                const sinH = Math.sin(this.headingRad);
                const cosH = Math.cos(this.headingRad);
                this.x += sinH * Catalina3D.CRUISE_SPEED * this.damageSpeedMult * dt;
                this.z += -cosH * Catalina3D.CRUISE_SPEED * this.damageSpeedMult * dt;
                this.y = Phaser.Math.Linear(
                    this.y,
                    Catalina3D.ALTITUDE_Y + Math.sin(timeSec * 1.8) * 0.55,
                    1 - Math.exp(-2.4 * dt)
                );
                targetBank = 0;

                if (distToSub >= BALANCE_CONFIG.encounters.catalinaOutboundStraightDistM) {
                    this.reengageTurnSign = Math.random() < 0.5 ? -1 : 1;
                    this.phaseTimer = 0;
                    this.phase = 'turn_to_reengage';
                }
                break;
            }

            case 'turn_to_reengage': {
                const desiredHeading = Math.atan2(sub.x - this.x, -(sub.z - this.z));
                const diff = Phaser.Math.Angle.Wrap(desiredHeading - this.headingRad);
                const tolRad = Phaser.Math.DegToRad(
                    BALANCE_CONFIG.encounters.catalinaReengageAlignTolDeg
                );

                if (Math.abs(diff) <= tolRad) {
                    this.headingRad = desiredHeading;
                    this.attackRunFlakHits = 0;
                    this.phaseTimer = 0;
                    this.circleCenterX = sub.x;
                    this.circleCenterZ = sub.z;
                    this.phase = 'approaching';
                } else {
                    const bankFactor = Phaser.Math.Clamp(
                        Math.abs(this.bankNode.rotationZ) / 0.28,
                        0.25,
                        1.0
                    );
                    const step =
                        BALANCE_CONFIG.encounters.catalinaReengageTurnRateRadSec *
                        bankFactor *
                        dt;
                    this.headingRad = Phaser.Math.Angle.Wrap(
                        this.headingRad + this.reengageTurnSign * step
                    );
                    targetBank = -this.reengageTurnSign * 0.46;
                }

                const sinH = Math.sin(this.headingRad);
                const cosH = Math.cos(this.headingRad);
                this.x += sinH * Catalina3D.CRUISE_SPEED * this.damageSpeedMult * dt;
                this.z += -cosH * Catalina3D.CRUISE_SPEED * this.damageSpeedMult * dt;
                this.y = Phaser.Math.Linear(
                    this.y,
                    Catalina3D.ALTITUDE_Y + Math.sin(timeSec * 1.8) * 0.55,
                    1 - Math.exp(-2.4 * dt)
                );
                break;
            }

            case 'departing': {
                this.phaseTimer += dt;
                if (this.hasEvadeTarget) {
                    const err = Phaser.Math.Angle.Wrap(
                        this.evadeTargetHeadingRad - this.headingRad
                    );
                    const bankFactor = Phaser.Math.Clamp(
                        Math.abs(this.bankNode.rotationZ) / 0.28,
                        0.25,
                        1.0
                    );
                    const maxTurn = 0.38 * bankFactor * dt;
                    const turnStep = Phaser.Math.Clamp(err, -maxTurn, maxTurn);
                    this.headingRad = Phaser.Math.Angle.Wrap(this.headingRad + turnStep);
                    targetBank = -Phaser.Math.Clamp(err * 1.1, -0.48, 0.48);
                }
                const sinH = Math.sin(this.headingRad);
                const cosH = Math.cos(this.headingRad);
                this.x += sinH * (Catalina3D.CRUISE_SPEED * 1.08 * this.damageSpeedMult) * dt;
                this.z += -cosH * (Catalina3D.CRUISE_SPEED * 1.08 * this.damageSpeedMult) * dt;
                this.y = Phaser.Math.Linear(
                    this.y,
                    Catalina3D.ALTITUDE_Y + 14,
                    1 - Math.exp(-0.9 * dt)
                );

                if (distToSub >= 2450 || this.phaseTimer >= 70.0) {
                    this.deactivate();
                    return;
                }
                break;
            }

            case 'crashing': {
                this.stepCrashAnimation(dt, true);
                return;
            }
        }

        if (
            1 - this.totalFlakHits / BALANCE_CONFIG.submarine.flak20.hitsToShootDown < 0.30
        ) {
            targetBank += Math.sin(timeSec * 5.8) * 0.16;
        }
        this.bankNode.rotationZ = Phaser.Math.Linear(
            this.bankNode.rotationZ,
            targetBank,
            1 - Math.exp(-4 * dt)
        );

        // Escala gradual entre 2400m e 2000m para evitar pop-in no horizonte.
        const horizonEntryFactor = Phaser.Math.Clamp(
            (2400 - distToSub) / 400,
            0.22,
            1.0
        );
        this.planeScaleFactor = horizonEntryFactor;
        this.planeRoot.setScale(
            Catalina3D.SCALE_X * this.planeScaleFactor,
            Catalina3D.SCALE_Y * this.planeScaleFactor,
            Catalina3D.SCALE_Z * this.planeScaleFactor
        );
        this.planeRoot.cullRadius = Math.ceil(
            18 *
                (Math.max(Catalina3D.SCALE_X, Catalina3D.SCALE_Y, Catalina3D.SCALE_Z) /
                Catalina3D.BASE_MODEL_SCALE) *
                this.planeScaleFactor
        );
        this.planeRoot.visible = !this.hiddenByDeepFog;
        this.planeRoot.setPosition(this.x, this.y, this.z);
        this.planeRoot.rotationY = -this.headingRad;

        const showSurfaceShadow = !this.hiddenByDeepFog && distCam <= 680;
        this.surfaceShadowGroup.visible = showSurfaceShadow;
        if (showSurfaceShadow) {
            const wy = this.world.getWaveHeightAt(this.x, this.z) + 0.16;
            this.surfaceShadowGroup.setPosition(this.x, wy, this.z);
            this.surfaceShadowGroup.rotationY = -this.headingRad;

            const pulse = 0.5 + 0.5 * Math.sin(timeSec * 8.5);
            const coneActive =
                this.phase === 'approaching' ||
                this.phase === 'attacking' ||
                this.phase === 'outbound_straight' ||
                this.phase === 'turn_to_reengage';
            this.searchConeMesh.visible = coneActive;
            this.searchRingMesh.visible = coneActive;
            this.searchConeMesh.alpha = this.phase === 'attacking' ? 0.17 : 0.08 + pulse * 0.05;
            this.searchRingMesh.alpha = this.phase === 'attacking' ? 0.24 : 0.11 + pulse * 0.08;
            const coneColor =
                this.phase === 'outbound_straight' || this.phase === 'turn_to_reengage'
                    ? 0xffb84d
                    : 0xff3b30;
            this.searchConeMesh.setColor(coneColor);
            this.searchRingMesh.setColor(coneColor);
        }
    }

    private tryUpdateStrafingRun(
        dt: number,
        distToSub: number,
        sub: CatalinaSubmarineContext
    ): void {
        // Metralhadora ativa de 320m até 70m quando o submarino está na superfície (0m, inclusive recolhendo tripulação)
        if (
            sub.depthState !== 'SURFACE' ||
            distToSub > Catalina3D.STRAFE_START_DIST_M ||
            distToSub < Catalina3D.STRAFE_END_DIST_M
        ) {
            return;
        }

        // Verifica se o Catalina está apontado frontal/diagonalmente para o submarino
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const toSubX = sub.x - this.x;
        const toSubZ = sub.z - this.z;
        const fwdDot = (toSubX * sinH + toSubZ * -cosH) / Math.max(1, distToSub);
        if (fwdDot < 0.78) {
            return;
        }

        this.strafeBurstTimer -= dt;
        if (this.strafeBurstTimer > 0) {
            return;
        }

        if (this.strafeShotsLeftInBurst <= 0) {
            this.strafeShotsLeftInBurst = 4;
            this.onStrafeBurst?.(this.x, this.z);
            const nose = this.planeLocalToWorld(0, 0.35, -9.6);
            const yaw = Math.atan2(sub.x - nose.x, -(sub.z - nose.z));
            const horiz = Math.max(1, Math.hypot(sub.x - nose.x, sub.z - nose.z));
            const pitch = Math.atan2(this.world.getWaveHeightAt(sub.x, sub.z) + 0.6 - nose.y, horiz);
            this.onStrafeFired?.(nose.x, nose.y, nose.z, yaw, pitch);
        }

        this.spawnStrafingTracer(sub);
        this.strafeShotsLeftInBurst--;
        this.muzzleFlashTimer = 0.045;
        this.strafeBurstTimer = this.strafeShotsLeftInBurst > 0 ? 0.058 : 0.21;
    }

    private spawnStrafingTracer(sub: CatalinaSubmarineContext): void {
        let slot = this.tracers.find((t) => !t.active);
        if (!slot) {
            slot = this.tracers[0];
        }

        // Alterna entre a torreta frontal do nariz e os blisters laterais
        const mountIdx = this.strafeShotsLeftInBurst % 3;
        const localMountX = mountIdx === 0 ? 0 : mountIdx === 1 ? -1.45 : 1.45;
        const localMountY = mountIdx === 0 ? 0.35 : 0.75;
        const localMountZ = mountIdx === 0 ? -9.6 : -2.6;
        const origin = this.planeLocalToWorld(localMountX, localMountY, localMountZ);

        // Mira ao longo do convés e torre do submarino com leve dispersão para gerar splashes ao redor
        const sinSub = Math.sin(sub.headingRad);
        const cosSub = Math.cos(sub.headingRad);
        const alongHull = rnd(-11.5, 9.5);
        const acrossHull = rnd(-4.2, 4.2);
        const aimX = sub.x + sinSub * alongHull + cosSub * acrossHull;
        const aimZ = sub.z - cosSub * alongHull + sinSub * acrossHull;
        const aimY = this.world.getWaveHeightAt(aimX, aimZ) + rnd(0.2, 1.4);

        const dx = aimX - origin.x;
        const dy = aimY - origin.y;
        const dz = aimZ - origin.z;
        const len = Math.max(1, Math.hypot(dx, dy, dz));
        const tracerSpeed = 190;

        slot.active = true;
        slot.visualOnly = false;
        slot.x = origin.x;
        slot.y = origin.y;
        slot.z = origin.z;
        slot.vx = (dx / len) * tracerSpeed;
        slot.vy = (dy / len) * tracerSpeed;
        slot.vz = (dz / len) * tracerSpeed;
        slot.age = 0;
        slot.maxLife = Math.min(2.2, len / tracerSpeed + 0.18);

        const yaw = Math.atan2(slot.vx, -slot.vz);
        const pitch = Math.atan2(slot.vy, Math.max(1, Math.hypot(slot.vx, slot.vz)));
        slot.node.setPosition(slot.x, slot.y, slot.z);
        slot.node.setRotation(pitch, -yaw, 0);
        slot.node.visible = !this.hiddenByDeepFog;
    }

    private updatePooledTracers(dt: number, sub: CatalinaSubmarineContext): void {
        for (let i = 0; i < this.tracers.length; i++) {
            const t = this.tracers[i];
            if (!t.active) continue;

            t.age += dt;
            t.x += t.vx * dt;
            t.y += t.vy * dt;
            t.z += t.vz * dt;
            t.node.setPosition(t.x, t.y, t.z);

            const wy = this.world.getWaveHeightAt(t.x, t.z);
            if (t.y <= wy + 0.35 || t.age >= t.maxLife) {
                t.active = false;
                t.node.visible = false;
                if (t.y <= wy + 1.6) {
                    if (t.visualOnly) {
                        if (!this.hiddenByDeepFog) {
                            this.fx.strafingSplash(t.x, t.z);
                        }
                    } else {
                        this.onStrafeImpact?.(t.x, t.z);
                        if (
                            sub.exposedCrewCount > 0 &&
                            this.crewCasualtyCooldown <= 0 &&
                            this.isCrewImpactZone(t.x, t.z, sub) &&
                            Math.random() < 0.32 &&
                            this.onStrafeCrewHit?.(t.x, t.z)
                        ) {
                            this.crewCasualtyCooldown = 0.72;
                        }
                    }
                }
            }
        }
    }

    private isCrewImpactZone(
        impactX: number,
        impactZ: number,
        sub: CatalinaSubmarineContext
    ): boolean {
        const dx = impactX - sub.x;
        const dz = impactZ - sub.z;
        const sinH = Math.sin(sub.headingRad);
        const cosH = Math.cos(sub.headingRad);
        const localX = cosH * dx + sinH * dz;
        const localZ = -sinH * dx + cosH * dz;

        return Math.abs(localX) <= 2.8 && localZ >= -16.5 && localZ <= 1.5;
    }

    private releaseNextBomb(planeHorizSpeed: number): void {
        const slot = this.bombs.find((b) => !b.active);
        if (!slot) {
            this.bombsDroppedCount++;
            return;
        }

        const wingOffsets = [-3.4, 3.4, -1.8, 1.8];
        const lx = wingOffsets[this.bombsDroppedCount % wingOffsets.length];
        const dropOrigin = this.planeLocalToWorld(lx, 2.35, -0.9);

        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const inheritSpeed = planeHorizSpeed * CATALINA_BOMB_INHERIT_SPEED_MULT;

        slot.active = true;
        slot.visualOnly = false;
        slot.x = dropOrigin.x;
        slot.y = dropOrigin.y;
        slot.z = dropOrigin.z;
        slot.vx = sinH * inheritSpeed + rnd(-1.4, 1.4);
        slot.vy = CATALINA_BOMB_INIT_VY;
        slot.vz = -cosH * inheritSpeed + rnd(-1.4, 1.4);

        slot.node.setPosition(slot.x, slot.y, slot.z);
        slot.node.setRotation(-0.08, -this.headingRad, 0);
        slot.node.visible = !this.hiddenByDeepFog;

        this.bombsDroppedCount++;
        this.onBombReleased?.(slot.x, slot.y, slot.z, this.headingRad, inheritSpeed);
    }

    /** Spawna uma bomba aérea apenas visual (sem dano local) no cliente réplica. */
    public spawnVisualBomb(
        x: number,
        y: number,
        z: number,
        headingRad: number,
        inheritSpeed: number
    ): void {
        const slot = this.bombs.find((b) => !b.active);
        if (!slot) return;
        const sinH = Math.sin(headingRad);
        const cosH = Math.cos(headingRad);
        slot.active = true;
        slot.visualOnly = true;
        slot.x = x;
        slot.y = y;
        slot.z = z;
        slot.vx = sinH * inheritSpeed;
        slot.vy = CATALINA_BOMB_INIT_VY;
        slot.vz = -cosH * inheritSpeed;
        slot.node.setPosition(x, y, z);
        slot.node.setRotation(-0.08, -headingRad, 0);
        slot.node.visible = !this.hiddenByDeepFog;
    }

    /** Spawna uma rajada visual de metralhadora (sem dano local) no cliente réplica. */
    public spawnVisualStrafeBurst(
        x: number,
        y: number,
        z: number,
        yawRad: number,
        pitchRad: number
    ): void {
        this.muzzleFlashTimer = 0.22;
        const tracerSpeed = 190;
        for (let k = 0; k < 4; k++) {
            let slot = this.tracers.find((t) => !t.active);
            if (!slot) slot = this.tracers[0];
            const yaw = yawRad + rnd(-0.025, 0.025);
            const pitch = pitchRad + rnd(-0.015, 0.015);
            const cosP = Math.cos(pitch);
            slot.active = true;
            slot.visualOnly = true;
            slot.x = x;
            slot.y = y;
            slot.z = z;
            slot.vx = Math.sin(yaw) * cosP * tracerSpeed;
            slot.vy = Math.sin(pitch) * tracerSpeed;
            slot.vz = -Math.cos(yaw) * cosP * tracerSpeed;
            slot.age = 0;
            slot.maxLife = 2.0;
            slot.node.setPosition(x, y, z);
            slot.node.setRotation(pitch, -yaw, 0);
            slot.node.visible = !this.hiddenByDeepFog;
        }
    }

    public updateVisualBombs(dt: number): void {
        this.updatePooledBombs(dt);
        if (this.muzzleFlashTimer > 0) {
            this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - dt);
            this.noseMuzzleFlash.visible = this.muzzleFlashTimer > 0 && !this.hiddenByDeepFog;
        } else {
            this.noseMuzzleFlash.visible = false;
        }
        for (let i = 0; i < this.tracers.length; i++) {
            const t = this.tracers[i];
            if (!t.active) continue;
            t.age += dt;
            t.x += t.vx * dt;
            t.y += t.vy * dt;
            t.z += t.vz * dt;
            t.node.setPosition(t.x, t.y, t.z);
            const wy = this.world.getWaveHeightAt(t.x, t.z);
            if (t.y <= wy + 0.35 || t.age >= t.maxLife) {
                t.active = false;
                t.node.visible = false;
                if (t.y <= wy + 1.6 && !this.hiddenByDeepFog) {
                    this.fx.strafingSplash(t.x, t.z);
                }
            }
        }
        if (this.phase === 'crashing') {
            this.stepCrashAnimation(dt, false);
            return;
        }
        if (this.phase !== 'inactive' && this.replicaHasTarget) {
            this.replicaSinceSnapSec += dt;
            const ext = Math.min(this.replicaSinceSnapSec, 0.30);
            const goalX = this.replicaTargetX + this.replicaVx * ext;
            const goalZ = this.replicaTargetZ + this.replicaVz * ext;
            const blend = 1 - Math.exp(-7.5 * dt);
            this.x = linear(this.x, goalX, blend);
            this.y = linear(this.y, this.replicaTargetY, blend);
            this.z = linear(this.z, goalZ, blend);
            this.headingRad = angleWrap(
                this.headingRad +
                    shortestAngleBetween(this.headingRad, this.replicaTargetHeadingRad) * blend
            );
            const wasAlarmed = this.alarmTriggered;
            const distToCamTarget = Math.hypot(
                this.x - this.world.cameraTarget.x,
                this.z - this.world.cameraTarget.z
            );
            if (this.hiddenByDeepFog || distToCamTarget > Catalina3D.BASE_LOOKOUT_ALERT_M + 100) {
                this.alarmTriggered = false;
            } else if (distToCamTarget <= Catalina3D.BASE_LOOKOUT_ALERT_M) {
                this.alarmTriggered = true;
                this.reactionRemainingSec = Math.max(
                    0,
                    (distToCamTarget - 45) / Catalina3D.CRUISE_SPEED
                );
                if (!wasAlarmed) {
                    this.reactionTotalSec = Math.max(3.0, distToCamTarget / Catalina3D.CRUISE_SPEED);
                    this.onAlarmTriggered?.(distToCamTarget, 1);
                }
            }
            this.planeRoot.setPosition(this.x, this.y, this.z);
            this.planeRoot.rotationY = -this.headingRad;
            this.planeRoot.visible = !this.hiddenByDeepFog;
            this.leftProp.rotationZ += 38 * dt;
            this.rightProp.rotationZ -= 38 * dt;
            if (!this.hiddenByDeepFog) {
                this.surfaceShadowGroup.visible = true;
                this.surfaceShadowGroup.setPosition(
                    this.x,
                    this.world.getWaveHeightAt(this.x, this.z) + 0.16,
                    this.z
                );
                this.surfaceShadowGroup.rotationY = -this.headingRad;
            } else {
                this.surfaceShadowGroup.visible = false;
            }
        }
    }

    private updatePooledBombs(dt: number): void {
        const gravity = CATALINA_BOMB_GRAVITY;
        for (let i = 0; i < this.bombs.length; i++) {
            const b = this.bombs[i];
            if (!b.active) continue;

            b.vy += gravity * dt;
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            b.z += b.vz * dt;

            const yaw = Math.atan2(b.vx, -b.vz);
            const pitch = Math.atan2(b.vy, Math.max(0.5, Math.hypot(b.vx, b.vz)));
            b.node.setPosition(b.x, b.y, b.z);
            b.node.setRotation(pitch, -yaw, 0);

            const wy = this.world.getWaveHeightAt(b.x, b.z);
            if (b.y <= wy) {
                b.active = false;
                b.node.visible = false;
                if (!this.hiddenByDeepFog) {
                    this.fx.aerialBombPlume(b.x, b.z, 1.08);
                }
                if (!b.visualOnly) {
                    this.onBombDetonated?.(b.x, b.z);
                }
            }
        }
    }

    private startApproach(subX: number, subZ: number, subHeadingRad: number): void {
        const relAngle = rnd(-1.45, 1.45);
        this.startApproachFromBearing(subX, subZ, subHeadingRad + relAngle);
    }

    private startApproachFromBearing(
        subX: number,
        subZ: number,
        bearingFromSub: number,
        distOverrideM?: number
    ): void {
        // Instancia longe no horizonte (2150m–2400m) para entrada gradual sem pop-in
        this.spawnDistanceM =
            distOverrideM ?? rnd(Catalina3D.SPAWN_DIST_MIN_M, Catalina3D.SPAWN_DIST_MAX_M);
        this.x = subX + Math.sin(bearingFromSub) * this.spawnDistanceM;
        this.z = subZ - Math.cos(bearingFromSub) * this.spawnDistanceM;
        this.y = Catalina3D.ALTITUDE_Y + 6;

        this.circleCenterX = subX;
        this.circleCenterZ = subZ;
        this.headingRad = Math.atan2(subX - this.x, -(subZ - this.z));

        this.phase = 'approaching';
        this.damageSmokeTimer = 0;
        this.damageSparkTimer = 0;
        this.damageSpeedMult = 1.0;
        this.phaseTimer = 0;
        this.alarmTriggered = false;
        this.isSuppressed = false;
        this.hasEvadeTarget = false;
        this.reengageTurnSign = 1;
        this.bankNode.rotationX = 0;
        this.bankNode.rotationZ = 0;
        this.planeRoot.rotationZ = 0;
        this.attackRunFlakHits = 0;
        this.totalFlakHits = 0;
        this.damageSmokeTimer = 0;
        this.damageSparkTimer = 0;
        this.damageSmokeSide = -1;
        this.committedToAttack = false;
        this.bombsToDropCount = 0;
        this.bombsDroppedCount = 0;
        this.bombRippleTimer = 0;
        this.strafeBurstTimer = 0;
        this.strafeShotsLeftInBurst = 0;

        this.reactionTotalSec = Catalina3D.BASE_LOOKOUT_ALERT_M / Catalina3D.CRUISE_SPEED;
        this.reactionRemainingSec = this.reactionTotalSec;

        this.planeScaleFactor = 0.22;
        this.planeRoot.setScale(
            Catalina3D.SCALE_X * this.planeScaleFactor,
            Catalina3D.SCALE_Y * this.planeScaleFactor,
            Catalina3D.SCALE_Z * this.planeScaleFactor
        );
        this.planeRoot.cullRadius = Math.ceil(
            18 *
                (Math.max(Catalina3D.SCALE_X, Catalina3D.SCALE_Y, Catalina3D.SCALE_Z) /
                Catalina3D.BASE_MODEL_SCALE) *
                this.planeScaleFactor
        );
        this.planeRoot.visible = !this.hiddenByDeepFog;
        this.surfaceShadowGroup.visible = false;
    }

    private evaluateAttackOrSearch(sub: CatalinaSubmarineContext, distToSub: number): void {
        // Efetivo contra submarino em 0m (SURFACE) ou ainda raso / com rastro em 15m (PERISCOPE)
        const caughtOnSurface = sub.depthState === 'SURFACE';
        const caughtShallowInPeriscope =
            sub.depthState === 'PERISCOPE' &&
            (sub.depthM < 12.8 ||
                (sub.depthM <= 15.5 && sub.periscopeExtension >= 0.5) ||
                (sub.periscopeWakeVis && Math.random() < 0.78));

        if ((caughtOnSurface || caughtShallowInPeriscope) && distToSub <= 95) {
            this.phase = 'attacking';
            this.damageSmokeTimer = 0;
            this.damageSparkTimer = 0;
            this.phaseTimer = 0;
            this.isSuppressed = false;
            this.committedToAttack = true;
            this.bombsToDropCount = Phaser.Math.Between(3, 4);
            this.onAttackStarted?.();
            this.bombsDroppedCount = 0;
            this.bombRippleTimer = 0;
            this.headingRad = Math.atan2(sub.x - this.x, -(sub.z - this.z));
        } else {
            this.phase = 'outbound_straight';
            this.phaseTimer = 0;
            this.committedToAttack = false;
        }
    }

    private planeLocalToWorld(lx: number, ly: number, lz: number): { x: number; y: number; z: number } {
        const sx = lx * Catalina3D.SCALE_X * this.planeScaleFactor;
        const sy = ly * Catalina3D.SCALE_Y * this.planeScaleFactor;
        const sz = lz * Catalina3D.SCALE_Z * this.planeScaleFactor;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        return {
            x: this.x + cosH * sx - sinH * sz,
            y: this.y + sy,
            z: this.z + sinH * sx + cosH * sz
        };
    }

    private deactivate(): void {
        this.phase = 'inactive';
        this.alarmTriggered = false;
        this.isSuppressed = false;
        this.hasEvadeTarget = false;
        this.reengageTurnSign = 1;
        this.damageSmokeTimer = 0;
        this.damageSparkTimer = 0;
        this.damageSpeedMult = 1.0;
        this.bankNode.rotationX = 0;
        this.bankNode.rotationZ = 0;
        this.planeRoot.rotationZ = 0;
        this.planeRoot.visible = false;
        this.surfaceShadowGroup.visible = false;
        this.noseMuzzleFlash.visible = false;
        this.spawnCooldown = rnd(10, 180);
    }

    private suppressAttackRun(): void {
        this.isSuppressed = true;
        this.phase = 'departing';
        this.phaseTimer = 0;
        this.committedToAttack = false;
        this.bombsToDropCount = this.bombsDroppedCount;
        this.strafeShotsLeftInBurst = 0;
        if (!this.hasEvadeTarget) {
            this.evadeTurnSign = Math.random() < 0.5 ? -1 : 1;
            this.evadeTargetHeadingRad = Phaser.Math.Angle.Wrap(
                this.headingRad + this.evadeTurnSign * (Math.PI / 4)
            );
            this.hasEvadeTarget = true;
        }
        this.onSuppressed?.();
    }

    private updateDamageTrail(dt: number): void {
        const hpRatio =
            1 - this.totalFlakHits / BALANCE_CONFIG.submarine.flak20.hitsToShootDown;
        if (
            this.phase === 'inactive' ||
            this.phase === 'crashing' ||
            hpRatio >= 0.65 ||
            this.hiddenByDeepFog
        ) {
            return;
        }

        const critical = hpRatio < 0.30;
        this.damageSpeedMult = critical ? 0.85 : 0.88;
        this.damageSmokeTimer -= dt;
        if (this.damageSmokeTimer <= 0) {
            this.damageSmokeTimer = critical ? 0.12 : 0.17;
            const firstSide = this.damageSmokeSide;
            this.damageSmokeSide = -this.damageSmokeSide;
            this.setPlaneWorldPoint(firstSide * 4.2, 2.35, -1.1, this.damageSmokePosition);
            const smoke = critical ? this.criticalSmokeSpawn : this.damageSmokeSpawn;
            smoke.x = this.damageSmokePosition.x;
            smoke.y = this.damageSmokePosition.y;
            smoke.z = this.damageSmokePosition.z;
            this.fx.spawn('smoke', smoke);

            if (critical) {
                this.setPlaneWorldPoint(-firstSide * 4.2, 2.35, -1.1, this.damageSmokePosition);
                smoke.x = this.damageSmokePosition.x;
                smoke.y = this.damageSmokePosition.y;
                smoke.z = this.damageSmokePosition.z;
                this.fx.spawn('smoke', smoke);
            }
        }

        if (critical) {
            this.damageSparkTimer -= dt;
            if (this.damageSparkTimer <= 0) {
                this.damageSparkTimer = 0.20;
                this.setPlaneWorldPoint(
                    this.damageSmokeSide * 4.2,
                    2.35,
                    -1.1,
                    this.damageSmokePosition
                );
                this.damageSparkSpawn.x = this.damageSmokePosition.x;
                this.damageSparkSpawn.y = this.damageSmokePosition.y;
                this.damageSparkSpawn.z = this.damageSmokePosition.z;
                this.fx.spawn('fire', this.damageSparkSpawn);
            }
        }
    }

    private stepCrashAnimation(dt: number, emitShotDownCallback: boolean): void {
        this.phaseTimer += dt;
        this.crashSpeed *= Math.exp(-0.3 * dt);
        this.crashVy = Math.max(-24, this.crashVy - 9.2 * dt);
        this.headingRad = angleWrap(
            this.headingRad + this.crashTurnDirection * 0.22 * dt
        );
        this.x += Math.sin(this.headingRad) * this.crashSpeed * dt;
        this.z += -Math.cos(this.headingRad) * this.crashSpeed * dt;
        this.y += this.crashVy * dt;

        const targetPitch = clamp(
            Math.atan2(this.crashVy, Math.max(8, this.crashSpeed)),
            -0.72,
            -0.08
        );
        this.crashPitchRad = linear(
            this.crashPitchRad,
            targetPitch,
            1 - Math.exp(-3.2 * dt)
        );
        this.bankNode.rotationX = this.crashPitchRad;

        const targetBank =
            -this.crashTurnDirection * (0.48 + Math.min(0.42, this.phaseTimer * 0.16));
        this.bankNode.rotationZ = linear(
            this.bankNode.rotationZ,
            targetBank,
            1 - Math.exp(-2.8 * dt)
        );

        this.crashPropSpeed = Math.max(6, this.crashPropSpeed * Math.exp(-0.9 * dt));
        this.leftProp.rotationZ += this.crashPropSpeed * dt;
        this.rightProp.rotationZ -= this.crashPropSpeed * dt;

        if (!this.hiddenByDeepFog) {
            this.crashSmokeTimer -= dt;
            if (this.crashSmokeTimer <= 0) {
                this.crashSmokeTimer = 0.075;
                this.setPlaneWorldPoint(-0.2, 0.45, 1.2, this.crashSmokePosition);
                this.crashSmokeSpawn.x = this.crashSmokePosition.x;
                this.crashSmokeSpawn.y = this.crashSmokePosition.y;
                this.crashSmokeSpawn.z = this.crashSmokePosition.z;
                this.fx.spawn('smoke', this.crashSmokeSpawn);
            }
            this.crashFireTimer -= dt;
            if (this.crashFireTimer <= 0) {
                this.crashFireTimer = 0.11;
                this.crashFireSpawn.x = this.crashSmokePosition.x;
                this.crashFireSpawn.y = this.crashSmokePosition.y;
                this.crashFireSpawn.z = this.crashSmokePosition.z;
                this.fx.spawn('fire', this.crashFireSpawn);
            }
        }

        this.planeRoot.setPosition(this.x, this.y, this.z);
        this.planeRoot.rotationY = -this.headingRad;
        this.planeRoot.rotationZ = 0;
        this.planeRoot.visible = !this.hiddenByDeepFog;
        this.surfaceShadowGroup.visible = false;

        const crashWaterY = this.world.getWaveHeightAt(this.x, this.z);
        if (this.y <= crashWaterY + 0.65 || this.phaseTimer >= 8.0) {
            if (!this.hiddenByDeepFog) {
                this.fx.surfaceExplosion(this.x, this.z, 1.55);
                this.fx.aerialBombPlume(this.x, this.z, 1.35);
            }
            if (emitShotDownCallback) {
                this.onShotDown?.(this.x, this.z);
            }
            this.deactivate();
        }
    }

    private emitCrashStartBurst(): void {
        for (let i = 0; i < 4; i++) {
            this.impactFireSpawn.x = this.x + rnd(-2.0, 2.0);
            this.impactFireSpawn.y = this.y + rnd(-0.6, 1.4);
            this.impactFireSpawn.z = this.z + rnd(-2.0, 2.0);
            this.impactFireSpawn.vx = rnd(-4, 4);
            this.impactFireSpawn.vy = rnd(1.5, 4.5);
            this.impactFireSpawn.vz = rnd(-4, 4);
            this.fx.spawn('fire', this.impactFireSpawn);
        }
        for (let i = 0; i < 5; i++) {
            this.impactDebrisSpawn.x = this.x + rnd(-1.5, 1.5);
            this.impactDebrisSpawn.y = this.y + rnd(-0.5, 1.0);
            this.impactDebrisSpawn.z = this.z + rnd(-1.5, 1.5);
            this.impactDebrisSpawn.vx = rnd(-7, 7);
            this.impactDebrisSpawn.vy = rnd(2, 6.5);
            this.impactDebrisSpawn.vz = rnd(-7, 7);
            this.fx.spawn('debris', this.impactDebrisSpawn);
        }
    }

    private beginFlakCrash(): void {
        this.crashSpeed = Catalina3D.CRUISE_SPEED * this.damageSpeedMult;
        this.crashVy = -1.2;
        this.crashPitchRad = this.bankNode.rotationX;
        this.crashPropSpeed = 38;
        this.phase = 'crashing';
        this.damageSmokeTimer = 0;
        this.damageSparkTimer = 0;
        this.damageSpeedMult = 1.0;
        this.phaseTimer = 0;
        this.crashSmokeTimer = 0;
        this.crashFireTimer = 0;
        this.crashTurnDirection = Math.random() < 0.5 ? -1 : 1;
        this.committedToAttack = false;
        this.bombsToDropCount = this.bombsDroppedCount;
        this.strafeShotsLeftInBurst = 0;
        this.isSuppressed = false;
        if (!this.hiddenByDeepFog) {
            this.emitCrashStartBurst();
        }
    }

    private setPlaneWorldPoint(
        lx: number,
        ly: number,
        lz: number,
        out: { x: number; y: number; z: number }
    ): void {
        const sx = lx * Catalina3D.SCALE_X * this.planeScaleFactor;
        const sy = ly * Catalina3D.SCALE_Y * this.planeScaleFactor;
        const sz = lz * Catalina3D.SCALE_Z * this.planeScaleFactor;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        out.x = this.x + cosH * sx - sinH * sz;
        out.y = this.y + sy;
        out.z = this.z + sinH * sx + cosH * sz;
    }

    private registerGeometries(): void {
        const w = this.world;
        if (w.hasGeometry('cat-fuselage')) {
            return;
        }

        // Fuselagem tipo barco voador PBY Catalina (~19.5 m)
        w.registerGeometry(
            'cat-fuselage',
            buildEllipticalHullZ(
                [
                    [-10.2, 0.25, 0.35, 0.1],
                    [-7.5, 1.15, 1.25, 0.15],
                    [-2.0, 1.45, 1.55, 0.2],
                    [4.5, 1.1, 1.25, 0.35],
                    [9.6, 0.35, 0.55, 0.7]
                ],
                10
            )
        );
        w.registerGeometry('cat-box', buildBox(1, 1, 1));
        w.registerGeometry('cat-cyl', buildCylinderY(1, 1, 1, 8));
        w.registerGeometry('cat-tracer', buildBox(0.18, 0.18, 3.6));
        w.registerGeometry('cat-bomb-body', buildCylinderY(0.28, 0.3, 1.45, 8));

        // Sombra e cone/anel de busca na superfície do oceano
        w.registerGeometry('cat-shadow-disc', buildCylinderY(5.5, 5.5, 0.08, 12));
        w.registerGeometry('cat-search-cone', buildSectorFanXZ(8, 106, Phaser.Math.DegToRad(24), 16, 0.08));
        w.registerGeometry('cat-search-ring', buildCylinderY(28, 28, 0.1, 18));
    }

    private assembleCatalina(): void {
        const fuselage = new Node3D('cat-fuselage', 0x7e919f);
        const cockpit = new Node3D('cat-box', 0x1d2b36).setPosition(0, 1.35, -5.2).setScale(1.8, 0.85, 2.2);
        cockpit.maxDrawDist = 2500;

        // Torre de asa alta parasol característica do Catalina + asa de 31m de envergadura
        const pylon = new Node3D('cat-box', 0x6f8290).setPosition(0, 2.2, -1.0).setScale(1.1, 1.9, 3.6);
        const mainWing = new Node3D('cat-box', 0x8ea1af).setPosition(0, 3.15, -1.0).setScale(31.0, 0.42, 4.1);
        const wingFlutsL = new Node3D('cat-box', 0x5c6e7c).setPosition(-15.2, 2.2, -1.0).setScale(0.55, 1.6, 2.6);
        wingFlutsL.maxDrawDist = 2500;
        const wingFlutsR = new Node3D('cat-box', 0x5c6e7c).setPosition(15.2, 2.2, -1.0).setScale(0.55, 1.6, 2.6);
        wingFlutsR.maxDrawDist = 2500;

        // Empenagem cruciforme
        const vTail = new Node3D('cat-box', 0x768996).setPosition(0, 2.5, 8.8).setScale(0.38, 3.6, 2.8);
        const hTail = new Node3D('cat-box', 0x8ea1af).setPosition(0, 2.4, 8.9).setScale(9.6, 0.3, 2.2);

        // Naceles bimotoras + hélices
        const nacL = new Node3D('cat-box', 0x566673).setPosition(-4.4, 3.1, -2.5).setScale(1.4, 1.4, 3.2);
        nacL.maxDrawDist = 2500;
        const nacR = new Node3D('cat-box', 0x566673).setPosition(4.4, 3.1, -2.5).setScale(1.4, 1.4, 3.2);
        nacR.maxDrawDist = 2500;

        this.leftProp = new Node3D(null).setPosition(-4.4, 3.1, -4.25);
        this.leftProp.maxDrawDist = 1800;
        this.leftProp.add([
            new Node3D('cat-box', 0x1c2226).setScale(2.8, 0.24, 0.1),
            new Node3D('cat-box', 0xd9c25f).setScale(0.24, 2.8, 0.1)
        ]);

        this.rightProp = new Node3D(null).setPosition(4.4, 3.1, -4.25);
        this.rightProp.maxDrawDist = 1800;
        this.rightProp.add([
            new Node3D('cat-box', 0x1c2226).setScale(2.8, 0.24, 0.1),
            new Node3D('cat-box', 0xd9c25f).setScale(0.24, 2.8, 0.1)
        ]);

        this.noseMuzzleFlash = new Node3D('cat-box', 0xfff08a)
            .setPosition(0, 0.35, -10.4)
            .setScale(0.65, 0.65, 1.2);
        this.noseMuzzleFlash.unlit = true;
        this.noseMuzzleFlash.visible = false;

        this.bankNode.add([
            fuselage,
            cockpit,
            pylon,
            mainWing,
            wingFlutsL,
            wingFlutsR,
            vTail,
            hTail,
            nacL,
            nacR,
            this.leftProp,
            this.rightProp,
            this.noseMuzzleFlash
        ]);
    }
}
