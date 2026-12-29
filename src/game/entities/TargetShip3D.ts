import Phaser from 'phaser';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { angleWrap, clamp, linear, shortestAngleBetween } from '../core/MathUtil';
import { Effects3D } from '../engine3d/Effects3D';
import { ENTITY_SCALE_CONFIG } from '../config/entityScaleConfig';
import {
    FREIGHTER_MAX_HP,
    FREIGHTER_SINK_DURATION_SEC,
    TORPEDO_DAMAGE,
    SHELL_88_DAMAGE
} from '../net/sharedConstants';
import {
    buildBox,
    buildConvexExtrudeY,
    buildCylinderY,
    buildEllipticalHullZ
} from '../engine3d/Geometry3D';
import { TargetVisibilityState, type ShipState } from '../GameTypes';

const rnd = Phaser.Math.FloatBetween;

interface DamageFire {
    /** Posição local (antes da escala) do impacto no casco do navio */
    lx: number;
    ly: number;
    lz: number;
    timer: number;
}

interface ShipPreset {
    name: string;
    tonnage: number;
    hullColor: number;
    funnelColor: number;
    patrolSpeed: number;
}

const SHIP_PRESETS: ShipPreset[] = [
    { name: 'SS ALBATROSS', tonnage: 4800, hullColor: 0x363e45, funnelColor: 0x99352b, patrolSpeed: 4.32 },
    { name: 'MV NORDWIND', tonnage: 6200, hullColor: 0x2f3b44, funnelColor: 0xb37424, patrolSpeed: 4.75 },
    { name: 'SS ATLANTIC STAR', tonnage: 5400, hullColor: 0x3e3b38, funnelColor: 0x8f2d38, patrolSpeed: 4.56 },
    { name: 'MV IRONCLAD', tonnage: 7100, hullColor: 0x343f3c, funnelColor: 0x3b6b8f, patrolSpeed: 5.05 },
    { name: 'SS LIBERTY BELL', tonnage: 7800, hullColor: 0x3a434a, funnelColor: 0xa65c28, patrolSpeed: 4.65 },
    { name: 'MT ESSO ATLANTIC', tonnage: 9600, hullColor: 0x2c353d, funnelColor: 0xb8382c, patrolSpeed: 4.48 },
    { name: 'SS CHESAPEAKE', tonnage: 8400, hullColor: 0x38403b, funnelColor: 0x3d6e85, patrolSpeed: 4.82 }
];

export interface ShipHitResult {
    hit: boolean;
    sunkNow: boolean;
    remainingHp: number;
    maxHp: number;
    shipName: string;
    tonnage: number;
}

/**
 * Navio cargueiro 3D low-poly com escala reduzida arcade (~40 m renderizados),
 * coluna de fumaça visível no horizonte, detecção por torpedo e canhão 88mm,
 * e ocultação automática quando o jogador mergulha para DEEP.
 */
export class TargetShip3D {
    private static readonly BASE_MODEL_SCALE = 0.48;
    /** Escala uniforme anterior mantida como referência para limites históricos. */
    public static readonly MODEL_SCALE = TargetShip3D.BASE_MODEL_SCALE;
    private static readonly SCALE_X = ENTITY_SCALE_CONFIG.merchant.x;
    private static readonly SCALE_Y = ENTITY_SCALE_CONFIG.merchant.y;
    private static readonly SCALE_Z = ENTITY_SCALE_CONFIG.merchant.z;
    /** 6 pontos de casco: 1 torpedo causa 3 de dano (2 torpedos afundam); 1 tiro 88mm causa 1 de dano */
    public static readonly MAX_HP = FREIGHTER_MAX_HP;
    public static readonly TORPEDO_DAMAGE = TORPEDO_DAMAGE;
    public static readonly SHELL_88_DAMAGE = SHELL_88_DAMAGE;

    private static readonly RAW_HALF_LENGTH = 43;
    private static readonly RAW_HALF_BEAM = 7.4;
    public static readonly HALF_LENGTH = TargetShip3D.RAW_HALF_LENGTH * TargetShip3D.SCALE_Z;
    public static readonly HALF_BEAM = TargetShip3D.RAW_HALF_BEAM * TargetShip3D.SCALE_X;
    public static readonly COLLISION_RADIUS =
        38 * Math.max(TargetShip3D.SCALE_X, TargetShip3D.SCALE_Z);

    public x = 0;
    public y = 0;
    public z = 0;
    /** Rumo náutico em radianos: 0 = Norte (-Z), +PI/2 = Leste (+X) */
    public headingRad = 0;
    public speed = 4.32;
    public hp = TargetShip3D.MAX_HP;
    private replicaHasTarget = false;
    private replicaTargetX = 0;
    private replicaTargetZ = 0;
    private replicaTargetHeadingRad = 0;
    private replicaVx = 0;
    private replicaVz = 0;
    private replicaSinceSnapSec = 0;
    public state: ShipState = 'sailing';
    public name = SHIP_PRESETS[0].name;
    public tonnage = SHIP_PRESETS[0].tonnage;
    /** Fica true quando avistou o submarino na superfície ou rastro rápido de periscópio */
    public alerted = false;
    public onSecondaryExplosion?: (wx: number, wz: number) => void;

