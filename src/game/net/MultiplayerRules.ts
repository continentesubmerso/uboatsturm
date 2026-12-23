import { degToRad } from '../core/MathUtil.js';

export interface SpawnSlotDef {
    readonly x: number;
    readonly z: number;
    readonly headingDeg: number;
}

export interface SpawnPoseOut {
    x: number;
    z: number;
    headingRad: number;
}

export interface SpawnOccupantLike {
    readonly active?: boolean;
    readonly connected?: boolean;
    readonly slotId: number;
    readonly x: number;
    readonly z: number;
}

export interface SeparationDeltaOut {
    dx: number;
    dz: number;
    collided: boolean;
}

export interface CatalinaSectorBound {
    readonly zone: 'US_COAST' | 'MID_ATLANTIC' | 'BISCAY_CHANNEL';
    readonly minX: number;
    readonly maxX: number;
    readonly spawnX: number;
    readonly minZ: number;
    readonly maxZ: number;
}

export const MULTIPLAYER_MAX_PLAYERS = 5;
export const MULTIPLAYER_SPAWN_PROTECTION_SEC = 10;
export const MULTIPLAYER_SPAWN_CLEARANCE_RADIUS_M = 60;
export const MULTIPLAYER_SPAWN_SLOTS: readonly SpawnSlotDef[] = [
    { x: 1000, z: 450, headingDeg: 270 },
    { x: 1040, z: 370, headingDeg: 270 },
    { x: 1040, z: 530, headingDeg: 270 },
    { x: 1080, z: 290, headingDeg: 270 },
    { x: 1080, z: 610, headingDeg: 270 }
];

export const SUB_HULL_CIRCLE_OFFSETS: readonly number[] = [-9.0, 0, 9.0];
export const SUB_HULL_BEAM_RADIUS_M = 2.6;

export const FF_SUB_HIT_RADIUS_M = 45;
export const FF_RENEGADE_THRESHOLD = 6;
export const FF_HUNTED_THRESHOLD = 10;
export const FF_DECAY_INTERVAL_SEC = 120;

export const CATALINA_UNLOCK_MERCHANTS_SUNK = 3;
export const CATALINA_RESPAWN_MIN_SEC = 300;
export const CATALINA_RESPAWN_MAX_SEC = 540;

export const CATALINA_SECTOR_BOUNDS: readonly CatalinaSectorBound[] = [
    { zone: 'US_COAST', minX: -1450, maxX: -756, spawnX: -1350, minZ: -650, maxZ: 650 },
    { zone: 'MID_ATLANTIC', minX: -756, maxX: 756, spawnX: -680, minZ: -650, maxZ: 650 },
    { zone: 'BISCAY_CHANNEL', minX: 756, maxX: 1450, spawnX: 1320, minZ: -650, maxZ: 650 }
];

export function getCatalinaSlotForZone(zone: 'US_COAST' | 'MID_ATLANTIC' | 'BISCAY_CHANNEL'): number {
    if (zone === 'US_COAST') return 0;
    if (zone === 'MID_ATLANTIC') return 1;
    return 2;
}

/**
 * Calcula a posição inicial de spawn para `slotId`, deslocando `-60 m` em `x`
 * enquanto houver outro submarino vivo/conectado a menos de `60 m` (Zero-GC).
 */
export function computeMultiplayerSpawn(
    slotId: number,
    occupants: readonly SpawnOccupantLike[],
    out: SpawnPoseOut
): SpawnPoseOut {
    const safeIdx = ((slotId | 0) % MULTIPLAYER_SPAWN_SLOTS.length + MULTIPLAYER_SPAWN_SLOTS.length) % MULTIPLAYER_SPAWN_SLOTS.length;
    const slot = MULTIPLAYER_SPAWN_SLOTS[safeIdx];
    let sx = slot.x;
    const sz = slot.z;
    const clearanceSq = MULTIPLAYER_SPAWN_CLEARANCE_RADIUS_M * MULTIPLAYER_SPAWN_CLEARANCE_RADIUS_M;

    for (let iter = 0; iter < 6; iter++) {
        let blocked = false;
        for (let i = 0; i < occupants.length; i++) {
            const occ = occupants[i];
            if (occ.slotId === slotId) continue;
            const isPresent = occ.active === true || occ.connected === true;
            if (!isPresent) continue;
            const dx = occ.x - sx;
            const dz = occ.z - sz;
            if (dx * dx + dz * dz < clearanceSq) {
                blocked = true;
                break;
            }
        }
        if (!blocked) break;
        sx -= MULTIPLAYER_SPAWN_CLEARANCE_RADIUS_M;
        if (sx < -1400) {
            sx = -1400;
            break;
        }
    }

    out.x = sx;
    out.z = sz;
    out.headingRad = degToRad(slot.headingDeg);
    return out;
}

/**
 * Colisão longitudinal 3×3 círculos (popa, centro, proa) entre dois cascos de submarinos.
 * Retorna o vetor de separação `(dx, dz)` para afastar o submarino local (Zero-GC).
 */
export function resolveSubHullSeparation(
    selfX: number,
    selfZ: number,
    selfHeadingRad: number,
    otherX: number,
    otherZ: number,
    otherHeadingRad: number,
    out: SeparationDeltaOut
): SeparationDeltaOut {
    const minDist = SUB_HULL_BEAM_RADIUS_M * 2;
    const minDistSq = minDist * minDist;
    const sinL = Math.sin(selfHeadingRad);
    const cosL = Math.cos(selfHeadingRad);
    const sinR = Math.sin(otherHeadingRad);
    const cosR = Math.cos(otherHeadingRad);

    let totalDx = 0;
    let totalDz = 0;
    let collided = false;

    for (let a = 0; a < SUB_HULL_CIRCLE_OFFSETS.length; a++) {
        const offL = SUB_HULL_CIRCLE_OFFSETS[a];
        const lx = selfX + sinL * offL;
        const lz = selfZ - cosL * offL;
        for (let b = 0; b < SUB_HULL_CIRCLE_OFFSETS.length; b++) {
            const offR = SUB_HULL_CIRCLE_OFFSETS[b];
            const rx = otherX + sinR * offR;
            const rz = otherZ - cosR * offR;
            const dx = lx - rx;
            const dz = lz - rz;
            const distSq = dx * dx + dz * dz;
            if (distSq >= minDistSq) continue;
            collided = true;
            const dist = Math.sqrt(distSq);
            const push = minDist - dist;
            if (dist > 0.001) {
                totalDx += (dx / dist) * push;
                totalDz += (dz / dist) * push;
            } else {
                totalDx += minDist;
            }
        }
    }

    out.dx = totalDx;
    out.dz = totalDz;
    out.collided = collided;
    return out;
}
