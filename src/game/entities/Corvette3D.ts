import Phaser from 'phaser';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { angleWrap, clamp, linear, shortestAngleBetween } from '../core/MathUtil';
import { Effects3D } from '../engine3d/Effects3D';
import {
    buildBox,
    buildConvexExtrudeY,
    buildCylinderY,
    buildEllipticalHullZ
} from '../engine3d/Geometry3D';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import { ENTITY_SCALE_CONFIG } from '../config/entityScaleConfig';
import {
    CORVETTE_MAX_HP,
    CORVETTE_MAX_SPEED_MPS,
    CORVETTE_SHELL_HORIZ_SPEED,
    CORVETTE_SINK_DURATION_SEC,
    SHELL_88_DAMAGE,
    TORPEDO_DAMAGE,
    computeCorvetteHitChance
} from '../net/sharedConstants';
import { TargetVisibilityState, type DepthState, type ShipState } from '../GameTypes';
import type { ShipHitResult } from './TargetShip3D';

const rnd = Phaser.Math.FloatBetween;

interface PooledCorvetteShell {
    node: Node3D;
    active: boolean;
    age: number;
    flightTime: number;
    x0: number;
    y0: number;
    z0: number;
    x1: number;
    z1: number;
    apexH: number;
    trailTimer: number;
    visualOnly?: boolean;
}

export interface CorvetteTargetContext {
    x: number;
    z: number;
    vx: number;
    vz: number;
    depthState: DepthState;
}

/**
 * Corveta Britânica Classe Flower 3D Low-Poly (escala arcade 0.48):
 * - Silhueta histórica: proa elevada longa (forecastle até quase metade do casco), popa baixa,
 *   ponte angular compacta no centro-frente, chaminé central única com mastro simples,
 *   plataforma elevada na proa com canhão naval 4" giratório e calhas de cargas de profundidade na popa.
 * - Em DEEP gera o arco direcional VERMELHO (Corveta) no Hidrofone GHG.
 * - Quando detecta o U-Boot na superfície (0m) em até 450m, gira o canhão de proa e dispara salvas
 *   parabólicas a cada 4–5s com leve dispersão arcade para permitir manobras evasivas.
 */
export class Corvette3D {
    private static readonly BASE_MODEL_SCALE = 0.48;
    public static readonly MODEL_SCALE = ENTITY_SCALE_CONFIG.corvette.x;
    private static readonly SCALE_X = ENTITY_SCALE_CONFIG.corvette.x;
    private static readonly SCALE_Y = ENTITY_SCALE_CONFIG.corvette.y;
    private static readonly SCALE_Z = ENTITY_SCALE_CONFIG.corvette.z;
    public static readonly MAX_HP = CORVETTE_MAX_HP;
    private static readonly RAW_HALF_LENGTH = 32.5;
    private static readonly RAW_HALF_BEAM = 5.4;
    public static readonly HALF_LENGTH = Corvette3D.RAW_HALF_LENGTH * Corvette3D.SCALE_Z;
    public static readonly HALF_BEAM = Corvette3D.RAW_HALF_BEAM * Corvette3D.SCALE_X;
    public static readonly COLLISION_RADIUS =
        29 * Math.max(Corvette3D.SCALE_X, Corvette3D.SCALE_Z);

    private static readonly GUN_ENGAGE_RANGE_M = BALANCE_CONFIG.encounters.corvette.gunEngageRangeM;
    private static readonly GUN_MAX_ARC_RAD = Phaser.Math.DegToRad(146);
    private static readonly GUN_SLEW_RATE_RAD = Phaser.Math.DegToRad(44);
    private static readonly SHELL_HORIZ_SPEED = CORVETTE_SHELL_HORIZ_SPEED;
    private static readonly SHELL_POOL_SIZE = 6;

    private static readonly BOW_GUN_LOCAL_Y = 6.08;
    private static readonly BOW_GUN_LOCAL_Z = -21.2;

    public x = 0;
    public y = 0;
    public z = 0;
    public headingRad = 0;
    public speed = CORVETTE_MAX_SPEED_MPS;
    public hp = Corvette3D.MAX_HP;
    private replicaHasTarget = false;
    private replicaTargetX = 0;
    private replicaTargetZ = 0;
    private replicaTargetHeadingRad = 0;
    private replicaVx = 0;
    private replicaVz = 0;
    private replicaSinceSnapSec = 0;
    public state: ShipState = 'sunk';
    public readonly name = 'FLOWER CORVETTE';
    public readonly tonnage = 1450;
    public onGunFire?: (muzzleX: number, muzzleZ: number) => void;
    public onShellFired?: (
        muzzleX: number,
        muzzleY: number,
        muzzleZ: number,
        bearingRad: number,
        flightDist: number
    ) => void;

    private readonly world: ArcadeWorld3D;
    private readonly fx: Effects3D;
    public readonly rootNode: Node3D;
    private readonly tiltNode: Node3D;
    private bowGunPivot!: Node3D;
    private bowGunBarrel!: Node3D;
    private readonly shellPool: PooledCorvetteShell[] = [];

    private hiddenByDeepFog = false;
    private visibilityTier: TargetVisibilityState = TargetVisibilityState.IDENTIFIED;
    private navMode: 'orbit' | 'escort' | 'pursue' | 'hunter' = 'orbit';
    private hunterReturnMode: 'orbit' | 'hunter' = 'orbit';
    private escortHeadingRad = 0;
    private escortBaseSpeed = 5.2;
    private escortSweepPhase = 0;
    private suppressFire = false;
    private orbitCenterX = -80;
    private orbitCenterZ = -260;
    private orbitRadius = 340;
    private orbitAngle = 2.45;
    private orbitDir = -1;