    private readonly world: ArcadeWorld3D;
    private readonly fx: Effects3D;
    public readonly rootNode: Node3D;
    private readonly tiltNode: Node3D;
    private hullMesh!: Node3D;
    private funnelMesh!: Node3D;

    private hiddenByDeepFog = false;
    private visibilityTier: TargetVisibilityState = TargetVisibilityState.IDENTIFIED;

    // Navegação por rota linear (comboios Norte–Sul / travessias Leste–Oeste) ou circuito
    private navMode: 'linear' | 'orbit' = 'linear';
    private courseHeadingRad = 0;
    private zigZagPhase = 0;
    private patrolCenterX = 30;
    private patrolCenterZ = -760;
    private patrolRadius = 280;
    private patrolAngle = 0;
    private patrolDir = 1;
    private baseSpeed = 4.32;

    // Animação de dano e naufrágio
    private listRad = 0;
    private targetListRad = 0;
    private listSign = 1;
    private pitchRad = 0;
    private targetPitchRad = 0;
    private sinkDepth = 0;
    private sinkElapsed = 0;
    private secondaryBlastDone = false;

    private readonly fires: DamageFire[] = [];
    private readonly firePool: DamageFire[] = [
        { lx: 0, ly: 4.2, lz: 0, timer: 0 },
        { lx: 0, ly: 4.2, lz: 0, timer: 0 },
        { lx: 0, ly: 4.2, lz: 0, timer: 0 },
        { lx: 0, ly: 4.2, lz: 0, timer: 0 },
        { lx: 0, ly: 4.2, lz: 0, timer: 0 }
    ];
    private readonly sinkBubbleSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vy: 2.2,
        life: 2.0,
        s0: 0.22,
        s1: 0.55,
        a0: 0.75
    };
    private readonly sinkFoamSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vz: 0,
        life: 2.2,
        s0: 1.0,
        s1: 3.0,
        a0: 0.5
    };
    private readonly damageFireSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 3.5,
        vz: 0,
        drag: 1.2,
        life: 0.6,
        s0: 1.0,
        s1: 2.1,
        a0: 0.92,
        color: 0xffd26a,
        colorEnd: 0xb82e12
    };
    private readonly damageSmokeSpawn = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 3.8,
        vz: 0,
        life: 4.2,
        s0: 1.1,
        s1: 4.8,
        a0: 0.54,
        fadeIn: 0.14,
        color: 0x1b1e21
    };
    private static readonly REPLICA_FIRE_OFFSETS: readonly { lx: number; ly: number; lz: number }[] = [
        { lx: 0.0, ly: 4.2, lz: 8.0 },
        { lx: -2.2, ly: 4.2, lz: -10.0 },
        { lx: 2.1, ly: 4.2, lz: 20.0 },
        { lx: -1.8, ly: 4.2, lz: -24.0 },
        { lx: 1.5, ly: 4.2, lz: -2.0 }
    ];
    private readonly replicaFirePool: DamageFire[] = TargetShip3D.REPLICA_FIRE_OFFSETS.map((o) => ({
        lx: o.lx,
        ly: o.ly,
        lz: o.lz,
        timer: 0
    }));
    private wakeTimer = 0;
    private funnelSmokeTimer = 0;
    private sinkBubbleTimer = 0;
    private presetIndex = 0;

    constructor(world: ArcadeWorld3D, fx: Effects3D) {
        this.world = world;
        this.fx = fx;

        this.registerGeometries();

        this.rootNode = world.addContainer(0, 0, -340);
        this.rootNode.setScale(
            TargetShip3D.SCALE_X,
            TargetShip3D.SCALE_Y,
            TargetShip3D.SCALE_Z
        );
        this.rootNode.maxDrawDist = 1250;
        this.rootNode.cullRadius = Math.ceil(
            28 *
                (Math.max(TargetShip3D.SCALE_X, TargetShip3D.SCALE_Y, TargetShip3D.SCALE_Z) /
                TargetShip3D.BASE_MODEL_SCALE)
        );
        this.tiltNode = new Node3D(null);
        this.rootNode.add(this.tiltNode);
        this.assembleFreighter();

        // Posição inicial em distância média-longa à frente para evidenciar a fumaça no horizonte
        this.spawnAt(30, -760, 1.38);
    }

    /** Remove o cargueiro de cena até o próximo spawn (reciclagem de pool sem alocação). */
    public hide(): void {
        this.state = 'sunk';
        this.fires.length = 0;
        this.rootNode.visible = false;
    }

    public get isAlive(): boolean {
        return this.state === 'sailing' || this.state === 'damaged';
    }

    public get isActiveInScene(): boolean {
        return this.state !== 'sunk';
    }

    public deactivate(): void {
        this.state = 'sunk';
        this.fires.length = 0;
        this.rootNode.visible = false;
    }

    /** Posiciona o navio em rota linear (usado para travessias Leste–Oeste e comboios Norte–Sul). */
    public spawnOnCourse(
        x: number,
        z: number,
        courseHeadingRad: number,
        options?: { highValue?: boolean; speedOverride?: number; presetSeed?: number }
    ): void {
        const idx =
            options?.presetSeed !== undefined
                ? options.presetSeed % SHIP_PRESETS.length
                : options?.highValue
                  ? 3 + (this.presetIndex % 4)
                  : this.presetIndex % 4;
        this.presetIndex++;
        const preset = SHIP_PRESETS[idx];

        this.name = preset.name;
        this.tonnage = preset.tonnage;
        this.baseSpeed = options?.speedOverride ?? preset.patrolSpeed;
        this.speed = this.baseSpeed;
        this.hp = TargetShip3D.MAX_HP;
        this.state = 'sailing';
        this.alerted = false;

        this.hullMesh.setColor(preset.hullColor);
        this.funnelMesh.setColor(preset.funnelColor);

        this.navMode = 'linear';
        this.x = x;
        this.z = z;
        this.y = 0;
        this.courseHeadingRad = Phaser.Math.Angle.Wrap(courseHeadingRad);
        this.headingRad = this.courseHeadingRad;
        this.zigZagPhase = Math.random() * Math.PI * 2;

        this.listRad = 0;
        this.targetListRad = 0;
        this.pitchRad = 0;
        this.targetPitchRad = 0;
        this.sinkDepth = 0;
        this.sinkElapsed = 0;
        this.secondaryBlastDone = false;
        this.fires.length = 0;

        this.rootNode.visible = !this.hiddenByDeepFog;
        this.syncTransform();
    }

    /** Corrige suavemente a posição e desvia a rota caso o cargueiro se aproxime de costa ou borda. */
    public steerAwayFromBoundary(
        pushedX: number,
        pushedZ: number,
        normalX: number,
        normalZ: number
    ): void {
        this.x = pushedX;
        this.z = pushedZ;
        if (this.navMode === 'linear') {
            const escapeHeading = Math.atan2(normalX, -normalZ);
            const diff = Phaser.Math.Angle.Wrap(escapeHeading - this.courseHeadingRad);
            this.courseHeadingRad = Phaser.Math.Angle.Wrap(this.courseHeadingRad + diff * 0.65);
            this.headingRad = this.courseHeadingRad;
        }
    }

    /** Oculta ou revela o modelo 3D na superfície quando o submarino entra/sai do estado DEEP. */
    public triggerReplicaSinking(wx: number, wz: number): void {
        if (this.state === 'sinking' || this.state === 'sunk') return;
        this.state = 'sinking';
        this.hp = 0;
        this.speed = clamp(Math.hypot(this.replicaVx, this.replicaVz), 0, this.baseSpeed);
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const worldLocalZ = -sinH * (wx - this.x) + cosH * (wz - this.z);
        this.targetListRad = this.listSign * Phaser.Math.DegToRad(52);
        this.targetPitchRad = (worldLocalZ < 0 ? -1 : 1) * Phaser.Math.DegToRad(26);
        this.sinkDepth = 0;
        this.sinkElapsed = 0;
        this.secondaryBlastDone = false;
        this.replicaVx = 0;
        this.replicaVz = 0;
        this.rootNode.visible = this.shouldRenderMesh();
        if (!this.hiddenByDeepFog) {
            this.fx.surfaceExplosion(wx, wz, 1.35);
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
            this.fires.length = 0;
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
        const prevState = this.state;
        const prevHp = this.hp;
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
            this.y = 0;
            this.listRad = 0;
            this.targetListRad = 0;
            this.pitchRad = 0;
            this.targetPitchRad = 0;
            this.fires.length = 0;
            this.x = x;
            this.z = z;
            this.headingRad = headingRad;
            this.replicaVx = 0;
            this.replicaVz = 0;
            this.syncTransform();
        } else {
            const dtSnap = clamp(this.replicaSinceSnapSec, 0.08, 0.6);
            this.replicaVx = (x - this.replicaTargetX) / dtSnap;
            this.replicaVz = (z - this.replicaTargetZ) / dtSnap;
        }

        if (state === 'sailing' || state === 'sunk') {
            this.fires.length = 0;
            this.targetListRad = 0;
            this.targetPitchRad = 0;
        } else if (state === 'damaged') {
            const dmgRatio = 1 - hp / TargetShip3D.MAX_HP;
            this.targetListRad = this.listSign * Phaser.Math.DegToRad(6 + dmgRatio * 10);
            this.targetPitchRad = Phaser.Math.DegToRad(2 + dmgRatio * 4);
            const hpDropped = !shouldSnap && prevState !== 'sunk' && hp < prevHp;
            const desiredFires =
                this.fires.length === 0
                    ? Math.max(1, Math.min(5, Math.ceil((TargetShip3D.MAX_HP - hp) * 0.85)))
                    : Math.max(1, Math.min(5, this.fires.length + (hpDropped ? 1 : 0)));
            while (this.fires.length < desiredFires) {
                const f = this.replicaFirePool[this.fires.length];
                f.timer = 0;
                this.fires.push(f);
            }
            if (hpDropped && !this.hiddenByDeepFog) {
                const distCam = Math.hypot(
                    this.x - this.world.cameraEye.x,
                    this.z - this.world.cameraEye.z
                );
                if (distCam <= 3800) {
                    this.fx.surfaceExplosion(this.x, this.z, 0.65);
                }
            }
        }

        this.replicaTargetX = x;
        this.replicaTargetZ = z;
        this.replicaTargetHeadingRad = headingRad;
        this.replicaSinceSnapSec = 0;
        this.replicaHasTarget = true;
        this.rootNode.visible = this.shouldRenderMesh();
    }

    public updateReplicaVisuals(dt: number): void {
        const distCam = Math.hypot(
            this.x - this.world.cameraEye.x,
            this.z - this.world.cameraEye.z
        );
        if (this.state === 'sinking') {
            this.stepSinkingAnimation(dt, distCam, true);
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
        const dmgSink =
            this.state === 'damaged' ? (1 - this.hp / TargetShip3D.MAX_HP) * 0.95 : 0;
        this.sinkDepth = linear(this.sinkDepth, dmgSink, 1 - Math.exp(-1.2 * dt));
        this.y = -this.sinkDepth;
        this.listRad = linear(this.listRad, this.targetListRad, 1 - Math.exp(-1.8 * dt));
        this.pitchRad = linear(this.pitchRad, this.targetPitchRad, 1 - Math.exp(-1.8 * dt));
        this.syncTransform();
        this.rootNode.visible = this.shouldRenderMesh();
        if (this.shouldRenderMesh()) {
            if (distCam <= 3800) {
                this.emitSailingFx(dt, distCam);
            }
            if (distCam <= 2400) {
                this.emitDamageFires(dt, distCam);
            }
        }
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
    }

    /** Velocidade horizontal atual no plano XZ (usada pelo cálculo de mira/lead e hidrofone). */
    public getVelocityXZ(): { vx: number; vz: number } {
        const activeSpeed = this.state === 'sinking' || this.state === 'sunk' ? 0 : this.speed;
        return {
            vx: Math.sin(this.headingRad) * activeSpeed,
            vz: -Math.cos(this.headingRad) * activeSpeed
        };
    }

    /** Reposiciona e revitaliza o navio em qualquer setor (360°) do horizonte expandido. */
    public spawnNear(refX: number, refZ: number, _refHeading: number): void {
        const angle = rnd(-Math.PI, Math.PI);
        const dist = rnd(820, 1480);
        const cx = refX + Math.sin(angle) * dist;
        const cz = refZ - Math.cos(angle) * dist;
        const orbitStart = angle + Math.PI * 0.5;
        this.spawnAt(cx, cz, orbitStart);
    }

    private spawnAt(centerX: number, centerZ: number, startAngle: number): void {
        const preset = SHIP_PRESETS[this.presetIndex % SHIP_PRESETS.length];
        this.presetIndex++;

        this.name = preset.name;
        this.tonnage = preset.tonnage;
        this.baseSpeed = preset.patrolSpeed;
        this.speed = preset.patrolSpeed;
        this.hp = TargetShip3D.MAX_HP;
        this.state = 'sailing';
        this.alerted = false;

        this.hullMesh.setColor(preset.hullColor);
        this.funnelMesh.setColor(preset.funnelColor);

        this.patrolCenterX = centerX;
        this.patrolCenterZ = centerZ;
        this.patrolRadius = 280;
        this.patrolAngle = startAngle;
        this.patrolDir = Math.random() > 0.5 ? 1 : -1;
        this.navMode = 'orbit';

        this.listRad = 0;
        this.targetListRad = 0;
        this.pitchRad = 0;
        this.targetPitchRad = 0;
        this.sinkDepth = 0;
        this.sinkElapsed = 0;
        this.secondaryBlastDone = false;
        this.fires.length = 0;

        this.updateOrbitPosition(0);
        this.rootNode.visible = !this.hiddenByDeepFog;
        this.syncTransform();
    }

    /** Testa impacto de um torpedo contra a caixa orientada do casco do navio. */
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
            maxHp: TargetShip3D.MAX_HP,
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

        const hitX = TargetShip3D.HALF_BEAM + torpedoRadius + 1.4;
        const hitZ = TargetShip3D.HALF_LENGTH + torpedoRadius + 1.2;
        if (
            Math.abs(lx) > hitX ||
            Math.abs(lz) > hitZ ||
            ly < -9.5 * (TargetShip3D.SCALE_Y / TargetShip3D.BASE_MODEL_SCALE) ||
            ly > 8 * (TargetShip3D.SCALE_Y / TargetShip3D.BASE_MODEL_SCALE)
        ) {
            return miss;
        }

        if (dryRun) {
            return {
                hit: true,
                sunkNow: false,
                remainingHp: this.hp,
                maxHp: TargetShip3D.MAX_HP,
                shipName: this.name,
                tonnage: this.tonnage
            };
        }

        return this.applyDamageAtWorld(wx, wz, lx, lz, TargetShip3D.TORPEDO_DAMAGE, 1.35);
    }

    /** Testa impacto de um projétil parabólico de 88mm na superfície perto/sobre o convés. */
    public testShellHit(wx: number, wz: number, blastRadius = 4.2, dryRun = false): ShipHitResult {
        const miss: ShipHitResult = {
            hit: false,
            sunkNow: false,
            remainingHp: this.hp,
            maxHp: TargetShip3D.MAX_HP,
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

        const hitX = TargetShip3D.HALF_BEAM + blastRadius + 4.0;
        const hitZ = TargetShip3D.HALF_LENGTH + blastRadius + 2.0;
        if (Math.abs(lx) > hitX || Math.abs(lz) > hitZ) {
            return miss;
        }

        if (dryRun) {
            return {
                hit: true,
                sunkNow: false,
                remainingHp: this.hp,
                maxHp: TargetShip3D.MAX_HP,
                shipName: this.name,
                tonnage: this.tonnage
            };
        }

        return this.applyDamageAtWorld(wx, wz, lx, lz, TargetShip3D.SHELL_88_DAMAGE, 0.65);
    }

    public applyNetDamage(weapon: number, wx: number, wz: number): ShipHitResult {
        if (!this.isAlive) {
            return {
                hit: false,
                sunkNow: false,
                remainingHp: this.hp,
                maxHp: TargetShip3D.MAX_HP,
                shipName: this.name,
                tonnage: this.tonnage
            };
        }
        const dx = wx - this.x;
        const dz = wz - this.z;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const lx = cosH * dx + sinH * dz;
        const lz = -sinH * dx + cosH * dz;
        return this.applyDamageAtWorld(
            wx,
            wz,
            lx,
            lz,
            weapon === 0 ? TargetShip3D.TORPEDO_DAMAGE : TargetShip3D.SHELL_88_DAMAGE,
            weapon === 0 ? 1.35 : 0.65
        );
    }

    private applyDamageAtWorld(
        wx: number,
        wz: number,
        worldLocalX: number,
        worldLocalZ: number,
        damage: number,
        blastPower: number
    ): ShipHitResult {
        this.hp = Math.max(0, this.hp - damage);
        this.alerted = true;
        this.listSign = worldLocalX >= 0 ? 1 : -1;

        if (this.fires.length < this.firePool.length) {
            const f = this.firePool[this.fires.length];
            f.lx = Phaser.Math.Clamp(worldLocalX / TargetShip3D.SCALE_X, -5.2, 5.2);
            f.ly = 4.2;
            f.lz = Phaser.Math.Clamp(worldLocalZ / TargetShip3D.SCALE_Z, -34, 34);
            f.timer = 0;
            this.fires.push(f);
        }

        let sunkNow = false;
        if (this.hp <= 0) {
            this.state = 'sinking';
            this.sinkElapsed = 0;
            this.secondaryBlastDone = false;
            this.targetListRad = this.listSign * Phaser.Math.DegToRad(52);
            this.targetPitchRad = (worldLocalZ < 0 ? -1 : 1) * Phaser.Math.DegToRad(28);
            if (!this.hiddenByDeepFog) {
                this.fx.surfaceExplosion(wx, wz, Math.max(1.15, blastPower * 1.1));
            }
            sunkNow = true;
        } else {
            this.state = 'damaged';
            const dmgRatio = 1 - this.hp / TargetShip3D.MAX_HP;
            this.targetListRad = this.listSign * Phaser.Math.DegToRad(6 + dmgRatio * 10);
            this.targetPitchRad = (worldLocalZ < 0 ? -1 : 1) * Phaser.Math.DegToRad(2 + dmgRatio * 4);
            if (!this.hiddenByDeepFog) {
                this.fx.surfaceExplosion(wx, wz, blastPower);
            }
        }

        return {
            hit: true,
            sunkNow,
            remainingHp: this.hp,
            maxHp: TargetShip3D.MAX_HP,
            shipName: this.name,
            tonnage: this.tonnage
        };
    }

    public update(dt: number, timeSec: number): void {
        if (this.state === 'sunk') {
            return;
        }

        const distCam = Math.hypot(
            this.x - this.world.cameraEye.x,
            this.z - this.world.cameraEye.z
        );

        if (this.state === 'sailing' || this.state === 'damaged') {
            const alertMult = this.alerted && this.state === 'sailing' ? 1.28 : 1.0;
            const dmgMult = this.state === 'damaged' ? 0.45 + 0.35 * (this.hp / TargetShip3D.MAX_HP) : 1.0;
            const targetSpd = this.baseSpeed * alertMult * dmgMult;
            this.speed = Phaser.Math.Linear(this.speed, targetSpd, 1 - Math.exp(-1.5 * dt));
            this.advanceNavigation(dt);

            const dmgSink = this.state === 'damaged' ? (1 - this.hp / TargetShip3D.MAX_HP) * 0.95 : 0;
            this.sinkDepth = Phaser.Math.Linear(this.sinkDepth, dmgSink, 1 - Math.exp(-1.2 * dt));

            if (distCam <= 1150) {
                const waveRoll = Math.sin(timeSec * 1.15) * 0.03;
                const wavePitch = Math.cos(timeSec * 0.9) * 0.015;
                this.listRad = Phaser.Math.Linear(this.listRad, this.targetListRad + waveRoll, 1 - Math.exp(-1.8 * dt));
                this.pitchRad = Phaser.Math.Linear(this.pitchRad, this.targetPitchRad + wavePitch, 1 - Math.exp(-1.8 * dt));
                this.y = this.world.getWaveHeightAt(this.x, this.z) * 0.38 - this.sinkDepth;
            } else {
                this.listRad = this.targetListRad;
                this.pitchRad = this.targetPitchRad;
                this.y = -this.sinkDepth;
            }

            if (this.shouldRenderMesh() && distCam <= 3800) {
                this.emitSailingFx(dt, distCam);
            }
        } else if (this.state === 'sinking') {
            this.stepSinkingAnimation(dt, distCam, false);
            return;
        }

        if (!this.hiddenByDeepFog && distCam <= 2400) {
            this.emitDamageFires(dt, distCam);
        }
        this.syncTransform();
    }

    private stepSinkingAnimation(dt: number, distCam: number, isReplica: boolean): void {
        this.sinkElapsed += dt;
        const t = clamp(this.sinkElapsed / FREIGHTER_SINK_DURATION_SEC, 0, 1);
        this.speed = linear(this.speed, 0, 1 - Math.exp(-0.85 * dt));
        if (!isReplica) {
            this.advanceNavigation(dt);
        } else if (this.speed > 0.01) {
            this.x += Math.sin(this.headingRad) * this.speed * dt;
            this.z += -Math.cos(this.headingRad) * this.speed * dt;
        }

        if (!this.secondaryBlastDone && this.sinkElapsed >= 1.3) {
            this.secondaryBlastDone = true;
            const mid = this.localToWorld(0, 2, 4);
            if (!this.hiddenByDeepFog) {
                this.fx.surfaceExplosion(mid.x, mid.z, 1.15);
            }
            if (!isReplica) {
                this.onSecondaryExplosion?.(mid.x, mid.z);
            }
        }

        const listRate = t < 0.25 ? 0.55 : 0.75;
        this.listRad = linear(this.listRad, this.targetListRad, 1 - Math.exp(-listRate * dt));
        this.pitchRad = linear(this.pitchRad, this.targetPitchRad, 1 - Math.exp(-0.45 * dt));
        this.sinkDepth += (0.75 + 2.15 * t) * dt;
        this.y = -this.sinkDepth;

        if (!this.hiddenByDeepFog) {
            this.emitSinkingFx(dt);
            if (distCam <= 2400) {
                this.emitDamageFires(dt, distCam);
            }
        }

        this.syncTransform();
        this.rootNode.visible = this.shouldRenderMesh();

        if (this.sinkElapsed >= FREIGHTER_SINK_DURATION_SEC) {
            this.state = 'sunk';
            this.fires.length = 0;
            this.rootNode.visible = false;
        }
    }

    private advanceNavigation(dt: number): void {
        if (this.navMode === 'orbit') {
            this.updateOrbitPosition(dt);
            return;
        }
        if (dt <= 0 || this.speed <= 0.01) {
            return;
        }

        let desiredHeading = this.courseHeadingRad;
        if (this.alerted && this.state === 'sailing') {
            this.zigZagPhase += dt * 0.35;
            desiredHeading = Phaser.Math.Angle.Wrap(
                this.courseHeadingRad + Math.sin(this.zigZagPhase) * 0.22
            );
        }
        const diff = Phaser.Math.Angle.Wrap(desiredHeading - this.headingRad);
        this.headingRad = Phaser.Math.Angle.Wrap(
            this.headingRad + Phaser.Math.Clamp(diff, -0.32 * dt, 0.32 * dt)
        );

        this.x += Math.sin(this.headingRad) * this.speed * dt;
        this.z += -Math.cos(this.headingRad) * this.speed * dt;
    }

    private updateOrbitPosition(dt: number): void {
        if (dt > 0 && this.speed > 0.01) {
            const angularSpd = (this.speed / this.patrolRadius) * this.patrolDir;
            this.patrolAngle += angularSpd * dt;
        }

        this.x = this.patrolCenterX + Math.cos(this.patrolAngle) * this.patrolRadius;
        this.z = this.patrolCenterZ + Math.sin(this.patrolAngle) * this.patrolRadius;

        const tx = -Math.sin(this.patrolAngle) * this.patrolDir;
        const tz = Math.cos(this.patrolAngle) * this.patrolDir;
        this.headingRad = Math.atan2(tx, -tz);
    }

    private syncTransform(): void {
        this.rootNode.setPosition(this.x, this.y, this.z);
        this.rootNode.rotationY = -this.headingRad;
        this.tiltNode.rotationX = this.pitchRad;
        this.tiltNode.rotationZ = -this.listRad;
    }

    private emitSailingFx(dt: number, distCam: number): void {
        // LOD próximo (< 650 m): esteira de espuma na água + coluna de fumaça detalhada
        if (distCam <= 650) {
            this.wakeTimer += dt;
            if (this.wakeTimer >= 0.14 && this.speed > 0.8) {
                this.wakeTimer = 0;
                const stern = this.localToWorld(rnd(-1.5, 1.5), 0, 42);
                this.fx.spawn('foam', {
                    x: stern.x,
                    y: 0,
                    z: stern.z,
                    vx: rnd(-0.35, 0.35),
                    vz: rnd(-0.35, 0.35),
                    life: 3.0,
                    s0: 1.1,
                    s1: 3.4,
                    a0: 0.52
                });
            }
        }

        // No horizonte (> 650 m): suprime espuma rasteira e emite puffs maiores e espaçados (~2,6x mais leves)
        const isDistant = distCam > 650;
        const smokeInterval = isDistant ? 0.62 : 0.24;
        this.funnelSmokeTimer += dt;
        if (this.funnelSmokeTimer >= smokeInterval) {
            this.funnelSmokeTimer = 0;
            const top = this.localToWorld(0, 15.0, 5.5);
            this.fx.spawn('smoke', {
                x: top.x,
                y: top.y,
                z: top.z,
                vx: rnd(-0.8, 0.8),
                vy: isDistant ? rnd(4.8, 7.2) : rnd(3.2, 5.2),
                vz: rnd(-0.8, 0.8),
                life: isDistant ? rnd(7.2, 9.5) : rnd(4.5, 6.8),
                s0: isDistant ? 1.85 : 0.85,
                s1: isDistant ? 9.6 : 4.8,
                a0: isDistant ? 0.56 : 0.48,
                fadeIn: 0.1,
                color: 0x262c32
            });
        }
    }

    private emitSinkingFx(dt: number): void {
        this.sinkBubbleTimer += dt;
        if (this.sinkBubbleTimer >= 0.08) {
            this.sinkBubbleTimer = 0;
            const p = this.localToWorld(rnd(-5, 5), rnd(-1, 2), rnd(-34, 34));
            if (p.y < 0.2) {
                this.sinkBubbleSpawn.x = p.x;
                this.sinkBubbleSpawn.y = p.y;
                this.sinkBubbleSpawn.z = p.z;
                this.sinkBubbleSpawn.vy = rnd(1.5, 3.2);
                this.sinkBubbleSpawn.life = rnd(1.6, 2.6);
                this.fx.spawn('bubble', this.sinkBubbleSpawn);
            }
            if (this.sinkDepth < 10) {
                this.sinkFoamSpawn.x = p.x;
                this.sinkFoamSpawn.z = p.z;
                this.sinkFoamSpawn.vx = rnd(-1.0, 1.0);
                this.sinkFoamSpawn.vz = rnd(-1.0, 1.0);
                this.fx.spawn('foam', this.sinkFoamSpawn);
            }
        }
    }

    private emitDamageFires(dt: number, distCam: number): void {
        const isDistant = distCam > 780;
        const interval = isDistant ? 0.42 : 0.09;

        for (let i = 0; i < this.fires.length; i++) {
            const f = this.fires[i];
            f.timer += dt;
            if (f.timer < interval) continue;
            f.timer = 0;

            const wp = this.localToWorld(f.lx, f.ly, f.lz);
            if (wp.y < 0.2) continue;

            if (!isDistant) {
                this.damageFireSpawn.x = wp.x + rnd(-0.6, 0.6);
                this.damageFireSpawn.y = wp.y + rnd(0, 0.8);
                this.damageFireSpawn.z = wp.z + rnd(-0.6, 0.6);
                this.damageFireSpawn.vx = rnd(-0.6, 0.6);
                this.damageFireSpawn.vy = rnd(2.5, 5.2);
                this.damageFireSpawn.vz = rnd(-0.6, 0.6);
                this.damageFireSpawn.life = rnd(0.45, 0.8);
                this.damageFireSpawn.s0 = rnd(0.75, 1.3);
                this.damageFireSpawn.s1 = rnd(1.7, 2.6);
                this.fx.spawn('fire', this.damageFireSpawn);
            }

            if (isDistant || Math.random() > 0.35) {
                this.damageSmokeSpawn.x = wp.x + rnd(-0.8, 0.8);
                this.damageSmokeSpawn.y = wp.y + 1.4;
                this.damageSmokeSpawn.z = wp.z + rnd(-0.8, 0.8);
                this.damageSmokeSpawn.vx = rnd(-0.9, 0.9);
                this.damageSmokeSpawn.vy = isDistant ? rnd(4.2, 6.4) : rnd(2.8, 4.8);
                this.damageSmokeSpawn.vz = rnd(-0.9, 0.9);
                this.damageSmokeSpawn.life = isDistant ? rnd(5.5, 7.5) : rnd(3.2, 5.2);
                this.damageSmokeSpawn.s0 = isDistant ? 1.8 : 1.1;
                this.damageSmokeSpawn.s1 = isDistant ? 7.8 : 4.8;
                this.fx.spawn('smoke', this.damageSmokeSpawn);
            }
        }
    }

    private registerGeometries(): void {
        const w = this.world;
        if (w.hasGeometry('ship-hull')) {
            return;
        }

        w.registerGeometry(
            'ship-hull',
            buildEllipticalHullZ(
                [
                    [-43, 0.15, 3.6, 1.4],
                    [-35, 3.8, 3.9, 1.2],
                    [-22, 6.4, 4.0, 1.0],
                    [20, 6.4, 4.0, 1.0],
                    [35, 4.2, 3.7, 1.0],
                    [41.5, 1.1, 3.1, 1.1]
                ],
                14
            )
        );

        w.registerGeometry(
            'ship-keel',
            buildEllipticalHullZ(
                [
                    [-40, 0.4, 2.0, -2.0],
                    [-24, 5.4, 2.6, -2.2],
                    [20, 5.4, 2.6, -2.2],
                    [38, 1.2, 2.0, -1.8]
                ],
                12
            )
        );

        w.registerGeometry(
            'ship-deck',
            buildConvexExtrudeY(
                [
                    [0, -42],
                    [4.2, -33],
                    [6.1, -20],
                    [6.1, 20],
                    [4.4, 34],
                    [0, 40.5],
                    [-4.4, 34],
                    [-6.1, 20],
                    [-6.1, -20],
                    [-4.2, -33]
                ],
                3.6,
                4.35
            )
        );

        w.registerGeometry('ship-box', buildBox(1, 1, 1));
        w.registerGeometry('ship-cyl', buildCylinderY(1, 1, 1, 10));
    }

    private assembleFreighter(): void {
        this.hullMesh = new Node3D('ship-hull', 0x363e45);
        const keel = new Node3D('ship-keel', 0x6e2822);
        keel.maxDrawDist = 520;
        const deck = new Node3D('ship-deck', 0x56473a);

        const forecastle = new Node3D('ship-box', 0x454e56).setPosition(0, 5.1, -33).setScale(7.6, 2.1, 11);
        const poopDeck = new Node3D('ship-box', 0x454e56).setPosition(0, 5.0, 33).setScale(8.0, 2.0, 10);

        const hold1 = new Node3D('ship-box', 0x44362b).setPosition(0, 4.9, -18.5).setScale(6.8, 1.3, 9.5);
        hold1.maxDrawDist = 560;
        const hold2 = new Node3D('ship-box', 0x44362b).setPosition(0, 4.9, 19.5).setScale(6.8, 1.3, 9.5);
        hold2.maxDrawDist = 560;

        const superBase = new Node3D('ship-box', 0x89949c).setPosition(0, 6.7, 1.5).setScale(10.6, 5.2, 16.5);
        const bridge = new Node3D('ship-box', 0x9aa5ad).setPosition(0, 10.3, -2.0).setScale(9.2, 2.6, 6.2);
        const bridgeWindows = new Node3D('ship-box', 0x1a2229).setPosition(0, 10.5, -5.15).setScale(8.0, 0.95, 0.25);
        bridgeWindows.maxDrawDist = 460;

        this.funnelMesh = new Node3D('ship-cyl', 0x99352b).setPosition(0, 11.4, 5.5).setScale(1.85, 5.8, 2.3);
        const funnelCap = new Node3D('ship-cyl', 0x1e2328).setPosition(0, 14.5, 5.5).setScale(1.88, 1.1, 2.32);

        const foreMast = new Node3D('ship-cyl', 0x7a838a).setPosition(0, 12.2, -12.5).setScale(0.32, 16, 0.32);
        foreMast.maxDrawDist = 680;
        const foreYard = new Node3D('ship-box', 0x7a838a).setPosition(0, 16.2, -12.5).setScale(7.5, 0.22, 0.22);
        foreYard.maxDrawDist = 520;
        const aftMast = new Node3D('ship-cyl', 0x7a838a).setPosition(0, 11.6, 14.0).setScale(0.32, 14.5, 0.32);
        aftMast.maxDrawDist = 680;

        const portBoat = new Node3D('ship-box', 0xd6cfc2).setPosition(-5.6, 8.6, 3.5).setScale(1.1, 0.9, 4.4);
        portBoat.maxDrawDist = 480;
        const stbdBoat = new Node3D('ship-box', 0xd6cfc2).setPosition(5.6, 8.6, 3.5).setScale(1.1, 0.9, 4.4);
        stbdBoat.maxDrawDist = 480;

        this.tiltNode.add([
            keel,
            this.hullMesh,
            deck,
            forecastle,
            poopDeck,
            hold1,
            hold2,
            superBase,
            bridge,
            bridgeWindows,
            this.funnelMesh,
            funnelCap,
            foreMast,
            foreYard,
            aftMast,
            portBoat,
            stbdBoat
        ]);
    }

    private readonly localWorldScratch = { x: 0, y: 0, z: 0 };

    private localToWorld(lx: number, ly: number, lz: number): { x: number; y: number; z: number } {
        const sx = lx * TargetShip3D.SCALE_X;
        const sy = ly * TargetShip3D.SCALE_Y;
        const sz = lz * TargetShip3D.SCALE_Z;

        // Aplica adernamento (-listRad em Z) e caturro (pitchRad em X) antes do rumo (-headingRad em Y)
        const cosL = Math.cos(-this.listRad);
        const sinL = Math.sin(-this.listRad);
        const rx = sx * cosL - sy * sinL;
        const ry0 = sx * sinL + sy * cosL;

        const cosP = Math.cos(this.pitchRad);
        const sinP = Math.sin(this.pitchRad);
        const ry = ry0 * cosP - sz * sinP;
        const rz = ry0 * sinP + sz * cosP;

        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        this.localWorldScratch.x = this.x + cosH * rx - sinH * rz;
        this.localWorldScratch.y = this.y + ry;
        this.localWorldScratch.z = this.z + sinH * rx + cosH * rz;
        return this.localWorldScratch;
    }
}
