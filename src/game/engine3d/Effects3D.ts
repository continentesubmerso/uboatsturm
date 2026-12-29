import Phaser from 'phaser';
import { ArcadeWorld3D, Node3D } from './ArcadeWorld3D';
import { buildBox, buildCylinderY, buildEllipticalHullZ } from './Geometry3D';

export type FxKind = 'foam' | 'smoke' | 'fire' | 'spray' | 'debris' | 'bubble';
type FxMode = 'surface' | 'free' | 'bubble' | 'debris';

interface FxParticle {
    node: Node3D;
    active: boolean;
    age: number;
    life: number;
    vx: number;
    vy: number;
    vz: number;
    gravity: number;
    drag: number;
    s0: number;
    s1: number;
    a0: number;
    fadeIn: number;
    c0: number;
    c1: number;
    spinX: number;
    spinZ: number;
    wobble: number;
}

export interface FxSpawnConfig {
    x: number;
    y: number;
    z: number;
    vx?: number;
    vy?: number;
    vz?: number;
    life: number;
    s0: number;
    s1?: number;
    a0?: number;
    gravity?: number;
    drag?: number;
    fadeIn?: number;
    color?: number;
    colorEnd?: number;
    spinX?: number;
    spinZ?: number;
    /** Proporção x/y/z da escala (destroços) */
    aspect?: [number, number, number];
}

interface FxPool {
    mode: FxMode;
    defaultColor: number;
    particles: FxParticle[];
    cursor: number;
}

const POOL_SPECS: Record<
    FxKind,
    { geometry: string; color: number; unlit: boolean; mode: FxMode; size: number; maxDrawDist: number }
> = {
    foam: { geometry: 'fx-disc', color: 0xe6f8ff, unlit: true, mode: 'surface', size: 180, maxDrawDist: 780 },
    smoke: { geometry: 'fx-puff', color: 0x2c3237, unlit: false, mode: 'free', size: 130, maxDrawDist: 1650 },
    fire: { geometry: 'fx-puff', color: 0xffa040, unlit: true, mode: 'free', size: 88, maxDrawDist: 1350 },
    spray: { geometry: 'fx-puff', color: 0xeaf6ff, unlit: true, mode: 'free', size: 156, maxDrawDist: 1450 },
    debris: { geometry: 'fx-box', color: 0x3a3f44, unlit: false, mode: 'debris', size: 42, maxDrawDist: 1150 },
    bubble: { geometry: 'fx-puff', color: 0xc4ecff, unlit: true, mode: 'bubble', size: 220, maxDrawDist: 650 }
};

const rnd = Phaser.Math.FloatBetween;

/**
 * Sistema de partículas 3D com pools fixos (zero alocação durante o jogo).
 * Cada partícula é um Node3D simples desenhado pelo ArcadeWorld3D.
 */
export interface IEffects {
    spawn(kind: FxKind, cfg: FxSpawnConfig): void;
    update(dt: number): void;
    explosion(x: number, y: number, z: number, power?: number): void;
    surfaceExplosion(x: number, z: number, power?: number): void;
    underwaterExplosion(x: number, y: number, z: number, power?: number): void;
    splash(x: number, z: number, power?: number): void;
    strafingSplash(x: number, z: number): void;
    tallWaterSplash(x: number, z: number, power?: number): void;
    aerialBombPlume(x: number, z: number, power?: number): void;
    hullSparkHit(x: number, y: number, z: number, power?: number): void;
    bubbleBurst(x: number, y: number, z: number, count: number, spread?: number): void;
}

export class Effects3D implements IEffects {
    private readonly world: ArcadeWorld3D;
    private readonly pools = new Map<FxKind, FxPool>();
    private readonly poolList: FxPool[] = [];
    private readonly poolIsFire: boolean[] = [];

