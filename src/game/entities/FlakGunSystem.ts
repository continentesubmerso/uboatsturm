import { BALANCE_CONFIG } from '../config/balanceConfig';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { Effects3D } from '../engine3d/Effects3D';
import { buildBox } from '../engine3d/Geometry3D';
import type { FlakFireRequest, FlakHitResult } from '../GameTypes';
import { testSubHullCircleHit } from '../net/MultiplayerRules';
import { Catalina3D } from './Catalina3D';
import type { RemoteSubmarine3D } from './RemoteSubmarine3D';

interface FlakRound {
    node: Node3D;
    active: boolean;
    visualOnly: boolean;
    age: number;
    distance: number;
    previousX: number;
    previousY: number;
    previousZ: number;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
}

export class FlakGunSystem {
    private static readonly POOL_SIZE = 32;
    private static readonly SUBSTEP_SEC = 0.012;
    private static readonly PROJECTILE_RADIUS = 0.42;
    private readonly world: ArcadeWorld3D;
    private readonly fx: Effects3D;
    private readonly rounds: FlakRound[] = [];
    private readonly hitPosition = { x: 0, y: 0, z: 0 };
    private readonly splashSpawn = {
        x: 0,
        y: 0,
        z: 0,
        life: 0.36,
        s0: 0.12,
        s1: 0.42,
        a0: 0.62,
        color: 0xd7f2f4
    };
    private nextRound = 0;

    constructor(world: ArcadeWorld3D, fx: Effects3D) {
        this.world = world;
        this.fx = fx;
        if (!world.hasGeometry('flak20-tracer')) {
            world.registerGeometry('flak20-tracer', buildBox(0.11, 0.11, 1.65));
        }

        for (let i = 0; i < FlakGunSystem.POOL_SIZE; i++) {
            const node = world.addMesh(
                'flak20-tracer',
                i % 2 === 0 ? 0xffc64a : 0xff762b
            );
            node.unlit = true;
            node.visible = false;
            node.cullRadius = 3;
            node.maxDrawDist = BALANCE_CONFIG.submarine.flak20.maxRangeM + 80;
            this.rounds.push({
                node,
                active: false,
                visualOnly: false,
                age: 0,
                distance: 0,
                previousX: 0,
                previousY: 0,
                previousZ: 0,
                x: 0,
                y: 0,
                z: 0,
                vx: 0,
                vy: 0,
                vz: 0
            });
        }
    }

    public fire(request: FlakFireRequest): void {
        const round = this.rounds[this.nextRound];
        this.nextRound = (this.nextRound + 1) % this.rounds.length;
        round.active = true;
        round.visualOnly = false;
        round.age = 0;
        round.distance = 0;
        round.x = request.x;
        round.y = request.y;
        round.z = request.z;
        round.previousX = request.x;
        round.previousY = request.y;
        round.previousZ = request.z;
        round.vx = request.dirX * BALANCE_CONFIG.submarine.flak20.muzzleSpeedMps;
        round.vy = request.dirY * BALANCE_CONFIG.submarine.flak20.muzzleSpeedMps;
        round.vz = request.dirZ * BALANCE_CONFIG.submarine.flak20.muzzleSpeedMps;
        round.node.setPosition(round.x, round.y, round.z);
        round.node.visible = true;
        this.setRoundRotation(round);
    }

    /** Dispara um traçante 20mm apenas visual (sem dano local) para jogadores remotos. */
    public fireVisual(
        x: number,
        y: number,
        z: number,
        dirX: number,
        dirY: number,
        dirZ: number
    ): void {
        const round = this.rounds[this.nextRound];
        this.nextRound = (this.nextRound + 1) % this.rounds.length;
        round.active = true;
        round.visualOnly = true;
        round.age = 0;
        round.distance = 0;
        round.x = x;
        round.y = y;
        round.z = z;
        round.previousX = x;
        round.previousY = y;
        round.previousZ = z;
        round.vx = dirX * BALANCE_CONFIG.submarine.flak20.muzzleSpeedMps;
        round.vy = dirY * BALANCE_CONFIG.submarine.flak20.muzzleSpeedMps;
        round.vz = dirZ * BALANCE_CONFIG.submarine.flak20.muzzleSpeedMps;
        round.node.setPosition(round.x, round.y, round.z);
        round.node.visible = true;
        this.setRoundRotation(round);
    }

