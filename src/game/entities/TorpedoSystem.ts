import Phaser from 'phaser';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { Effects3D } from '../engine3d/Effects3D';
import { buildBox, buildEllipticalHullZ } from '../engine3d/Geometry3D';
import { ENTITY_SCALE_CONFIG } from '../config/entityScaleConfig';
import type { TorpedoLaunchRequest } from '../GameTypes';
import { testSubHullCircleHit } from '../net/MultiplayerRules';
import { ShipHitResult, TargetShip3D } from './TargetShip3D';

export interface ObstacleCircle {
    x: number;
    z: number;
    radius: number;
}

export interface TorpedoTargetable {
    testTorpedoHit(
        wx: number,
        wy: number,
        wz: number,
        torpedoRadius?: number,
        dryRun?: boolean
    ): ShipHitResult;
}

interface ActiveTorpedo {
    root: Node3D;
    prop: Node3D;
    x: number;
    y: number;
    z: number;
    heading: number;
    speed: number;
    age: number;
    trailTimer: number;
    active: boolean;
    visualOnly: boolean;
}

/**
 * Gerenciador de torpedos 3D com escala reduzida arcade e alcance expandido:
 * - Nivela suavemente na cota de impacto (-1.1 m) para atingir cascos na superfície.
 * - Deixa rastro de bolhas 3D e esteira branca de espuma (suprimida quando câmera em DEEP).
 */
export class TorpedoSystem {
    private static readonly BASE_MODEL_SCALE = 0.56;
    public static readonly MODEL_SCALE = ENTITY_SCALE_CONFIG.torpedo.x;
    private static readonly SCALE_X = ENTITY_SCALE_CONFIG.torpedo.x;
    private static readonly SCALE_Y = ENTITY_SCALE_CONFIG.torpedo.y;
    private static readonly SCALE_Z = ENTITY_SCALE_CONFIG.torpedo.z;
    /** Velocidade de cruzeiro reduzida em 20% (46 -> 36.8 m/s) */
    public static readonly CRUISE_SPEED = 36.8;
    public static readonly MAX_RANGE = 1550;
    private static readonly MAX_LIFE_SEC = TorpedoSystem.MAX_RANGE / TorpedoSystem.CRUISE_SPEED;
    private static readonly RUN_DEPTH_Y = -1.1;
    private static readonly POOL_SIZE = 10;

    private readonly world: ArcadeWorld3D;
    private readonly fx: Effects3D;
    private readonly pool: ActiveTorpedo[] = [];

    constructor(world: ArcadeWorld3D, fx: Effects3D) {
        this.world = world;
        this.fx = fx;

        this.registerGeometries();

        for (let i = 0; i < TorpedoSystem.POOL_SIZE; i++) {
            const { root, prop } = this.createTorpedoNode();
            root.visible = false;
            this.pool.push({
                root,
                prop,
                x: 0,
                y: 0,
                z: 0,
                heading: 0,
                speed: TorpedoSystem.CRUISE_SPEED,
                age: 0,
                trailTimer: 0,
                active: false,
                visualOnly: false
            });
        }
    }

    public launch(req: TorpedoLaunchRequest): void {
        let slot = this.pool.find((t) => !t.active);
        if (!slot) {
            slot = this.pool.reduce((oldest, cur) => (cur.age > oldest.age ? cur : oldest), this.pool[0]);
        }

        slot.active = true;
        slot.visualOnly = false;
        slot.x = req.x;
        slot.y = Math.min(req.y, -0.45);
        slot.z = req.z;
        slot.heading = req.heading;
        slot.speed = Math.max(16, req.speed + 11.2);
        slot.age = 0;
        slot.trailTimer = 0;

        slot.root.visible = true;
        slot.root.setPosition(slot.x, slot.y, slot.z);
        slot.root.setRotation(0, -slot.heading, 0);
    }

    /** Lança um torpedo apenas visual (sem dano local) para jogadores remotos. */
    public launchVisual(
        x: number,
        y: number,
        z: number,
        heading: number,
        speed: number
    ): void {
        let slot = this.pool.find((t) => !t.active);
        if (!slot) {
            slot = this.pool.reduce((oldest, cur) => (cur.age > oldest.age ? cur : oldest), this.pool[0]);
        }

        slot.active = true;
        slot.visualOnly = true;
        slot.x = x;
        slot.y = Math.min(y, -0.45);
        slot.z = z;
        slot.heading = heading;
        slot.speed = Math.max(16, speed + 11.2);
        slot.age = 0;
        slot.trailTimer = 0;

        slot.root.visible = true;
        slot.root.setPosition(slot.x, slot.y, slot.z);
        slot.root.setRotation(0, -slot.heading, 0);
    }