    constructor(world: ArcadeWorld3D) {
        this.world = world;

        if (!world.hasGeometry('fx-disc')) {
            world.registerGeometry('fx-disc', buildCylinderY(1, 1, 0.12, 8));
            world.registerGeometry(
                'fx-puff',
                buildEllipticalHullZ(
                    [
                        [-1.0, 0.18, 0.18],
                        [-0.55, 0.85, 0.85],
                        [0.55, 0.85, 0.85],
                        [1.0, 0.18, 0.18]
                    ],
                    7
                )
            );
            world.registerGeometry('fx-box', buildBox(1, 1, 1));
        }

        (Object.keys(POOL_SPECS) as FxKind[]).forEach((kind) => {
            const spec = POOL_SPECS[kind];
            const particles: FxParticle[] = [];
            for (let i = 0; i < spec.size; i++) {
                const node = world.addMesh(spec.geometry, spec.color);
                node.unlit = spec.unlit;
                node.maxDrawDist = spec.maxDrawDist;
                node.visible = false;
                node.alpha = 0;
                particles.push({
                    node,
                    active: false,
                    age: 0,
                    life: 1,
                    vx: 0,
                    vy: 0,
                    vz: 0,
                    gravity: 0,
                    drag: 0,
                    s0: 1,
                    s1: 1,
                    a0: 1,
                    fadeIn: 0,
                    c0: spec.color,
                    c1: -1,
                    spinX: 0,
                    spinZ: 0,
                    wobble: 0
                });
            }
            const pool: FxPool = {
                mode: spec.mode,
                defaultColor: spec.color,
                particles,
                cursor: 0
            };
            this.pools.set(kind, pool);
            this.poolList.push(pool);
            this.poolIsFire.push(kind === 'fire');
        });
    }

    public spawn(kind: FxKind, cfg: FxSpawnConfig): void {
        const pool = this.pools.get(kind);
        if (!pool) return;

        // Round-robin: se o pool estiver cheio, reaproveita a partícula mais antiga
        const p = pool.particles[pool.cursor];
        pool.cursor = (pool.cursor + 1) % pool.particles.length;

        p.active = true;
        p.age = 0;
        p.life = Math.max(0.05, cfg.life);
        p.vx = cfg.vx ?? 0;
        p.vy = cfg.vy ?? 0;
        p.vz = cfg.vz ?? 0;
        p.gravity = cfg.gravity ?? 0;
        p.drag = cfg.drag ?? 0;
        p.s0 = cfg.s0;
        p.s1 = cfg.s1 ?? cfg.s0;
        p.a0 = cfg.a0 ?? 1;
        p.fadeIn = cfg.fadeIn ?? 0;
        p.c0 = cfg.color ?? pool.defaultColor;
        p.c1 = cfg.colorEnd ?? -1;
        p.spinX = cfg.spinX ?? 0;
        p.spinZ = cfg.spinZ ?? 0;
        p.wobble = Math.random() * Math.PI * 2;

        const n = p.node;
        n.visible = true;
        n.color = p.c0;
        n.alpha = p.fadeIn > 0 ? 0.01 : p.a0;
        n.cullRadius = Math.max(2.5, Math.max(p.s0, p.s1) * 1.8);
        n.setPosition(cfg.x, cfg.y, cfg.z);
        n.setRotation(0, Math.random() * Math.PI * 2, 0);

        if (pool.mode === 'debris') {
            const [ax, ay, az] = cfg.aspect ?? [1, 1, 1];
            n.setScale(cfg.s0 * ax, cfg.s0 * ay, cfg.s0 * az);
        } else if (pool.mode === 'surface') {
            n.setScale(cfg.s0, 1, cfg.s0);
        } else {
            n.setScale(cfg.s0, cfg.s0, cfg.s0);
        }
    }