    public update(
        dt: number,
        targets: readonly Catalina3D[],
        subX: number,
        subZ: number,
        onHit: (result: FlakHitResult, x: number, y: number, z: number) => void,
        remoteSubs?: readonly RemoteSubmarine3D[],
        onRemoteSubHit?: (remote: RemoteSubmarine3D, x: number, z: number) => void,
        localSub?: { x: number; y: number; z: number; headingRad: number; depthM: number },
        readOnlyHits = false
    ): void {
        if (dt <= 0) return;
        const steps = Math.max(1, Math.ceil(dt / FlakGunSystem.SUBSTEP_SEC));
        const stepDt = dt / steps;
        const gravity = BALANCE_CONFIG.submarine.flak20.gravityMps2;
        const maxRange = BALANCE_CONFIG.submarine.flak20.maxRangeM;

        for (let i = 0; i < this.rounds.length; i++) {
            const round = this.rounds[i];
            if (!round.active) continue;

            for (let step = 0; step < steps; step++) {
                round.age += stepDt;
                round.previousX = round.x;
                round.previousY = round.y;
                round.previousZ = round.z;
                round.vy -= gravity * stepDt;
                round.x += round.vx * stepDt;
                round.y += round.vy * stepDt;
                round.z += round.vz * stepDt;
                round.distance += Math.hypot(
                    round.x - round.previousX,
                    round.y - round.previousY,
                    round.z - round.previousZ
                );

                let hit: FlakHitResult | null = null;
                if (!round.visualOnly) {
                    for (let t = 0; t < targets.length; t++) {
                        const target = targets[t];
                        if (!target.isInScene) continue;
                        hit = target.testFlakSegmentHit(
                            round.previousX,
                            round.previousY,
                            round.previousZ,
                            round.x,
                            round.y,
                            round.z,
                            FlakGunSystem.PROJECTILE_RADIUS,
                            subX,
                            subZ,
                            this.hitPosition,
                            readOnlyHits
                        );
                        if (hit) break;
                    }
                }
                if (hit) {
                    round.active = false;
                    round.node.visible = false;
                    onHit(
                        hit,
                        this.hitPosition.x,
                        this.hitPosition.y,
                        this.hitPosition.z
                    );
                    break;
                }

                if (round.visualOnly) {
                    if (
                        localSub &&
                        localSub.depthM < 2.0 &&
                        round.y >= localSub.y - 0.5 &&
                        round.y <= localSub.y + 4.5 &&
                        testSubHullCircleHit(
                            round.x,
                            round.z,
                            localSub.x,
                            localSub.z,
                            localSub.headingRad,
                            0.6
                        )
                    ) {
                        round.active = false;
                        round.node.visible = false;
                        break;
                    }
                } else if (remoteSubs && onRemoteSubHit) {
                    let hitRemote = false;
                    for (let r = 0; r < remoteSubs.length; r++) {
                        const sub = remoteSubs[r];
                        if (sub.testFlakPointHit(round.x, round.y, round.z)) {
                            round.active = false;
                            round.node.visible = false;
                            onRemoteSubHit(sub, round.x, round.z);
                            hitRemote = true;
                            break;
                        }
                    }
                    if (hitRemote) break;
                }

                const waterY =
                    round.y <= 0.4 ? this.world.getWaveHeightAt(round.x, round.z) : -Infinity;
                if (
                    round.distance >= maxRange ||
                    round.age >= maxRange / BALANCE_CONFIG.submarine.flak20.muzzleSpeedMps ||
                    round.y <= waterY
                ) {
                    round.active = false;
                    round.node.visible = false;
                    if (round.y <= waterY + 0.6) {
                        this.splashSpawn.x = round.x;
                        this.splashSpawn.y = waterY;
                        this.splashSpawn.z = round.z;
                        this.fx.spawn('foam', this.splashSpawn);
                    }
                    break;
                }
            }

            if (round.active) {
                round.node.setPosition(round.x, round.y, round.z);
                this.setRoundRotation(round);
            }
        }
    }

    private setRoundRotation(round: FlakRound): void {
        const yaw = Math.atan2(round.vx, -round.vz);
        const pitch = Math.atan2(round.vy, Math.max(0.5, Math.hypot(round.vx, round.vz)));
        round.node.setRotation(pitch, -yaw, 0);
    }
}
