import Phaser from 'phaser';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { Effects3D } from '../engine3d/Effects3D';
import { buildEllipticalHullZ } from '../engine3d/Geometry3D';
import type { DeckGunFireRequest } from '../GameTypes';
import { testSubHullCircleHit } from '../net/MultiplayerRules';
import type { ShipHitResult } from './TargetShip3D';
import type { ObstacleCircle } from './TorpedoSystem';

export interface ShellTargetable {
    testShellHit(wx: number, wz: number, blastRadius?: number, dryRun?: boolean): ShipHitResult;
    isNearAimPoint?(wx: number, wz: number, radius: number): boolean;
}

interface ActiveShell {
    node: Node3D;
    active: boolean;
    visualOnly: boolean;
    age: number;
    flightTime: number;
    x0: number;
    y0: number;
    z0: number;
    velocityX: number;
    velocityY: number;
    velocityZ: number;
    trailTimer: number;
}

/**
 * Sistema do Canhão de Convés 88mm SK C/35 (exclusivo de SURFACE):
 * - Renderiza uma prévia balística 3D sutil apenas durante a transição/uso da 88 Cam.
 * - Simula voo balístico com velocidade, elevação e gravidade compartilhadas pela prévia.
 */
export class DeckGunSystem {
    public static readonly MIN_RANGE: number = BALANCE_CONFIG.submarine.deckGun88.minRangeM;
    public static readonly MAX_RANGE: number = BALANCE_CONFIG.submarine.deckGun88.maxRangeM;
    public static readonly MAX_ARC_RAD = Phaser.Math.DegToRad(
        BALANCE_CONFIG.submarine.deckGun88.maxArcDeg
    );
    public static readonly SHELL_SPEED = 112;
    public static readonly GRAVITY = 9.81;
    private static readonly PREVIEW_DOT_COUNT = 12;
    private static readonly IMPACT_RING_DOT_COUNT = 16;
    private static readonly POOL_SIZE = 8;

    public static getElevationForRange(distance: number, muzzleY: number): number {
        const targetRange = Phaser.Math.Clamp(distance, 1, DeckGunSystem.MAX_RANGE);
        let low = Phaser.Math.DegToRad(-30);
        let high = Phaser.Math.DegToRad(35);

        for (let i = 0; i < 20; i++) {
            const middle = (low + high) * 0.5;
            const verticalSpeed = DeckGunSystem.SHELL_SPEED * Math.sin(middle);
            const flightTime = DeckGunSystem.getFlightTime(muzzleY, verticalSpeed);
            const horizontalRange =
                DeckGunSystem.SHELL_SPEED * Math.cos(middle) * flightTime;
            if (horizontalRange < targetRange) {
                low = middle;
            } else {
                high = middle;
            }
        }

        return (low + high) * 0.5;
    }

    private static getFlightTime(muzzleY: number, verticalSpeed: number, waterY = 0): number {
        const height = Math.max(0.05, muzzleY - waterY);
        const root = Math.sqrt(
            verticalSpeed * verticalSpeed + 2 * DeckGunSystem.GRAVITY * height
        );
        const time =
            verticalSpeed >= 0
                ? (verticalSpeed + root) / DeckGunSystem.GRAVITY
                : (2 * height) / (root - verticalSpeed);
        return Math.max(0.02, time);
    }

    private readonly world: ArcadeWorld3D;
    private readonly fx: Effects3D;

    private readonly previewDots: Node3D[] = [];
    private readonly impactRingDots: Node3D[] = [];
    private readonly pool: ActiveShell[] = [];