    public update(dt: number): void {
        const camX = this.world.cameraEye.x;
        const camZ = this.world.cameraEye.z;
        const waveSampleDistSq = 460 * 460;

        for (let pIdx = 0; pIdx < this.poolList.length; pIdx++) {
            const pool = this.poolList[pIdx];
            const isFire = this.poolIsFire[pIdx];
            for (let i = 0; i < pool.particles.length; i++) {
                const p = pool.particles[i];
                if (!p.active) continue;

                p.age += dt;
                if (p.age >= p.life) {
                    this.kill(p);
                    continue;
                }

                const t = p.age / p.life;
                const n = p.node;
                const dragK = p.drag > 0 ? Math.exp(-p.drag * dt) : 1;
                p.vx *= dragK;
                p.vz *= dragK;

                switch (pool.mode) {
                    case 'surface': {
                        n.x += p.vx * dt;
                        n.z += p.vz * dt;
                        const dxC = n.x - camX;
                        const dzC = n.z - camZ;
                        n.y =
                            dxC * dxC + dzC * dzC <= waveSampleDistSq
                                ? this.world.getWaveHeightAt(n.x, n.z) + 0.12
                                : 0.12;
                        const s = p.s0 + (p.s1 - p.s0) * t;
                        n.setScale(s, 1, s);
                        break;
                    }
                    case 'free': {
                        p.vy = p.vy * dragK + p.gravity * dt;
                        n.x += p.vx * dt;
                        n.y += p.vy * dt;
                        n.z += p.vz * dt;
                        const s = p.s0 + (p.s1 - p.s0) * t;
                        n.setScale(s, s, s);
                        if (p.gravity < 0 && p.vy < 0 && n.y < this.world.getWaveHeightAt(n.x, n.z) - 0.4) {
                            this.kill(p);
                            continue;
                        }
                        break;
                    }
                    case 'bubble': {
                        p.vy += (2.4 - p.vy) * Math.min(1, 1.8 * dt);
                        p.wobble += dt * 7;
                        n.x += (p.vx + Math.sin(p.wobble) * 0.35) * dt;
                        n.y += p.vy * dt;
                        n.z += (p.vz + Math.cos(p.wobble) * 0.35) * dt;
                        const s = p.s0 + (p.s1 - p.s0) * t;
                        n.setScale(s, s, s);
                        if (n.y >= this.world.getWaveHeightAt(n.x, n.z) - 0.15) {
                            this.kill(p);
                            continue;
                        }
                        break;
                    }
                    case 'debris': {
                        p.vy += p.gravity * dt;
                        n.x += p.vx * dt;
                        n.y += p.vy * dt;
                        n.z += p.vz * dt;
                        n.rotationX += p.spinX * dt;
                        n.rotationZ += p.spinZ * dt;
                        if (p.vy < 0 && n.y < this.world.getWaveHeightAt(n.x, n.z)) {
                            this.splash(n.x, n.z, 0.35);
                            this.kill(p);
                            continue;
                        }
                        break;
                    }
                }

                if (pool.mode === 'debris') {
                    n.alpha = t > 0.85 ? Math.max(0.02, (1 - t) / 0.15) : 1;
                } else {
                    const fade = p.fadeIn > 0 ? Math.min(1, t / p.fadeIn) : 1;
                    const tail = isFire ? 1 - t : Math.pow(1 - t, 1.4);
                    n.alpha = Math.max(0.01, p.a0 * fade * tail);
                }

                if (p.c1 >= 0) {
                    n.color = lerpColor(p.c0, p.c1, t);
                }
            }
        }
    }

    // ---------------------------------------------------------------------------------
    // Efeitos compostos prontos para o jogo
    // ---------------------------------------------------------------------------------

    /** Explosão de torpedo: escolhe a versão de superfície ou subaquática pela profundidade. */
    public explosion(x: number, y: number, z: number, power = 1): void {
        if (y > -7) {
            this.surfaceExplosion(x, z, power);
        } else {
            this.underwaterExplosion(x, y, z, power);
        }
    }