    private gunRelYawRad = 0;
    private bowGunRecoil = 0;
    private sinkDepth = 0;
    private sinkElapsed = 0;
    private sinkPitchRad = 0;
    private sinkTargetListRad = 0;
    private sinkTargetPitchRad = 0;
    private sinkBubbleTimer = 0;
    private sinkSmokeTimer = 0;
    private readonly localWorldScratch = { x: 0, y: 0, z: 0 };
    private readonly sinkBubbleSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vy: 2.2,
        life: 1.9,
        s0: 0.2,
        s1: 0.5,
        a0: 0.72
    };
    private readonly sinkFoamSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vz: 0,
        life: 2.0,
        s0: 0.9,
        s1: 2.6,
        a0: 0.48
    };
    private readonly sinkSmokeSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: -0.35,
        vy: 2.8,
        vz: 0.3,
        gravity: 0.08,
        life: 2.9,
        s0: 1.0,
        s1: 4.2,
        a0: 0.6,
        color: 0x1e2226
    };
    private wakeTimer = 0;
    private smokeTimer = 0;
    private fireSalvoCooldown = 3.2;
    private gunReloadMult = 1.0;
    private escortChaseRangeM = 440;
    private damageSpeedMult = 1.0;
    private damageListRad = 0;
    private damageListSign = 1;
    private damageSmokeTimer = 0;
    private damageFireTimer = 0;
    private readonly damageSmokeSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: -0.45,
        vy: 3.1,
        vz: 0.35,
        gravity: 0.08,
        life: 3.4,
        s0: 1.0,
        s1: 4.8,
        a0: 0.62,
        color: 0x22262b,
        colorEnd: 0x121518
    };
    private readonly damageFireSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 2.2,
        vz: 0,
        gravity: -0.5,
        life: 0.42,
        s0: 1.15,
        s1: 0.25,
        a0: 0.92,
        color: 0xffb347,
        colorEnd: 0xd9381e
    };
    private readonly deathFireSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 4.5,
        vz: 0,
        gravity: 1.8,
        life: 0.55,
        s0: 1.6,
        s1: 0.35,
        a0: 1,
        color: 0xffc64a,
        colorEnd: 0xa82814
    };
    private readonly deathDebrisSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 7.0,
        vz: 0,
        gravity: 12.0,
        drag: 0.8,
        life: 0.85,
        s0: 0.45,
        s1: 0.12,
        a0: 1,
        color: 0x454d54
    };
    private readonly deathSmokeSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 3.8,
        vz: 0,
        gravity: 0.1,
        life: 2.8,
        s0: 1.5,
        s1: 6.2,
        a0: 0.72,
        color: 0x1a1e22
    };
    private readonly muzzleFireSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        drag: 5.0,
        life: 0.18,
        s0: 0.42,
        s1: 1.15,
        a0: 0.95,
        color: 0xfff1ad,
        colorEnd: 0xd95a1c
    };
    private readonly muzzleSmokeSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        drag: 4.8,
        life: 0.7,
        s0: 0.34,
        s1: 1.95,
        a0: 0.62,
        fadeIn: 0.04,
        color: 0xd8e2ea,
        colorEnd: 0x717d87
    };
    private readonly shellTrailSpawn = {
        x: 0,
        y: 0,
        z: 0,
        life: 0.44,
        s0: 0.36,
        s1: 0.88,
        a0: 0.52,
        color: 0xffdf99
    };

    constructor(world: ArcadeWorld3D, fx: Effects3D) {
        this.world = world;
        this.fx = fx;

        this.registerGeometries();

        this.rootNode = world.addContainer(0, 0, -420);
        this.rootNode.setScale(Corvette3D.SCALE_X, Corvette3D.SCALE_Y, Corvette3D.SCALE_Z);
        this.rootNode.maxDrawDist = 1250;
        this.rootNode.cullRadius = Math.ceil(
            24 *
                (Math.max(Corvette3D.SCALE_X, Corvette3D.SCALE_Y, Corvette3D.SCALE_Z) /
                Corvette3D.BASE_MODEL_SCALE)
        );
        this.tiltNode = new Node3D(null);
        this.rootNode.add(this.tiltNode);
        this.assembleFlowerCorvette();

        for (let i = 0; i < Corvette3D.SHELL_POOL_SIZE; i++) {
            const node = world.addMesh('corvette-shell', 0xffd25a);
            node.unlit = true;
            node.visible = false;
            node.cullRadius = 4;
            node.maxDrawDist = 1100;
            this.shellPool.push({
                node,
                active: false,
                age: 0,
                flightTime: 1,
                x0: 0,
                y0: 0,
                z0: 0,
                x1: 0,
                z1: 0,
                apexH: 8,
                trailTimer: 0
            });
        }

        this.updateOrbit(0);
        this.syncTransform();
        this.rootNode.visible = false;
    }

    public get isActive(): boolean {
        return this.state !== 'sunk';
    }

    public get isAlive(): boolean {
        return this.state === 'sailing' || this.state === 'damaged';
    }

    public setSuppressFire(suppressed: boolean): void {
        this.suppressFire = suppressed;
    }

    /** Faz a corveta entrar em cena orbitando/patrulhando um ponto tático. */
    public activate(centerX: number, centerZ: number, orbitRadius = 330, startAngle?: number): void {
        this.hp = Corvette3D.MAX_HP;
        this.state = 'sailing';
        this.navMode = 'orbit';
        this.hunterReturnMode = 'orbit';
        this.speed = CORVETTE_MAX_SPEED_MPS;
        this.sinkDepth = 0;
        this.sinkElapsed = 0;
        this.sinkPitchRad = 0;
        this.sinkTargetListRad = 0;
        this.sinkTargetPitchRad = 0;
        this.sinkBubbleTimer = 0;
        this.sinkSmokeTimer = 0;
        this.fireSalvoCooldown = 3.5;
        this.gunRelYawRad = 0;
        this.bowGunRecoil = 0;
        this.suppressFire = false;
        this.damageSpeedMult = 1.0;
        this.damageListRad = 0;
        this.damageListSign = Math.random() < 0.5 ? -1 : 1;
        this.damageSmokeTimer = 0;
        this.damageFireTimer = 0;
        this.tiltNode.rotationX = 0;
        this.tiltNode.rotationZ = 0;
        this.orbitCenterX = centerX;
        this.orbitCenterZ = centerZ;
        this.orbitRadius = orbitRadius;
        this.orbitAngle = startAngle ?? Math.random() * Math.PI * 2;
        this.orbitDir = Math.random() > 0.5 ? 1 : -1;
        this.updateOrbit(0);
        this.syncTransform();
        this.rootNode.visible = !this.hiddenByDeepFog;
    }

    /** Posiciona a corveta escoltando um comboio em rota linear (varredura ASW à frente do grupo). */
    public activateEscort(
        x: number,
        z: number,
        courseHeadingRad: number,
        convoySpeed: number
    ): void {
        this.hp = Corvette3D.MAX_HP;
        this.state = 'sailing';
        this.navMode = 'escort';
        this.hunterReturnMode = 'orbit';
        this.escortHeadingRad = Phaser.Math.Angle.Wrap(courseHeadingRad);
        this.escortBaseSpeed = Math.max(4.8, convoySpeed * 1.06);
        this.speed = this.escortBaseSpeed;
        this.escortSweepPhase = Math.random() * Math.PI * 2;
        this.x = x;
        this.z = z;
        this.y = 0;
        this.headingRad = this.escortHeadingRad;
        this.sinkDepth = 0;
        this.sinkElapsed = 0;
        this.sinkPitchRad = 0;
        this.sinkTargetListRad = 0;
        this.sinkTargetPitchRad = 0;
        this.sinkBubbleTimer = 0;
        this.sinkSmokeTimer = 0;
        this.fireSalvoCooldown = 3.2;
        this.gunRelYawRad = 0;
        this.bowGunRecoil = 0;
        this.suppressFire = false;
        this.damageSpeedMult = 1.0;
        this.damageListRad = 0;
        this.damageListSign = Math.random() < 0.5 ? -1 : 1;
        this.damageSmokeTimer = 0;
        this.damageFireTimer = 0;
        this.tiltNode.rotationX = 0;
        this.tiltNode.rotationZ = 0;
        this.syncTransform();
        this.rootNode.visible = !this.hiddenByDeepFog;
    }

    /** Posiciona a corveta em trajetória de rastreio ativo em direção ao jogador alvo. */
    public activateHunter(x: number, z: number, targetX: number, targetZ: number): void {
        this.hp = Corvette3D.MAX_HP;
        this.state = 'sailing';
        this.navMode = 'hunter';
        this.hunterReturnMode = 'hunter';
        this.speed = CORVETTE_MAX_SPEED_MPS;
        this.x = x;
        this.z = z;
        this.y = 0;
        this.headingRad = Math.atan2(targetX - x, -(targetZ - z));
        this.sinkDepth = 0;
        this.sinkElapsed = 0;
        this.sinkPitchRad = 0;
        this.sinkTargetListRad = 0;
        this.sinkTargetPitchRad = 0;
        this.sinkBubbleTimer = 0;
        this.sinkSmokeTimer = 0;
        this.fireSalvoCooldown = 3.2;
        this.gunRelYawRad = 0;
        this.bowGunRecoil = 0;
        this.suppressFire = false;
        this.damageSpeedMult = 1.0;
        this.damageListRad = 0;
        this.damageListSign = Math.random() < 0.5 ? -1 : 1;
        this.damageSmokeTimer = 0;
        this.damageFireTimer = 0;
        this.tiltNode.rotationX = 0;
        this.tiltNode.rotationZ = 0;
        this.syncTransform();
        this.rootNode.visible = !this.hiddenByDeepFog;
    }

    /** Empurra e desvia a corveta para fora de costas ou da Zona Segura de Lorient. */
    public repelFromObstacle(
        pushedX: number,
        pushedZ: number,
        normalX: number,
        normalZ: number
    ): void {
        this.x = pushedX;
        this.z = pushedZ;
        const awayHeading = Math.atan2(normalX, -normalZ);
        if (this.navMode === 'escort') {
            this.escortHeadingRad = awayHeading;
            this.headingRad = awayHeading;
        } else if (this.navMode === 'pursue' || this.navMode === 'hunter') {
            this.headingRad = awayHeading;
        } else {
            this.orbitCenterX += normalX * 85;
            this.orbitCenterZ += normalZ * 85;
            this.orbitAngle = Math.atan2(this.z - this.orbitCenterZ, this.x - this.orbitCenterX);
        }
        this.syncTransform();
    }

    /** Retira a corveta de cena quando deixa o setor. */
    public deactivate(): void {
        this.state = 'sunk';
        this.rootNode.visible = false;
        for (let i = 0; i < this.shellPool.length; i++) {
            this.shellPool[i].active = false;
            this.shellPool[i].node.visible = false;
        }
    }

    public triggerReplicaSinking(wx: number, wz: number): void {
        if (this.state === 'sinking' || this.state === 'sunk') return;
        this.state = 'sinking';
        this.hp = 0;
        this.speed = clamp(Math.hypot(this.replicaVx, this.replicaVz), 0, CORVETTE_MAX_SPEED_MPS);
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const localZ = -sinH * (wx - this.x) + cosH * (wz - this.z);
        this.sinkDepth = 0;
        this.sinkElapsed = 0;
        this.sinkPitchRad = this.tiltNode.rotationX;
        this.sinkTargetListRad = this.damageListSign * Phaser.Math.DegToRad(62);
        this.sinkTargetPitchRad = (localZ < 0 ? -1 : 1) * Phaser.Math.DegToRad(22);
        this.sinkBubbleTimer = 0;
        this.sinkSmokeTimer = 0;
        this.replicaVx = 0;
        this.replicaVz = 0;
        this.rootNode.visible = this.shouldRenderMesh();
        if (!this.hiddenByDeepFog) {
            this.fx.surfaceExplosion(wx, wz, 1.3);
        }
    }

    public applyReplicaState(
        active: boolean,
        state: ShipState,
        x: number,
        z: number,
        headingRad: number,
        hp: number
    ): void {
        if (!active) {
            if (this.state === 'sinking') return;
            this.state = 'sunk';
            this.hp = 0;
            this.replicaHasTarget = false;
            this.replicaVx = 0;
            this.replicaVz = 0;
            this.rootNode.visible = false;
            return;
        }
        if (state === 'sinking') {
            this.triggerReplicaSinking(x, z);
            return;
        }
        const shouldSnap =
            !this.replicaHasTarget ||
            this.state === 'sunk' ||
            this.state === 'sinking' ||
            Math.hypot(x - this.x, z - this.z) > 80;
        this.state = state;
        this.hp = hp;
        if (shouldSnap) {
            this.sinkDepth = 0;
            this.sinkElapsed = 0;
            this.sinkPitchRad = 0;
            this.sinkTargetListRad = 0;
            this.sinkTargetPitchRad = 0;
            this.y = 0;
            this.tiltNode.rotationX = 0;
            this.tiltNode.rotationZ = 0;
            this.x = x;
            this.z = z;
            this.headingRad = headingRad;
            this.replicaVx = 0;
            this.replicaVz = 0;
            this.rootNode.setPosition(x, 0, z);
            this.rootNode.rotationY = -headingRad;
        } else {
            const dtSnap = clamp(this.replicaSinceSnapSec, 0.08, 0.6);
            this.replicaVx = (x - this.replicaTargetX) / dtSnap;
            this.replicaVz = (z - this.replicaTargetZ) / dtSnap;
        }
        this.replicaTargetX = x;
        this.replicaTargetZ = z;
        this.replicaTargetHeadingRad = headingRad;
        this.replicaSinceSnapSec = 0;
        this.replicaHasTarget = true;
        this.rootNode.visible = this.shouldRenderMesh();
    }

    private shouldRenderMesh(): boolean {
        return (
            !this.hiddenByDeepFog &&
            this.state !== 'sunk' &&
            this.visibilityTier !== TargetVisibilityState.HIDDEN
        );
    }

    public setVisibilityTier(tier: TargetVisibilityState): void {
        this.visibilityTier = tier;
        this.rootNode.visible = this.shouldRenderMesh();
    }

    public setHiddenInDeep(hidden: boolean): void {
        this.hiddenByDeepFog = hidden;
        this.rootNode.visible = this.shouldRenderMesh();
        for (let i = 0; i < this.shellPool.length; i++) {
            if (this.shellPool[i].active) {
                this.shellPool[i].node.visible = !hidden;
            }
        }
    }

    public getVelocityXZ(): { vx: number; vz: number } {
        const activeSpeed =
            this.state === 'sinking' || this.state === 'sunk'
                ? 0
                : this.speed * this.damageSpeedMult;
        return {
            vx: Math.sin(this.headingRad) * activeSpeed,
            vz: -Math.cos(this.headingRad) * activeSpeed
        };
    }

    public update(
        dt: number,
        timeSec: number,
        sub: CorvetteTargetContext,
        aiDetectionMult: number,
        onShellImpact?: (impactX: number, impactZ: number) => void
    ): void {
        // Projéteis já disparados continuam o voo balístico até tocar o mar/casco
        this.updatePooledShells(dt, onShellImpact);

        if (this.state === 'sunk') {
            return;
        }

        if (this.state === 'sinking') {
            const distCam = Math.hypot(
                this.x - this.world.cameraEye.x,
                this.z - this.world.cameraEye.z
            );
            this.stepSinkingAnimation(dt, distCam);
            return;
        }

        this.advanceMovement(dt, sub, aiDetectionMult);

        const distCam = Math.hypot(
            this.x - this.world.cameraEye.x,
            this.z - this.world.cameraEye.z
        );

        if (distCam <= 1100) {
            this.y = this.world.getWaveHeightAt(this.x, this.z) * 0.42;
            this.tiltNode.rotationZ = Math.sin(timeSec * 1.45) * 0.04 + this.damageListRad;
            this.tiltNode.rotationX = Math.cos(timeSec * 1.1) * 0.02;
        } else {
            this.y = 0;
            this.tiltNode.rotationZ = this.damageListRad;
            this.tiltNode.rotationX = 0;
        }
        this.syncTransform();

        if (this.shouldRenderMesh() && distCam <= 3400) {
            this.emitWakeAndFunnelSmoke(dt, distCam);
            this.emitDamageEffects(dt, distCam);
        }

        this.updateBowGunAndSalvos(dt, sub, aiDetectionMult);
    }

    private updateBowGunAndSalvos(
        dt: number,
        sub: CorvetteTargetContext,
        aiDetectionMult: number
    ): void {
        if (this.bowGunRecoil > 0) {
            this.bowGunRecoil = Math.max(0, this.bowGunRecoil - 3.6 * dt);
        }
        this.bowGunBarrel.z = -2.45 + this.bowGunRecoil * 0.72;

        this.fireSalvoCooldown = Math.max(0, this.fireSalvoCooldown - dt);

        const dist = Math.hypot(sub.x - this.x, sub.z - this.z);
        // Engaja o submarino detectado na superfície (0m) dentro de até 500m
        const effectiveDetectRange = Math.min(
            Corvette3D.GUN_ENGAGE_RANGE_M,
            Corvette3D.GUN_ENGAGE_RANGE_M * Math.max(0.82, aiDetectionMult)
        );
        const targetDetectedOnSurface =
            !this.suppressFire &&
            sub.depthState === 'SURFACE' &&
            dist <= effectiveDetectRange;

        let desiredRelYaw = 0;
        let inFiringArc = false;
        let leadTargetX = sub.x;
        let leadTargetZ = sub.z;

        if (targetDetectedOnSurface) {
            const mount = this.localToWorld(
                0,
                Corvette3D.BOW_GUN_LOCAL_Y,
                Corvette3D.BOW_GUN_LOCAL_Z
            );
            const estFlight = dist / Corvette3D.SHELL_HORIZ_SPEED;
            // Leve predição parcial (65%) para recompensar guinadas evasivas do jogador
            leadTargetX = sub.x + sub.vx * estFlight * 0.65;
            leadTargetZ = sub.z + sub.vz * estFlight * 0.65;

            const worldBrg = Math.atan2(leadTargetX - mount.x, -(leadTargetZ - mount.z));
            const rawRel = Phaser.Math.Angle.Wrap(worldBrg - this.headingRad);
            inFiringArc = Math.abs(rawRel) <= Corvette3D.GUN_MAX_ARC_RAD;
            desiredRelYaw = Phaser.Math.Clamp(
                rawRel,
                -Corvette3D.GUN_MAX_ARC_RAD,
                Corvette3D.GUN_MAX_ARC_RAD
            );
        }

        const yawDiff = Phaser.Math.Angle.Wrap(desiredRelYaw - this.gunRelYawRad);
        const maxStep = Corvette3D.GUN_SLEW_RATE_RAD * dt;
        if (Math.abs(yawDiff) <= maxStep) {
            this.gunRelYawRad = desiredRelYaw;
        } else {
            this.gunRelYawRad = Phaser.Math.Angle.Wrap(
                this.gunRelYawRad + Math.sign(yawDiff) * maxStep
            );
        }
        this.bowGunPivot.rotationY = -this.gunRelYawRad;

        if (
            targetDetectedOnSurface &&
            inFiringArc &&
            Math.abs(yawDiff) <= Phaser.Math.DegToRad(9.5) &&
            this.fireSalvoCooldown <= 0
        ) {
            const cvCfg = BALANCE_CONFIG.encounters.corvette;
            this.fireSalvoCooldown = Math.max(
                1.8,
                rnd(cvCfg.salvoCooldownMinSec, cvCfg.salvoCooldownMaxSec) * this.gunReloadMult
            );
            this.fireBowGunSalvo(leadTargetX, leadTargetZ, dist);
        }
    }

    private emitMuzzleEffects(
        muzzleX: number,
        muzzleY: number,
        muzzleZ: number,
        dirX: number,
        dirZ: number
    ): void {
        if (this.hiddenByDeepFog) return;
        for (let i = 0; i < 4; i++) {
            this.muzzleFireSpawn.x = muzzleX + dirX * rnd(0, 0.55);
            this.muzzleFireSpawn.y = muzzleY + rnd(-0.08, 0.16);
            this.muzzleFireSpawn.z = muzzleZ + dirZ * rnd(0, 0.55);
            this.muzzleFireSpawn.vx = dirX * rnd(4.5, 9.0);
            this.muzzleFireSpawn.vy = rnd(0.5, 1.9);
            this.muzzleFireSpawn.vz = dirZ * rnd(4.5, 9.0);
            this.muzzleFireSpawn.s0 = 0.85;
            this.muzzleFireSpawn.s1 = 2.3;
            this.muzzleFireSpawn.life = rnd(0.20, 0.32);
            this.fx.spawn('fire', this.muzzleFireSpawn);
        }
        for (let i = 0; i < 6; i++) {
            this.muzzleSmokeSpawn.x = muzzleX + dirX * 0.3;
            this.muzzleSmokeSpawn.y = muzzleY + 0.1;
            this.muzzleSmokeSpawn.z = muzzleZ + dirZ * 0.3;
            this.muzzleSmokeSpawn.vx = dirX * rnd(3.5, 7.5) + rnd(-1.4, 1.4);
            this.muzzleSmokeSpawn.vy = rnd(0.6, 2.0);
            this.muzzleSmokeSpawn.vz = dirZ * rnd(3.5, 7.5) + rnd(-1.4, 1.4);
            this.muzzleSmokeSpawn.s0 = 0.65;
            this.muzzleSmokeSpawn.s1 = 3.0;
            this.muzzleSmokeSpawn.a0 = 0.72;
            this.muzzleSmokeSpawn.life = rnd(0.7, 1.1);
            this.fx.spawn('smoke', this.muzzleSmokeSpawn);
        }
    }

    private fireBowGunSalvo(aimX: number, aimZ: number, distToTarget: number): void {
        this.bowGunRecoil = 1.0;

        const worldGunYaw = this.headingRad + this.gunRelYawRad;
        const dirX = Math.sin(worldGunYaw);
        const dirZ = -Math.cos(worldGunYaw);
        const mount = this.localToWorld(
            0,
            Corvette3D.BOW_GUN_LOCAL_Y + 0.55,
            Corvette3D.BOW_GUN_LOCAL_Z
        );
        const barrelLenWorld = 4.6 * Corvette3D.SCALE_Z;
        const muzzleX = mount.x + dirX * barrelLenWorld;
        const muzzleY = mount.y + 0.15 * Corvette3D.SCALE_Y;
        const muzzleZ = mount.z + dirZ * barrelLenWorld;

        this.emitMuzzleEffects(muzzleX, muzzleY, muzzleZ, dirX, dirZ);

        // Curva de precisão: 60% a <=300m, escalonada entre 300m e 500m
        const cvCfg = BALANCE_CONFIG.encounters.corvette;
        const hitChance = computeCorvetteHitChance(distToTarget);
        let targetX: number;
        let targetZ: number;
        if (Math.random() < hitChance) {
            targetX = aimX + rnd(-cvCfg.hitScatterM, cvCfg.hitScatterM);
            targetZ = aimZ + rnd(-cvCfg.hitScatterM, cvCfg.hitScatterM);
        } else {
            const ang = Math.random() * Math.PI * 2;
            const farT = clamp(
                (distToTarget - cvCfg.accuracyCloseRangeM) /
                    Math.max(1, cvCfg.gunEngageRangeM - cvCfg.accuracyCloseRangeM),
                0,
                1
            );
            const r = rnd(cvCfg.missMinOffsetM, cvCfg.missMaxOffsetM) * (1 + 0.35 * farT);
            targetX = aimX + Math.cos(ang) * r;
            targetZ = aimZ + Math.sin(ang) * r;
        }

        let slot = this.shellPool[0];
        for (let i = 0; i < this.shellPool.length; i++) {
            if (!this.shellPool[i].active) {
                slot = this.shellPool[i];
                break;
            }
        }

        const flightDist = Math.hypot(targetX - muzzleX, targetZ - muzzleZ);
        slot.active = true;
        slot.visualOnly = false;
        slot.age = 0;
        slot.flightTime = Math.max(0.45, flightDist / Corvette3D.SHELL_HORIZ_SPEED);
        slot.x0 = muzzleX;
        slot.y0 = muzzleY;
        slot.z0 = muzzleZ;
        slot.x1 = targetX;
        slot.z1 = targetZ;
        slot.apexH = 1.25 + flightDist * 0.025;
        slot.trailTimer = 0;

        slot.node.setPosition(muzzleX, muzzleY, muzzleZ);
        slot.node.visible = !this.hiddenByDeepFog;
        this.onGunFire?.(muzzleX, muzzleZ);
        this.onShellFired?.(
            muzzleX,
            muzzleY,
            muzzleZ,
            Math.atan2(targetX - muzzleX, -(targetZ - muzzleZ)),
            flightDist
        );
    }

    /** Spawna um projétil visual de canhão de corveta (sem dano local) no cliente réplica. */
    public spawnVisualShell(
        muzzleX: number,
        muzzleY: number,
        muzzleZ: number,
        bearingRad: number,
        flightDist: number
    ): void {
        let slot = this.shellPool[0];
        for (let i = 0; i < this.shellPool.length; i++) {
            if (!this.shellPool[i].active) {
                slot = this.shellPool[i];
                break;
            }
        }
        const safeDist = Math.max(10, flightDist);
        const targetX = muzzleX + Math.sin(bearingRad) * safeDist;
        const targetZ = muzzleZ - Math.cos(bearingRad) * safeDist;
        slot.active = true;
        slot.visualOnly = true;
        slot.age = 0;
        slot.flightTime = Math.max(0.45, safeDist / Corvette3D.SHELL_HORIZ_SPEED);
        slot.x0 = muzzleX;
        slot.y0 = muzzleY;
        slot.z0 = muzzleZ;
        slot.x1 = targetX;
        slot.z1 = targetZ;
        slot.apexH = 1.25 + safeDist * 0.025;
        slot.trailTimer = 0;
        slot.node.setPosition(muzzleX, muzzleY, muzzleZ);
        slot.node.visible = !this.hiddenByDeepFog;
        this.emitMuzzleEffects(muzzleX, muzzleY, muzzleZ, Math.sin(bearingRad), -Math.cos(bearingRad));
    }

    public updateVisualShells(dt: number): void {
        this.updatePooledShells(dt);
        if (this.state === 'sinking') {
            const distCam = Math.hypot(
                this.x - this.world.cameraEye.x,
                this.z - this.world.cameraEye.z
            );
            this.stepSinkingAnimation(dt, distCam);
            return;
        }
        if (!this.replicaHasTarget || this.state === 'sunk') return;
        this.replicaSinceSnapSec += dt;
        const ext = Math.min(this.replicaSinceSnapSec, 0.30);
        const goalX = this.replicaTargetX + this.replicaVx * ext;
        const goalZ = this.replicaTargetZ + this.replicaVz * ext;
        const alpha = 1 - Math.exp(-7.5 * dt);
        this.x = linear(this.x, goalX, alpha);
        this.z = linear(this.z, goalZ, alpha);
        this.headingRad = angleWrap(
            this.headingRad +
                shortestAngleBetween(this.headingRad, this.replicaTargetHeadingRad) * alpha
        );
        this.rootNode.setPosition(this.x, 0, this.z);
        this.rootNode.rotationY = -this.headingRad;
        this.rootNode.visible = this.shouldRenderMesh();
        if (this.shouldRenderMesh()) {
            const distCam = Math.hypot(
                this.x - this.world.cameraEye.x,
                this.z - this.world.cameraEye.z
            );
            if (distCam < 2400) {
                this.emitWakeAndFunnelSmoke(dt, distCam);
            }
        }
    }

    private updatePooledShells(
        dt: number,
        onShellImpact?: (impactX: number, impactZ: number) => void
    ): void {
        const camX = this.world.cameraEye.x;
        const camZ = this.world.cameraEye.z;

        for (let i = 0; i < this.shellPool.length; i++) {
            const s = this.shellPool[i];
            if (!s.active) continue;

            s.age += dt;
            const u = Math.min(1, s.age / s.flightTime);
            const prevU = Math.max(0, (s.age - dt) / s.flightTime);

            const x = Phaser.Math.Linear(s.x0, s.x1, u);
            const z = Phaser.Math.Linear(s.z0, s.z1, u);
            const y = Phaser.Math.Linear(s.y0, 0, u) + 4 * s.apexH * u * (1 - u);

            const px = Phaser.Math.Linear(s.x0, s.x1, prevU);
            const pz = Phaser.Math.Linear(s.z0, s.z1, prevU);
            const py = Phaser.Math.Linear(s.y0, 0, prevU) + 4 * s.apexH * prevU * (1 - prevU);

            const dx = x - px;
            const dy = y - py;
            const dz = z - pz;
            const yaw = Math.atan2(dx, -dz);
            const pitch = Math.atan2(dy, Math.max(0.01, Math.hypot(dx, dz)));

            s.node.setPosition(x, y, z);
            s.node.setRotation(pitch, -yaw, 0);

            s.trailTimer += dt;
            const distCamSq = (x - camX) * (x - camX) + (z - camZ) * (z - camZ);
            if (!this.hiddenByDeepFog && s.trailTimer >= 0.032 && distCamSq <= 750 * 750) {
                s.trailTimer = 0;
                this.shellTrailSpawn.x = x;
                this.shellTrailSpawn.y = y;
                this.shellTrailSpawn.z = z;
                this.fx.spawn('smoke', this.shellTrailSpawn);
            }

            if (u >= 1) {
                s.active = false;
                s.node.visible = false;
                if (s.visualOnly) {
                    if (!this.hiddenByDeepFog) {
                        this.fx.tallWaterSplash(s.x1, s.z1, 0.9);
                    }
                } else {
                    onShellImpact?.(s.x1, s.z1);
                }
            }
        }
    }

    public testTorpedoHit(
        wx: number,
        wy: number,
        wz: number,
        torpedoRadius = 1.4,
        dryRun = false
    ): ShipHitResult {
        const miss: ShipHitResult = {
            hit: false,
            sunkNow: false,
            remainingHp: this.hp,
            maxHp: Corvette3D.MAX_HP,
            shipName: this.name,
            tonnage: this.tonnage
        };
        if (this.state === 'sinking' || this.state === 'sunk') {
            return miss;
        }

        const dx = wx - this.x;
        const dz = wz - this.z;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const lx = cosH * dx + sinH * dz;
        const lz = -sinH * dx + cosH * dz;
        const ly = wy - this.y;

        if (
            Math.abs(lx) > Corvette3D.HALF_BEAM + torpedoRadius + 1.2 ||
            Math.abs(lz) > Corvette3D.HALF_LENGTH + torpedoRadius + 1.0 ||
            ly < -9 * (Corvette3D.SCALE_Y / Corvette3D.BASE_MODEL_SCALE) ||
            ly > 8 * (Corvette3D.SCALE_Y / Corvette3D.BASE_MODEL_SCALE)
        ) {
            return miss;
        }

        if (dryRun) {
            return {
                hit: true,
                sunkNow: false,
                remainingHp: this.hp,
                maxHp: Corvette3D.MAX_HP,
                shipName: this.name,
                tonnage: this.tonnage
            };
        }

        return this.applyHit(wx, wz, TORPEDO_DAMAGE, 1.3);
    }

    public testShellHit(wx: number, wz: number, blastRadius = 4.2, dryRun = false): ShipHitResult {
        const miss: ShipHitResult = {
            hit: false,
            sunkNow: false,
            remainingHp: this.hp,
            maxHp: Corvette3D.MAX_HP,
            shipName: this.name,
            tonnage: this.tonnage
        };
        if (this.state === 'sinking' || this.state === 'sunk') {
            return miss;
        }

        const dx = wx - this.x;
        const dz = wz - this.z;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const lx = cosH * dx + sinH * dz;
        const lz = -sinH * dx + cosH * dz;

        if (
            Math.abs(lx) > Corvette3D.HALF_BEAM + blastRadius + 3.5 ||
            Math.abs(lz) > Corvette3D.HALF_LENGTH + blastRadius + 2.0
        ) {
            return miss;
        }

        if (dryRun) {
            return {
                hit: true,
                sunkNow: false,
                remainingHp: this.hp,
                maxHp: Corvette3D.MAX_HP,
                shipName: this.name,
                tonnage: this.tonnage
            };
        }

        return this.applyHit(wx, wz, SHELL_88_DAMAGE, 0.65);
    }

    public applyNetDamage(weapon: number, wx: number, wz: number): ShipHitResult {
        if (!this.isAlive) {
            return {
                hit: false,
                sunkNow: false,
                remainingHp: this.hp,
                maxHp: Corvette3D.MAX_HP,
                shipName: this.name,
                tonnage: this.tonnage
            };
        }
        return this.applyHit(
            wx,
            wz,
            weapon === 0 ? TORPEDO_DAMAGE : SHELL_88_DAMAGE,
            weapon === 0 ? 1.3 : 0.65
        );
    }

    private applyHit(wx: number, wz: number, dmg: number, blast: number): ShipHitResult {
        this.hp = Math.max(0, this.hp - dmg);
        if (!this.hiddenByDeepFog) {
            this.fx.surfaceExplosion(wx, wz, blast);
        }
        let sunkNow = false;
        if (this.hp <= 0) {
            this.state = 'sinking';
            sunkNow = true;
            const sinH = Math.sin(this.headingRad);
            const cosH = Math.cos(this.headingRad);
            const localZ = -sinH * (wx - this.x) + cosH * (wz - this.z);
            this.sinkElapsed = 0;
            this.sinkDepth = 0;
            this.sinkPitchRad = this.tiltNode.rotationX;
            this.sinkTargetListRad = this.damageListSign * Phaser.Math.DegToRad(62);
            this.sinkTargetPitchRad = (localZ < 0 ? -1 : 1) * Phaser.Math.DegToRad(22);
            this.sinkBubbleTimer = 0;
            this.sinkSmokeTimer = 0;
            if (!this.hiddenByDeepFog) {
                const center = this.localToWorld(0, 4.2, 0);
                for (let i = 0; i < 4; i++) {
                    this.deathFireSpawn.x = center.x + rnd(-2.5, 2.5);
                    this.deathFireSpawn.y = center.y + rnd(0, 1.8);
                    this.deathFireSpawn.z = center.z + rnd(-4.0, 4.0);
                    this.deathFireSpawn.vx = rnd(-3.5, 3.5);
                    this.deathFireSpawn.vy = rnd(3.2, 6.5);
                    this.deathFireSpawn.vz = rnd(-3.5, 3.5);
                    this.fx.spawn('fire', this.deathFireSpawn);
                }
                for (let i = 0; i < 5; i++) {
                    this.deathDebrisSpawn.x = center.x + rnd(-2.0, 2.0);
                    this.deathDebrisSpawn.y = center.y + rnd(0.2, 2.0);
                    this.deathDebrisSpawn.z = center.z + rnd(-3.5, 3.5);
                    this.deathDebrisSpawn.vx = rnd(-6.5, 6.5);
                    this.deathDebrisSpawn.vy = rnd(5.0, 10.5);
                    this.deathDebrisSpawn.vz = rnd(-6.5, 6.5);
                    this.fx.spawn('debris', this.deathDebrisSpawn);
                }
                for (let i = 0; i < 3; i++) {
                    this.deathSmokeSpawn.x = center.x + rnd(-2.2, 2.2);
                    this.deathSmokeSpawn.y = center.y + rnd(0.5, 2.2);
                    this.deathSmokeSpawn.z = center.z + rnd(-3.0, 3.0);
                    this.fx.spawn('smoke', this.deathSmokeSpawn);
                }
            }
        } else {
            this.state = 'damaged';
            const hpRatio = this.hp / Corvette3D.MAX_HP;
            if (hpRatio < 0.35) {
                this.damageSpeedMult = 0.58;
                this.damageListRad = this.damageListSign * 0.16;
            } else if (hpRatio < 0.70) {
                this.damageSpeedMult = 0.80;
            }
        }
        return {
            hit: true,
            sunkNow,
            remainingHp: this.hp,
            maxHp: Corvette3D.MAX_HP,
            shipName: this.name,
            tonnage: this.tonnage
        };
    }

    public setEscalationProfile(reloadMult: number, chaseRangeM: number): void {
        this.gunReloadMult = Math.max(0.45, reloadMult);
        this.escortChaseRangeM = Math.max(400, chaseRangeM);
    }

    private advanceMovement(dt: number, sub: CorvetteTargetContext, aiDetectionMult: number): void {
        const cvCfg = BALANCE_CONFIG.encounters.corvette;
        const distToSub = Math.hypot(sub.x - this.x, sub.z - this.z);
        const effectiveChaseRange =
            Math.max(this.escortChaseRangeM, cvCfg.gunEngageRangeM) *
            Math.max(0.82, aiDetectionMult);

        if (
            !this.suppressFire &&
            sub.depthState === 'SURFACE' &&
            distToSub <= effectiveChaseRange
        ) {
            this.navMode = 'pursue';
            this.speed = CORVETTE_MAX_SPEED_MPS;
            const bearingToSub = Math.atan2(sub.x - this.x, -(sub.z - this.z));
            const desiredHeading =
                distToSub > cvCfg.pursuitStandoffM
                    ? bearingToSub
                    : angleWrap(bearingToSub + this.orbitDir * 0.95);
            const diff = shortestAngleBetween(this.headingRad, desiredHeading);
            const maxTurn = cvCfg.pursuitTurnRateRad * dt;
            this.headingRad = angleWrap(this.headingRad + clamp(diff, -maxTurn, maxTurn));
            this.x += Math.sin(this.headingRad) * this.speed * this.damageSpeedMult * dt;
            this.z += -Math.cos(this.headingRad) * this.speed * this.damageSpeedMult * dt;
            return;
        }

        if (this.navMode === 'pursue') {
            if (this.hunterReturnMode === 'hunter') {
                this.navMode = 'hunter';
            } else {
                this.navMode = 'orbit';
                this.orbitCenterX = this.x;
                this.orbitCenterZ = this.z;
                this.orbitAngle = Math.atan2(this.z - this.orbitCenterZ, this.x - this.orbitCenterX);
            }
        }

        if (this.navMode === 'hunter') {
            this.speed = CORVETTE_MAX_SPEED_MPS;
            const bearingToSub = Math.atan2(sub.x - this.x, -(sub.z - this.z));
            const diff = shortestAngleBetween(this.headingRad, bearingToSub);
            const maxTurn = cvCfg.pursuitTurnRateRad * 0.65 * dt;
            this.headingRad = angleWrap(this.headingRad + clamp(diff, -maxTurn, maxTurn));
            this.x += Math.sin(this.headingRad) * this.speed * this.damageSpeedMult * dt;
            this.z += -Math.cos(this.headingRad) * this.speed * this.damageSpeedMult * dt;
            return;
        }

        if (this.navMode === 'escort') {
            this.escortSweepPhase += dt * 0.42;
            const desiredHeading = Phaser.Math.Angle.Wrap(
                this.escortHeadingRad + Math.sin(this.escortSweepPhase) * 0.28
            );
            const diff = Phaser.Math.Angle.Wrap(desiredHeading - this.headingRad);
            this.headingRad = Phaser.Math.Angle.Wrap(
                this.headingRad + Phaser.Math.Clamp(diff, -0.55 * dt, 0.55 * dt)
            );
            this.x += Math.sin(this.headingRad) * this.speed * this.damageSpeedMult * dt;
            this.z += -Math.cos(this.headingRad) * this.speed * this.damageSpeedMult * dt;
            return;
        }
        this.updateOrbit(dt);
    }

    private updateOrbit(dt: number): void {
        if (dt > 0) {
            const angSpd =
                ((this.speed * this.damageSpeedMult) / this.orbitRadius) * this.orbitDir;
            this.orbitAngle += angSpd * dt;
        }
        this.x = this.orbitCenterX + Math.cos(this.orbitAngle) * this.orbitRadius;
        this.z = this.orbitCenterZ + Math.sin(this.orbitAngle) * this.orbitRadius;

        const tx = -Math.sin(this.orbitAngle) * this.orbitDir;
        const tz = Math.cos(this.orbitAngle) * this.orbitDir;
        this.headingRad = Math.atan2(tx, -tz);
    }

    private stepSinkingAnimation(dt: number, distCam: number): void {
        this.sinkElapsed += dt;
        const t = clamp(this.sinkElapsed / CORVETTE_SINK_DURATION_SEC, 0, 1);
        this.speed = linear(this.speed, 0, 1 - Math.exp(-1.1 * dt));
        if (this.speed > 0.01) {
            this.x += Math.sin(this.headingRad) * this.speed * dt;
            this.z += -Math.cos(this.headingRad) * this.speed * dt;
        }

        this.sinkDepth += (0.85 + 2.25 * t) * dt;
        this.y = -this.sinkDepth;
        this.tiltNode.rotationZ = linear(
            this.tiltNode.rotationZ,
            this.sinkTargetListRad,
            1 - Math.exp(-0.95 * dt)
        );
        this.sinkPitchRad = linear(
            this.sinkPitchRad,
            this.sinkTargetPitchRad,
            1 - Math.exp(-0.75 * dt)
        );
        this.tiltNode.rotationX = this.sinkPitchRad;

        if (!this.hiddenByDeepFog && distCam <= 2400) {
            this.sinkBubbleTimer += dt;
            if (this.sinkBubbleTimer >= 0.08) {
                this.sinkBubbleTimer = 0;
                const p = this.localToWorld(rnd(-3.5, 3.5), rnd(-1, 2), rnd(-24, 24));
                if (p.y < 0.2) {
                    this.sinkBubbleSpawn.x = p.x;
                    this.sinkBubbleSpawn.y = p.y;
                    this.sinkBubbleSpawn.z = p.z;
                    this.sinkBubbleSpawn.vy = rnd(1.5, 3.0);
                    this.sinkBubbleSpawn.life = rnd(1.4, 2.3);
                    this.fx.spawn('bubble', this.sinkBubbleSpawn);
                }
                if (this.sinkDepth < 8) {
                    this.sinkFoamSpawn.x = p.x;
                    this.sinkFoamSpawn.z = p.z;
                    this.sinkFoamSpawn.vx = rnd(-0.9, 0.9);
                    this.sinkFoamSpawn.vz = rnd(-0.9, 0.9);
                    this.fx.spawn('foam', this.sinkFoamSpawn);
                }
            }
            if (this.sinkDepth < 6) {
                this.sinkSmokeTimer += dt;
                if (this.sinkSmokeTimer >= 0.16) {
                    this.sinkSmokeTimer = 0;
                    const s = this.localToWorld(rnd(-1.5, 1.5), 7.5, rnd(-4, 4));
                    if (s.y > 0) {
                        this.sinkSmokeSpawn.x = s.x;
                        this.sinkSmokeSpawn.y = s.y;
                        this.sinkSmokeSpawn.z = s.z;
                        this.fx.spawn('smoke', this.sinkSmokeSpawn);
                    }
                }
            }
        }

        this.syncTransform();
        this.rootNode.visible = this.shouldRenderMesh();

        if (this.sinkElapsed >= CORVETTE_SINK_DURATION_SEC) {
            this.state = 'sunk';
            this.rootNode.visible = false;
        }
    }

    private syncTransform(): void {
        this.rootNode.setPosition(this.x, this.y, this.z);
        this.rootNode.rotationY = -this.headingRad;
    }

    private emitWakeAndFunnelSmoke(dt: number, distCam: number): void {
        if (distCam <= 650) {
            this.wakeTimer += dt;
            if (this.wakeTimer >= 0.12) {
                this.wakeTimer = 0;
                const stern = this.localToWorld(0, 0, 31.2);
                this.fx.spawn('foam', {
                    x: stern.x,
                    y: 0,
                    z: stern.z,
                    life: 2.6,
                    s0: 0.9,
                    s1: 2.8,
                    a0: 0.54
                });
            }
        }

        // Fumaça leve e contínua saindo da chaminé central única da Classe Flower
        const isDistant = distCam > 650;
        this.smokeTimer += dt;
        if (this.smokeTimer >= (isDistant ? 0.68 : 0.30)) {
            this.smokeTimer = 0;
            const stack = this.localToWorld(0, 11.2, 2.8);
            this.fx.spawn('smoke', {
                x: stack.x,
                y: stack.y,
                z: stack.z,
                vx: rnd(-0.4, 0.4),
                vy: isDistant ? rnd(3.4, 5.2) : rnd(2.1, 3.4),
                vz: rnd(-0.4, 0.4),
                life: isDistant ? rnd(5.0, 7.0) : rnd(2.8, 4.2),
                s0: isDistant ? 1.25 : 0.62,
                s1: isDistant ? 6.0 : 2.9,
                a0: isDistant ? 0.42 : 0.34,
                fadeIn: 0.08,
                color: 0x3b444d
            });
        }
    }

    private emitDamageEffects(dt: number, distCam: number): void {
        if (!this.isAlive || distCam > 2400) return;
        const hpRatio = this.hp / Corvette3D.MAX_HP;
        if (hpRatio >= 0.70) return;

        const isCritical = hpRatio < 0.35;
        this.damageSmokeTimer -= dt;
        if (this.damageSmokeTimer <= 0) {
            this.damageSmokeTimer = isCritical ? 0.13 : 0.20;
            const origin = this.localToWorld(0, 9.5, 2.5);
            this.damageSmokeSpawn.x = origin.x + rnd(-0.6, 0.6);
            this.damageSmokeSpawn.y = origin.y;
            this.damageSmokeSpawn.z = origin.z + rnd(-0.6, 0.6);
            this.damageSmokeSpawn.s0 = isCritical ? 1.25 : 0.95;
            this.damageSmokeSpawn.s1 = isCritical ? 5.6 : 4.2;
            this.damageSmokeSpawn.a0 = isCritical ? 0.72 : 0.54;
            this.fx.spawn('smoke', this.damageSmokeSpawn);
        }

        if (isCritical) {
            this.damageFireTimer -= dt;
            if (this.damageFireTimer <= 0) {
                this.damageFireTimer = 0.18;
                const fireOrigin = this.localToWorld(rnd(-1.8, 1.8), 6.2, rnd(-5.0, 4.0));
                this.damageFireSpawn.x = fireOrigin.x;
                this.damageFireSpawn.y = fireOrigin.y;
                this.damageFireSpawn.z = fireOrigin.z;
                this.fx.spawn('fire', this.damageFireSpawn);
            }
        }
    }

    private registerGeometries(): void {
        const w = this.world;
        if (w.hasGeometry('corvette-hull')) {
            return;
        }

        // Casco compacto estilo baleeiro da Classe Flower (proa afilada alta, popa mais baixa)
        w.registerGeometry(
            'corvette-hull',
            buildEllipticalHullZ(
                [
                    [-32.8, 0.14, 3.5, 1.8],
                    [-25.5, 3.2, 3.5, 1.4],
                    [-12.0, 5.1, 3.3, 1.0],
                    [-2.0, 5.2, 3.1, 0.85],
                    [15.0, 4.7, 2.75, 0.7],
                    [27.0, 3.1, 2.45, 0.75],
                    [31.6, 0.95, 2.1, 0.9]
                ],
                12
            )
        );
        w.registerGeometry(
            'corvette-keel',
            buildEllipticalHullZ(
                [
                    [-30.0, 0.35, 1.6, -1.5],
                    [-16.0, 4.1, 2.1, -1.7],
                    [14.0, 4.0, 2.0, -1.65],
                    [28.5, 1.1, 1.5, -1.4]
                ],
                10
            )
        );

        // Proa elevada característica (Forecastle) cobrindo quase metade do comprimento (-32.4 até -2.0)
        w.registerGeometry(
            'corvette-forecastle',
            buildConvexExtrudeY(
                [
                    [0, -32.6],
                    [2.4, -27.5],
                    [4.2, -19.5],
                    [5.0, -10.5],
                    [5.05, -2.0],
                    [-5.05, -2.0],
                    [-5.0, -10.5],
                    [-4.2, -19.5],
                    [-2.4, -27.5]
                ],
                3.05,
                5.25
            )
        );

        // Convés de popa rebaixado (Quarterdeck, -2.0 até +31.2)
        w.registerGeometry(
            'corvette-aft-deck',
            buildConvexExtrudeY(
                [
                    [4.85, -2.0],
                    [4.55, 13.0],
                    [3.25, 25.5],
                    [1.3, 30.8],
                    [-1.3, 30.8],
                    [-3.25, 25.5],
                    [-4.55, 13.0],
                    [-4.85, -2.0]
                ],
                2.55,
                3.42
            )
        );

        w.registerGeometry('corvette-box', buildBox(1, 1, 1));
        w.registerGeometry('corvette-cyl', buildCylinderY(1, 1, 1, 8));
        w.registerGeometry('corvette-cone', buildCylinderY(0.45, 1, 1, 8));
        w.registerGeometry(
            'corvette-shell',
            buildEllipticalHullZ(
                [
                    [-2.2, 0.08, 0.08],
                    [-0.6, 0.52, 0.52],
                    [2.4, 0.44, 0.44]
                ],
                8
            )
        );
    }

    private assembleFlowerCorvette(): void {
        // Paleta Western Approaches (azul-acinzentado claro britânico + convés cinza-ardósia)
        const hull = new Node3D('corvette-hull', 0x5c7080);
        const keel = new Node3D('corvette-keel', 0x5b2824);
        keel.maxDrawDist = 520;
        const forecastle = new Node3D('corvette-forecastle', 0x677b8b);
        const forecastleDeckTop = new Node3D('corvette-box', 0x3b4752)
            .setPosition(0, 5.28, -15.2)
            .setScale(7.4, 0.12, 24.0);
        forecastleDeckTop.maxDrawDist = 560;
        const aftDeck = new Node3D('corvette-aft-deck', 0x394550);

        // Ponte de comando angular compacta no centro-frente (logo à frente do degrau do forecastle)
        const bridgeLower = new Node3D('corvette-box', 0x768a99)
            .setPosition(0, 6.35, -5.4)
            .setScale(6.0, 2.25, 6.0);
        const bridgeUpper = new Node3D('corvette-box', 0x869aa8)
            .setPosition(0, 8.1, -5.8)
            .setScale(7.1, 1.4, 4.2);
        const bridgeFrontWedge = new Node3D('corvette-box', 0x7e92a1)
            .setPosition(0, 8.05, -8.1)
            .setScale(4.6, 1.32, 1.2);
        const bridgeWindows = new Node3D('corvette-box', 0x1b242c)
            .setPosition(0, 7.1, -8.45)
            .setScale(4.8, 0.55, 0.18);
        bridgeWindows.maxDrawDist = 480;
        const radarLantern = new Node3D('corvette-cyl', 0x9eb2c0)
            .setPosition(0, 9.25, -5.4)
            .setScale(0.75, 1.05, 0.75);
        radarLantern.maxDrawDist = 480;

        // Mastro simples entre a ponte e a chaminé
        const mast = new Node3D('corvette-cyl', 0x3b4752)
            .setPosition(0, 10.7, -1.3)
            .setScale(0.25, 11.4, 0.25);
        mast.maxDrawDist = 660;
        const mastYard = new Node3D('corvette-box', 0x3b4752)
            .setPosition(0, 14.0, -1.3)
            .setScale(5.2, 0.18, 0.18);
        mastYard.maxDrawDist = 480;

        // Chaminé central única característica da Classe Flower
        const funnelCasing = new Node3D('corvette-box', 0x627584)
            .setPosition(0, 4.35, 3.6)
            .setScale(4.6, 1.9, 10.5);
        const funnel = new Node3D('corvette-cyl', 0x718594)
            .setPosition(0, 7.6, 2.8)
            .setScale(1.42, 6.2, 1.88);
        const funnelCap = new Node3D('corvette-cyl', 0x1e242a)
            .setPosition(0, 10.75, 2.8)
            .setScale(1.45, 0.9, 1.92);

        // Plataforma circular elevada na proa ("bandstand") + canhão naval 4" giratório dedicado
        const gunBandstand = new Node3D('corvette-cyl', 0x526473)
            .setPosition(0, 5.66, Corvette3D.BOW_GUN_LOCAL_Z)
            .setScale(2.15, 0.84, 2.15);

        this.bowGunPivot = new Node3D(null).setPosition(
            0,
            Corvette3D.BOW_GUN_LOCAL_Y,
            Corvette3D.BOW_GUN_LOCAL_Z
        );
        const gunPedestal = new Node3D('corvette-cone', 0x3d4a54)
            .setPosition(0, 0.35, 0)
            .setScale(0.65, 0.7, 0.65);
        gunPedestal.maxDrawDist = 520;
        const gunShield = new Node3D('corvette-box', 0x6d8190)
            .setPosition(0, 0.72, -0.25)
            .setScale(1.85, 1.15, 1.95);
        gunShield.maxDrawDist = 580;
        this.bowGunBarrel = new Node3D('corvette-box', 0x2c363e)
            .setPosition(0, 0.74, -2.45)
            .setScale(0.32, 0.32, 4.8);
        this.bowGunBarrel.maxDrawDist = 520;
        this.bowGunPivot.add([gunPedestal, gunShield, this.bowGunBarrel]);

        // Suportes/calhas de cargas de profundidade na popa baixa + lançadores laterais K-gun
        const aftHouse = new Node3D('corvette-box', 0x5d707f)
            .setPosition(0, 4.15, 15.2)
            .setScale(4.0, 1.5, 6.8);
        aftHouse.maxDrawDist = 560;

        const dcRackPort = new Node3D('corvette-box', 0x36424c)
            .setPosition(-1.45, 3.82, 28.0)
            .setScale(0.75, 0.85, 4.6);
        dcRackPort.maxDrawDist = 480;
        const dcRackStbd = new Node3D('corvette-box', 0x36424c)
            .setPosition(1.45, 3.82, 28.0)
            .setScale(0.75, 0.85, 4.6);
        dcRackStbd.maxDrawDist = 480;

        const dcDrumPort1 = new Node3D('corvette-cyl', 0x20262c)
            .setPosition(-1.45, 4.2, 26.8)
            .setScale(0.36, 0.72, 0.36)
            .setRotation(0, 0, Math.PI * 0.5);
        dcDrumPort1.maxDrawDist = 400;
        const dcDrumPort2 = new Node3D('corvette-cyl', 0x20262c)
            .setPosition(-1.45, 4.2, 29.0)
            .setScale(0.36, 0.72, 0.36)
            .setRotation(0, 0, Math.PI * 0.5);
        dcDrumPort2.maxDrawDist = 400;
        const dcDrumStbd1 = new Node3D('corvette-cyl', 0x20262c)
            .setPosition(1.45, 4.2, 26.8)
            .setScale(0.36, 0.72, 0.36)
            .setRotation(0, 0, Math.PI * 0.5);
        dcDrumStbd1.maxDrawDist = 400;
        const dcDrumStbd2 = new Node3D('corvette-cyl', 0x20262c)
            .setPosition(1.45, 4.2, 29.0)
            .setScale(0.36, 0.72, 0.36)
            .setRotation(0, 0, Math.PI * 0.5);
        dcDrumStbd2.maxDrawDist = 400;

        const kGunPort = new Node3D('corvette-cyl', 0x2a333b)
            .setPosition(-3.2, 3.85, 19.5)
            .setScale(0.34, 0.85, 0.34)
            .setRotation(0, 0, 0.7);
        kGunPort.maxDrawDist = 400;
        const kGunStbd = new Node3D('corvette-cyl', 0x2a333b)
            .setPosition(3.2, 3.85, 19.5)
            .setScale(0.34, 0.85, 0.34)
            .setRotation(0, 0, -0.7);
        kGunStbd.maxDrawDist = 400;

        this.tiltNode.add([
            keel,
            hull,
            forecastle,
            forecastleDeckTop,
            aftDeck,
            bridgeLower,
            bridgeUpper,
            bridgeFrontWedge,
            bridgeWindows,
            radarLantern,
            mast,
            mastYard,
            funnelCasing,
            funnel,
            funnelCap,
            gunBandstand,
            this.bowGunPivot,
            aftHouse,
            dcRackPort,
            dcRackStbd,
            dcDrumPort1,
            dcDrumPort2,
            dcDrumStbd1,
            dcDrumStbd2,
            kGunPort,
            kGunStbd
        ]);
    }

    private localToWorld(lx: number, ly: number, lz: number): { x: number; y: number; z: number } {
        const sx = lx * Corvette3D.SCALE_X;
        const sy = ly * Corvette3D.SCALE_Y;
        const sz = lz * Corvette3D.SCALE_Z;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        this.localWorldScratch.x = this.x + cosH * sx - sinH * sz;
        this.localWorldScratch.y = this.y + sy;
        this.localWorldScratch.z = this.z + sinH * sx + cosH * sz;
        return this.localWorldScratch;
    }
}