    constructor(world: ArcadeWorld3D, fx: Effects3D) {
        this.world = world;
        this.fx = fx;

        this.registerGeometries();

        for (let i = 0; i < DeckGunSystem.PREVIEW_DOT_COUNT; i++) {
            const dot = world.addMesh('gun88-arc-marker', 0xffb84d);
            dot.unlit = true;
            dot.alpha = 0;
            dot.visible = false;
            this.previewDots.push(dot);
        }
        for (let i = 0; i < DeckGunSystem.IMPACT_RING_DOT_COUNT; i++) {
            const dot = world.addMesh('gun88-arc-marker', 0xffc66e);
            dot.unlit = true;
            dot.alpha = 0;
            dot.visible = false;
            this.impactRingDots.push(dot);
        }

        for (let i = 0; i < DeckGunSystem.POOL_SIZE; i++) {
            const node = world.addMesh('gun88-shell', 0xffe484);
            node.unlit = true;
            node.visible = false;
            this.pool.push({
                node,
                active: false,
                visualOnly: false,
                age: 0,
                flightTime: 1,
                x0: 0,
                y0: 0,
                z0: 0,
                velocityX: 0,
                velocityY: 0,
                velocityZ: 0,
                trailTimer: 0
            });
        }
    }

    public fire(req: DeckGunFireRequest & { elevationRad: number }): void {
        let slot = this.pool.find((s) => !s.active);
        if (!slot) {
            slot = this.pool[0];
        }

        const relativeBearing = Math.atan2(
            req.targetX - req.muzzleX,
            -(req.targetZ - req.muzzleZ)
        );
        const elevation = Phaser.Math.Clamp(req.elevationRad, Phaser.Math.DegToRad(-30), Phaser.Math.DegToRad(35));
        const horizontalSpeed = DeckGunSystem.SHELL_SPEED * Math.cos(elevation);
        const flightTime = DeckGunSystem.getFlightTime(
            req.muzzleY,
            DeckGunSystem.SHELL_SPEED * Math.sin(elevation)
        );
        slot.active = true;
        slot.visualOnly = false;
        slot.age = 0;
        slot.flightTime = flightTime;
        slot.x0 = req.muzzleX;
        slot.y0 = req.muzzleY;
        slot.z0 = req.muzzleZ;
        slot.velocityX = Math.sin(relativeBearing) * horizontalSpeed;
        slot.velocityY = DeckGunSystem.SHELL_SPEED * Math.sin(elevation);
        slot.velocityZ = -Math.cos(relativeBearing) * horizontalSpeed;
        slot.trailTimer = 0;

        slot.node.visible = true;
        slot.node.setPosition(req.muzzleX, req.muzzleY, req.muzzleZ);
    }

    /** Dispara um projétil 88mm apenas visual (sem dano local) para jogadores remotos. */
    public fireVisual(
        muzzleX: number,
        muzzleY: number,
        muzzleZ: number,
        bearingRad: number,
        elevationRad: number
    ): void {
        let slot = this.pool.find((s) => !s.active);
        if (!slot) {
            slot = this.pool[0];
        }

        const elevation = Phaser.Math.Clamp(
            elevationRad,
            Phaser.Math.DegToRad(-30),
            Phaser.Math.DegToRad(35)
        );
        const horizontalSpeed = DeckGunSystem.SHELL_SPEED * Math.cos(elevation);
        const flightTime = DeckGunSystem.getFlightTime(
            muzzleY,
            DeckGunSystem.SHELL_SPEED * Math.sin(elevation)
        );
        slot.active = true;
        slot.visualOnly = true;
        slot.age = 0;
        slot.flightTime = flightTime;
        slot.x0 = muzzleX;
        slot.y0 = muzzleY;
        slot.z0 = muzzleZ;
        slot.velocityX = Math.sin(bearingRad) * horizontalSpeed;
        slot.velocityY = DeckGunSystem.SHELL_SPEED * Math.sin(elevation);
        slot.velocityZ = -Math.cos(bearingRad) * horizontalSpeed;
        slot.trailTimer = 0;

        slot.node.visible = true;
        slot.node.setPosition(muzzleX, muzzleY, muzzleZ);
    }