    public surfaceExplosion(x: number, z: number, power = 1): void {
        const wy = this.world.getWaveHeightAt(x, z);

        // Bola de fogo
        for (let i = 0; i < Math.round(14 * power); i++) {
            this.spawn('fire', {
                x: x + rnd(-3, 3),
                y: wy + rnd(0.5, 4),
                z: z + rnd(-3, 3),
                vx: rnd(-6, 6),
                vy: rnd(4, 13),
                vz: rnd(-6, 6),
                drag: 1.8,
                life: rnd(0.6, 1.15),
                s0: rnd(1.8, 2.8) * power,
                s1: rnd(5, 8) * power,
                a0: 0.95,
                color: 0xffe08a,
                colorEnd: 0xa02a10
            });
        }

        // Coluna d'água (chafariz arcade)
        for (let i = 0; i < Math.round(48 * power); i++) {
            this.spawn('spray', {
                x: x + rnd(-2.5, 2.5),
                y: wy + rnd(0, 2),
                z: z + rnd(-2.5, 2.5),
                vx: rnd(-4.5, 4.5),
                vy: rnd(14, 36) * Math.sqrt(power),
                vz: rnd(-4.5, 4.5),
                gravity: -24,
                life: rnd(1.5, 2.6),
                s0: rnd(1.0, 1.6) * power,
                s1: rnd(2.8, 4.2) * power,
                a0: 0.85
            });
        }

        // Fumaça escura subindo
        for (let i = 0; i < Math.round(16 * power); i++) {
            this.spawn('smoke', {
                x: x + rnd(-4, 4),
                y: wy + rnd(2, 7),
                z: z + rnd(-4, 4),
                vx: rnd(-1.5, 1.5),
                vy: rnd(2, 5.5),
                vz: rnd(-1.5, 1.5),
                life: rnd(4, 7),
                s0: rnd(2.5, 3.5) * power,
                s1: rnd(9, 13) * power,
                a0: 0.55,
                fadeIn: 0.12,
                color: 0x262b2f
            });
        }

        // Destroços girando
        for (let i = 0; i < Math.round(14 * power); i++) {
            this.spawn('debris', {
                x: x + rnd(-2, 2),
                y: wy + rnd(1, 4),
                z: z + rnd(-2, 2),
                vx: rnd(-11, 11),
                vy: rnd(9, 24),
                vz: rnd(-11, 11),
                gravity: -20,
                life: 5,
                s0: rnd(0.6, 1.6),
                spinX: rnd(-8, 8),
                spinZ: rnd(-8, 8),
                aspect: [rnd(0.5, 2.2), rnd(0.2, 0.7), rnd(0.5, 2.6)],
                color: Math.random() > 0.5 ? 0x3a3f44 : 0x5b4a38
            });
        }

        // Anel de choque espumante na água
        const ring = Math.round(22 * power);
        for (let i = 0; i < ring; i++) {
            const a = (i / ring) * Math.PI * 2;
            const sp = rnd(10, 15) * power;
            this.spawn('foam', {
                x: x + Math.cos(a) * 2,
                y: wy,
                z: z + Math.sin(a) * 2,
                vx: Math.cos(a) * sp,
                vz: Math.sin(a) * sp,
                drag: 0.9,
                life: rnd(2.2, 3.2),
                s0: 2 * power,
                s1: 6.5 * power,
                a0: 0.72
            });
        }
    }

    public underwaterExplosion(x: number, y: number, z: number, power = 1): void {
        this.bubbleBurst(x, y, z, Math.round(46 * power), 5 * power);
        for (let i = 0; i < Math.round(10 * power); i++) {
            this.spawn('fire', {
                x: x + rnd(-1.5, 1.5),
                y: y + rnd(-1.5, 1.5),
                z: z + rnd(-1.5, 1.5),
                vx: rnd(-3, 3),
                vy: rnd(-1, 3),
                vz: rnd(-3, 3),
                drag: 3,
                life: rnd(0.25, 0.5),
                s0: 1.5 * power,
                s1: 5 * power,
                a0: 0.9,
                color: 0xfff2c0,
                colorEnd: 0x6fd0ff
            });
        }
        // Domo d'água na superfície acima da detonação
        this.splash(x, z, 0.9 * power);
    }

    /** Respingo pequeno (lançamento de torpedo, queda de destroços). */
    public splash(x: number, z: number, power = 1): void {
        const wy = this.world.getWaveHeightAt(x, z);
        for (let i = 0; i < Math.round(10 * power) + 2; i++) {
            this.spawn('spray', {
                x: x + rnd(-1, 1),
                y: wy + 0.3,
                z: z + rnd(-1, 1),
                vx: rnd(-2.5, 2.5),
                vy: rnd(4, 9) * Math.sqrt(power),
                vz: rnd(-2.5, 2.5),
                gravity: -20,
                life: rnd(0.8, 1.3),
                s0: 0.5 * power + 0.2,
                s1: 1.4 * power + 0.4,
                a0: 0.8
            });
        }
        this.spawn('foam', {
            x,
            y: wy,
            z,
            life: 2.2,
            s0: 1.2 * power + 0.5,
            s1: 4 * power + 1,
            a0: 0.6
        });
    }