    public update(
        dt: number,
        targets: TorpedoTargetable | TorpedoTargetable[],
        obstacles: ObstacleCircle[],
        suppressSurfaceFoam: boolean,
        onShipHit?: (result: ShipHitResult, x: number, y: number, z: number) => void,
        onObstacleHit?: (x: number, y: number, z: number) => void,
        localSub?: { x: number; y: number; z: number; headingRad: number },
        readOnlyHits = false
    ): void {
        const targetList = Array.isArray(targets) ? targets : [targets];

        for (let i = 0; i < this.pool.length; i++) {
            const t = this.pool[i];
            if (!t.active) continue;

            t.age += dt;
            if (t.age >= TorpedoSystem.MAX_LIFE_SEC) {
                this.deactivate(t);
                continue;
            }

            t.speed = Phaser.Math.Linear(t.speed, TorpedoSystem.CRUISE_SPEED, 1 - Math.exp(-3.8 * dt));

            const depthError = TorpedoSystem.RUN_DEPTH_Y - t.y;
            const vy = Phaser.Math.Clamp(depthError * 1.6, -7, 11);
            t.y += vy * dt;

            const sinH = Math.sin(t.heading);
            const cosH = Math.cos(t.heading);
            t.x += sinH * t.speed * dt;
            t.z += -cosH * t.speed * dt;

            const pitch = Math.atan2(vy, Math.max(8, t.speed));
            t.root.setPosition(t.x, t.y, t.z);
            t.root.setRotation(pitch, -t.heading, 0);

            const distCam = Math.hypot(
                t.x - this.world.cameraEye.x,
                t.z - this.world.cameraEye.z
            );
            if (distCam <= 260) {
                t.prop.rotationZ += 36 * dt;
            }

            t.trailTimer += dt;
            const trailInterval = distCam > 480 ? 0.095 : 0.036;
            if (t.trailTimer >= trailInterval && distCam <= 850) {
                t.trailTimer = 0;
                const tailOffset = 3.8 * TorpedoSystem.SCALE_Z;
                const tailX = t.x - sinH * tailOffset;
                const tailZ = t.z + cosH * tailOffset;

                if (distCam <= 480) {
                    this.fx.spawn('bubble', {
                        x: tailX,
                        y: t.y,
                        z: tailZ,
                        vy: 1.4,
                        life: 1.35,
                        s0: 0.14,
                        s1: 0.36,
                        a0: 0.82,
                        color: 0xdff6ff
                    });
                }

                if (t.y > -5 && !suppressSurfaceFoam) {
                    this.fx.spawn('foam', {
                        x: tailX,
                        y: 0,
                        z: tailZ,
                        life: 2.2,
                        s0: 0.45,
                        s1: 1.35,
                        a0: 0.62,
                        color: 0xeefbff
                    });
                }
            }

            // 1. Checa impacto contra navios (projéteis apenas visuais não aplicam dano local)
            let hitAnyShip = false;
            if (t.visualOnly) {
                if (
                    localSub &&
                    Math.abs(t.y - localSub.y) <= 4.5 &&
                    testSubHullCircleHit(t.x, t.z, localSub.x, localSub.z, localSub.headingRad, 1.4)
                ) {
                    this.deactivate(t);
                    continue;
                }
            } else {
                for (let k = 0; k < targetList.length; k++) {
                    const hitRes = targetList[k].testTorpedoHit(t.x, t.y, t.z, 1.4, readOnlyHits);
                    if (hitRes.hit) {
                        this.deactivate(t);
                        onShipHit?.(hitRes, t.x, t.y, t.z);
                        hitAnyShip = true;
                        break;
                    }
                }
            }
            if (hitAnyShip) continue;

            // 2. Checa colisão com rochedos
            for (let j = 0; j < obstacles.length; j++) {
                const obs = obstacles[j];
                const dx = t.x - obs.x;
                const dz = t.z - obs.z;
                const r = obs.radius + 1.0;
                if (dx * dx + dz * dz < r * r) {
                    this.fx.explosion(t.x, t.y, t.z, 0.7);
                    this.deactivate(t);
                    if (!t.visualOnly) {
                        onObstacleHit?.(t.x, t.y, t.z);
                    }
                    break;
                }
            }
        }
    }

    private deactivate(t: ActiveTorpedo): void {
        t.active = false;
        t.root.visible = false;
    }

    private registerGeometries(): void {
        if (this.world.hasGeometry('torp-body')) {
            return;
        }

        this.world.registerGeometry(
            'torp-body',
            buildEllipticalHullZ(
                [
                    [-3.8, 0.08, 0.08],
                    [-3.2, 0.42, 0.42],
                    [2.0, 0.42, 0.42],
                    [3.5, 0.16, 0.16]
                ],
                10
            )
        );
        this.world.registerGeometry(
            'torp-warhead',
            buildEllipticalHullZ(
                [
                    [-3.95, 0.06, 0.06],
                    [-3.15, 0.45, 0.45],
                    [-2.1, 0.44, 0.44]
                ],
                10
            )
        );
        this.world.registerGeometry('torp-box', buildBox(1, 1, 1));
    }

    private createTorpedoNode(): { root: Node3D; prop: Node3D } {
        const root = this.world.addContainer(0, -100, 0);
        root.setScale(TorpedoSystem.SCALE_X, TorpedoSystem.SCALE_Y, TorpedoSystem.SCALE_Z);
        root.cullRadius = Math.ceil(
            4 *
                (Math.max(
                    TorpedoSystem.SCALE_X,
                    TorpedoSystem.SCALE_Y,
                    TorpedoSystem.SCALE_Z
                ) /
                    TorpedoSystem.BASE_MODEL_SCALE)
        );
        root.maxDrawDist = 1100;
        const body = new Node3D('torp-body', 0xa6b2bc);
        const warhead = new Node3D('torp-warhead', 0xd64538);
        const finH = new Node3D('torp-box', 0x525d66).setPosition(0, 0, 2.9).setScale(1.2, 0.1, 0.75);
        finH.maxDrawDist = 360;
        const finV = new Node3D('torp-box', 0x525d66).setPosition(0, 0, 2.9).setScale(0.1, 1.2, 0.75);
        finV.maxDrawDist = 360;

        const prop = new Node3D(null).setPosition(0, 0, 3.6);
        prop.maxDrawDist = 260;
        prop.add([
            new Node3D('torp-box', 0xd6ab4f).setScale(0.9, 0.14, 0.08),
            new Node3D('torp-box', 0xd6ab4f).setScale(0.14, 0.9, 0.08)
        ]);

        root.add([body, warhead, finH, finV, prop]);
        return { root, prop };
    }
}

export type { TargetShip3D };