    public updateGunnerPreview(
        pose: DeckGunFireRequest & { elevationRad: number },
        blend: number
    ): void {
        if (blend <= 0.35) {
            this.hideGunnerPreview();
            return;
        }

        const transition = Phaser.Math.Clamp((blend - 0.35) / 0.65, 0, 1);
        const eased = transition * transition * (3 - 2 * transition);
        const alpha = eased * 0.38;
        const elevation = Phaser.Math.Clamp(
            pose.elevationRad,
            Phaser.Math.DegToRad(-30),
            Phaser.Math.DegToRad(35)
        );
        const relativeBearing = Math.atan2(
            pose.targetX - pose.muzzleX,
            -(pose.targetZ - pose.muzzleZ)
        );
        const horizontalSpeed = DeckGunSystem.SHELL_SPEED * Math.cos(elevation);
        const velocityX = Math.sin(relativeBearing) * horizontalSpeed;
        const velocityY = DeckGunSystem.SHELL_SPEED * Math.sin(elevation);
        const velocityZ = -Math.cos(relativeBearing) * horizontalSpeed;
        const flightTimeToSeaLevel = DeckGunSystem.getFlightTime(pose.muzzleY, velocityY);
        let flightTime = flightTimeToSeaLevel;
        let impactX = pose.muzzleX + velocityX * flightTime;
        let impactZ = pose.muzzleZ + velocityZ * flightTime;
        let impactY = this.world.getWaveHeightAt(impactX, impactZ);
        flightTime = Math.min(
            flightTimeToSeaLevel,
            DeckGunSystem.getFlightTime(pose.muzzleY, velocityY, impactY)
        );
        impactX = pose.muzzleX + velocityX * flightTime;
        impactZ = pose.muzzleZ + velocityZ * flightTime;
        impactY = this.world.getWaveHeightAt(impactX, impactZ);

        const horizontalRange = horizontalSpeed * flightTime;
        const endProgress = 0.96;
        const startProgress =
            horizontalRange >= 45
                ? Math.min(endProgress - 0.06, Math.max(0.18, 45 / horizontalRange))
                : 0.18;
        const markerScale = 0.045 + 0.045 * eased;
        for (let i = 0; i < this.previewDots.length; i++) {
            const progress = Phaser.Math.Linear(
                startProgress,
                endProgress,
                i / (this.previewDots.length - 1)
            );
            const t = flightTime * progress;
            const dot = this.previewDots[i];
            dot.visible = true;
            dot.alpha = alpha;
            const scale = markerScale * (0.62 + progress * 0.38);
            dot.setScale(scale, scale, scale);
            dot.setPosition(
                pose.muzzleX + velocityX * t,
                pose.muzzleY + velocityY * t - 0.5 * DeckGunSystem.GRAVITY * t * t,
                pose.muzzleZ + velocityZ * t
            );
        }

        const ringRadius = 3.8 * (0.72 + eased * 0.28);
        const ringScale = 0.12 * (0.72 + eased * 0.28);
        for (let i = 0; i < this.impactRingDots.length; i++) {
            const angle = (i / this.impactRingDots.length) * Math.PI * 2;
            const dot = this.impactRingDots[i];
            dot.visible = true;
            dot.alpha = alpha * 0.8;
            dot.setScale(ringScale, ringScale, ringScale);
            dot.setPosition(
                impactX + Math.cos(angle) * ringRadius,
                impactY + ringScale * 0.55 + 0.01,
                impactZ + Math.sin(angle) * ringRadius
            );
        }
    }

    // Mantém a API legada do FireControlSystem sem voltar a desenhar a mira 3D no mar.
    public updateSight(
        _visible: boolean,
        _mountX: number,
        _mountY: number,
        _mountZ: number,
        _targetX: number,
        _targetZ: number,
        _onTarget: boolean,
        _timeSec: number
    ): void {}

    public updateDesiredAim(
        _visible: boolean,
        _targetX: number,
        _targetZ: number,
        _timeSec: number
    ): void {}

    private hideGunnerPreview(): void {
        for (let i = 0; i < this.previewDots.length; i++) {
            this.previewDots[i].visible = false;
        }
        for (let i = 0; i < this.impactRingDots.length; i++) {
            this.impactRingDots[i].visible = false;
        }
    }