    /** Respingo branco leve de rajada de metralhadora na água ao redor do casco. */
    public strafingSplash(x: number, z: number): void {
        const wy = this.world.getWaveHeightAt(x, z);
        for (let i = 0; i < 3; i++) {
            this.spawn('spray', {
                x: x + rnd(-0.35, 0.35),
                y: wy + 0.18,
                z: z + rnd(-0.35, 0.35),
                vx: rnd(-1.1, 1.1),
                vy: rnd(5.5, 11.5),
                vz: rnd(-1.1, 1.1),
                gravity: -24,
                life: rnd(0.42, 0.72),
                s0: rnd(0.24, 0.38),
                s1: rnd(0.65, 0.95),
                a0: 0.88,
                color: 0xf4fbff
            });
        }
        this.spawn('foam', {
            x,
            y: wy,
            z,
            life: 1.1,
            s0: 0.45,
            s1: 1.55,
            a0: 0.58,
            color: 0xf0fbff
        });
    }

    /** Coluna alta e estilizada de splash branco em low-poly (impacto de canhão naval na água). */
    public tallWaterSplash(x: number, z: number, power = 1): void {
        const wy = this.world.getWaveHeightAt(x, z);
        const count = Math.round(14 * power);
        for (let i = 0; i < count; i++) {
            const core = i < count * 0.65;
            this.spawn('spray', {
                x: x + rnd(-0.9, 0.9) * power,
                y: wy + rnd(0.2, 1.4),
                z: z + rnd(-0.9, 0.9) * power,
                vx: rnd(core ? -1.4 : -3.2, core ? 1.4 : 3.2),
                vy: rnd(core ? 15 : 8, core ? 29 : 16) * Math.sqrt(power),
                vz: rnd(core ? -1.4 : -3.2, core ? 1.4 : 3.2),
                gravity: -23,
                life: rnd(1.05, 1.85),
                s0: rnd(0.55, 0.95) * power,
                s1: rnd(1.6, 2.7) * power,
                a0: 0.9,
                color: 0xf2faff
            });
        }
        for (let i = 0; i < 4; i++) {
            const ang = (i / 4) * Math.PI * 2 + rnd(-0.3, 0.3);
            this.spawn('foam', {
                x: x + Math.cos(ang) * 0.8,
                y: wy,
                z: z + Math.sin(ang) * 0.8,
                vx: Math.cos(ang) * rnd(2.2, 4.2) * power,
                vz: Math.sin(ang) * rnd(2.2, 4.2) * power,
                drag: 1.2,
                life: rnd(1.6, 2.4),
                s0: 1.1 * power,
                s1: 3.8 * power,
                a0: 0.72,
                color: 0xeefbff
            });
        }
    }

    /** Coluna alta de espuma e explosão de bomba/carga aérea ao atingir o mar. */
    public aerialBombPlume(x: number, z: number, power = 1): void {
        const wy = this.world.getWaveHeightAt(x, z);

        // Clarão curto na linha d'água
        for (let i = 0; i < 7; i++) {
            this.spawn('fire', {
                x: x + rnd(-1.6, 1.6),
                y: wy + rnd(0.2, 2.2),
                z: z + rnd(-1.6, 1.6),
                vx: rnd(-3.5, 3.5),
                vy: rnd(3, 9),
                vz: rnd(-3.5, 3.5),
                drag: 2.4,
                life: rnd(0.35, 0.7),
                s0: rnd(1.2, 2.0) * power,
                s1: rnd(3.2, 5.2) * power,
                a0: 0.92,
                color: 0xffe89e,
                colorEnd: 0xb83818
            });
        }

        // Coluna vertical alta de espuma/água em low-poly
        const plumeCount = Math.round(24 * power);
        for (let i = 0; i < plumeCount; i++) {
            const central = i < plumeCount * 0.7;
            this.spawn('spray', {
                x: x + rnd(-1.5, 1.5) * power,
                y: wy + rnd(0, 2.2),
                z: z + rnd(-1.5, 1.5) * power,
                vx: rnd(central ? -1.8 : -4.5, central ? 1.8 : 4.5),
                vy: rnd(central ? 19 : 11, central ? 38 : 22) * Math.sqrt(power),
                vz: rnd(central ? -1.8 : -4.5, central ? 1.8 : 4.5),
                gravity: -24,
                life: rnd(1.35, 2.35),
                s0: rnd(0.9, 1.5) * power,
                s1: rnd(2.4, 3.9) * power,
                a0: 0.9,
                color: 0xf0f9ff
            });
        }

        // Anel espumante de choque na superfície
        const ring = 10;
        for (let i = 0; i < ring; i++) {
            const a = (i / ring) * Math.PI * 2;
            const sp = rnd(6.5, 10.5) * power;
            this.spawn('foam', {
                x: x + Math.cos(a) * 1.4,
                y: wy,
                z: z + Math.sin(a) * 1.4,
                vx: Math.cos(a) * sp,
                vz: Math.sin(a) * sp,
                drag: 1.0,
                life: rnd(1.8, 2.7),
                s0: 1.5 * power,
                s1: 5.2 * power,
                a0: 0.75
            });
        }

        for (let i = 0; i < 6; i++) {
            this.spawn('smoke', {
                x: x + rnd(-2, 2),
                y: wy + rnd(1.5, 4.5),
                z: z + rnd(-2, 2),
                vx: rnd(-1.2, 1.2),
                vy: rnd(2.2, 4.6),
                vz: rnd(-1.2, 1.2),
                life: rnd(2.2, 3.8),
                s0: 1.6 * power,
                s1: 5.8 * power,
                a0: 0.46,
                fadeIn: 0.1,
                color: 0x384148
            });
        }
    }

    /** Impacto direto no casco metálico: clarão, faíscas quentes e fumaça curta. */
    public hullSparkHit(x: number, y: number, z: number, power = 1): void {
        for (let i = 0; i < 6; i++) {
            this.spawn('fire', {
                x: x + rnd(-0.4, 0.4),
                y: y + rnd(0, 0.5),
                z: z + rnd(-0.4, 0.4),
                vx: rnd(-4, 4) * power,
                vy: rnd(2, 6.5) * power,
                vz: rnd(-4, 4) * power,
                drag: 3.2,
                life: rnd(0.16, 0.34),
                s0: 0.45 * power,
                s1: 1.45 * power,
                a0: 0.96,
                color: 0xfff4b2,
                colorEnd: 0xd94814
            });
        }
        // Faíscas metálicas incandescentes saltando do convés
        for (let i = 0; i < 8; i++) {
            this.spawn('debris', {
                x: x + rnd(-0.3, 0.3),
                y: y + 0.35,
                z: z + rnd(-0.3, 0.3),
                vx: rnd(-8, 8) * power,
                vy: rnd(5, 13) * power,
                vz: rnd(-8, 8) * power,
                gravity: -24,
                life: rnd(0.45, 0.85),
                s0: rnd(0.16, 0.32),
                spinX: rnd(-12, 12),
                spinZ: rnd(-12, 12),
                aspect: [1.8, 0.45, 0.45],
                color: i % 2 === 0 ? 0xffd166 : 0xff7b29
            });
        }
        for (let i = 0; i < 4; i++) {
            this.spawn('smoke', {
                x: x + rnd(-0.5, 0.5),
                y: y + 0.6,
                z: z + rnd(-0.5, 0.5),
                vx: rnd(-1.2, 1.2),
                vy: rnd(1.8, 3.6),
                vz: rnd(-1.2, 1.2),
                life: rnd(1.1, 1.9),
                s0: 0.5 * power,
                s1: 2.1 * power,
                a0: 0.52,
                color: 0x2a3036
            });
        }
    }

    public bubbleBurst(x: number, y: number, z: number, count: number, spread = 1): void {
        for (let i = 0; i < count; i++) {
            this.spawn('bubble', {
                x: x + rnd(-spread, spread),
                y: y + rnd(-spread * 0.5, spread * 0.5),
                z: z + rnd(-spread, spread),
                vx: rnd(-1.2, 1.2) * spread,
                vy: rnd(0.5, 3),
                vz: rnd(-1.2, 1.2) * spread,
                drag: 1.5,
                life: rnd(1.5, 3.2),
                s0: rnd(0.15, 0.35),
                s1: rnd(0.35, 0.7),
                a0: 0.75
            });
        }
    }

    private kill(p: FxParticle): void {
        p.active = false;
        p.node.visible = false;
        p.node.alpha = 0;
    }
}

function lerpColor(a: number, b: number, t: number): number {
    const ar = (a >> 16) & 0xff;
    const ag = (a >> 8) & 0xff;
    const ab = a & 0xff;
    const br = (b >> 16) & 0xff;
    const bg = (b >> 8) & 0xff;
    const bb = b & 0xff;
    const r = Math.round(ar + (br - ar) * t);
    const g = Math.round(ag + (bg - ag) * t);
    const bl = Math.round(ab + (bb - ab) * t);
    return (r << 16) | (g << 8) | bl;
}