    public updateProjectiles(
        dt: number,
        targets: ShellTargetable[],
        obstacles: ObstacleCircle[],
        onShipHit?: (res: ShipHitResult, x: number, z: number) => void,
        onWaterSplash?: (x: number, z: number) => void,
        onObstacleHit?: (x: number, z: number) => void,
        localSub?: { x: number; y: number; z: number; headingRad: number; depthM: number },
        readOnlyHits = false
    ): void {
        for (let i = 0; i < this.pool.length; i++) {
            const s = this.pool[i];
            if (!s.active) continue;

            s.age += dt;
            const time = Math.min(s.age, s.flightTime);
            const x = s.x0 + s.velocityX * time;
            const z = s.z0 + s.velocityZ * time;
            const y =
                s.y0 +
                s.velocityY * time -
                0.5 * DeckGunSystem.GRAVITY * time * time;

            const verticalSpeed = s.velocityY - DeckGunSystem.GRAVITY * time;
            const heading = Math.atan2(s.velocityX, -s.velocityZ);
            const pitch = Math.atan2(verticalSpeed, Math.hypot(s.velocityX, s.velocityZ));

            s.node.setPosition(x, y, z);
            s.node.setRotation(pitch, -heading, 0);

            s.trailTimer += dt;
            const distCamSq =
                (x - this.world.cameraEye.x) * (x - this.world.cameraEye.x) +
                (z - this.world.cameraEye.z) * (z - this.world.cameraEye.z);
            if (s.trailTimer >= 0.028 && distCamSq <= 620 * 620) {
                s.trailTimer = 0;
                this.fx.spawn('smoke', {
                    x,
                    y,
                    z,
                    life: 0.45,
                    s0: 0.22,
                    s1: 0.55,
                    a0: 0.35,
                    color: 0xd8c394
                });
            }

            // Verifica colisão intermediária com rochedos altos
            let hitObstacle = false;
            if (y < 9) {
                for (let j = 0; j < obstacles.length; j++) {
                    const obs = obstacles[j];
                    const r = obs.radius;
                    if ((x - obs.x) * (x - obs.x) + (z - obs.z) * (z - obs.z) < r * r) {
                        this.fx.surfaceExplosion(x, z, 0.45);
                        onObstacleHit?.(x, z);
                        this.deactivate(s);
                        hitObstacle = true;
                        break;
                    }
                }
            }
            if (hitObstacle) continue;

            if (
                s.visualOnly &&
                localSub &&
                localSub.depthM < 2.0 &&
                y <= localSub.y + 4.5 &&
                testSubHullCircleHit(x, z, localSub.x, localSub.z, localSub.headingRad, 4.4)
            ) {
                this.deactivate(s);
                continue;
            }

            const waterY = this.world.getWaveHeightAt(x, z);
            if (y <= waterY || s.age >= s.flightTime) {
                this.deactivate(s);
                if (s.visualOnly) {
                    this.fx.splash(x, z, 0.85);
                    continue;
                }
                let hitShip = false;
                for (let k = 0; k < targets.length; k++) {
                    const res = targets[k].testShellHit(x, z, 4.4, readOnlyHits);
                    if (res.hit) {
                        hitShip = true;
                        onShipHit?.(res, x, z);
                        break;
                    }
                }
                if (!hitShip) {
                    this.fx.splash(x, z, 0.9);
                    onWaterSplash?.(x, z);
                }
            }
        }
    }

    private deactivate(s: ActiveShell): void {
        s.active = false;
        s.node.visible = false;
    }

    private registerGeometries(): void {
        if (!this.world.hasGeometry('gun88-arc-marker')) {
            this.world.registerGeometry(
                'gun88-arc-marker',
                buildEllipticalHullZ(
                    [
                        [-0.55, 0.05, 0.05],
                        [-0.3, 0.55, 0.55],
                        [0.3, 0.55, 0.55],
                        [0.55, 0.05, 0.05]
                    ],
                    8
                )
            );
        }
        if (!this.world.hasGeometry('gun88-shell')) {
            this.world.registerGeometry(
                'gun88-shell',
                buildEllipticalHullZ(
                    [
                        [-1.1, 0.05, 0.05],
                        [-0.4, 0.26, 0.26],
                        [0.9, 0.24, 0.24]
                    ],
                    8
                )
            );
        }
    }
}
