import { degToRad } from '../core/MathUtil.js';
import { ATLANTIC_GEO } from '../entities/AtlanticGeography.js';
export {
    MULTIPLAYER_MAX_PLAYERS,
    FF_SUB_HIT_RADIUS_M,
    FF_HIT_TOLERANCE_EXTRA_M,
    FF_RENEGADE_THRESHOLD,
    FF_HUNTED_THRESHOLD,
    FF_RESET_INTERVAL_SEC,
    FF_REHABILITATED_POINTS,
    FF_PENALTY_GRT_PER_HIT,
    CATALINA_UNLOCK_MERCHANTS_SUNK,
    CATALINA_RESPAWN_MIN_SEC,
    CATALINA_RESPAWN_MAX_SEC
} from './sharedConstants.js';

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

export const MULTIPLAYER_SPAWN_PROTECTION_SEC = 10;
export const MULTIPLAYER_SPAWN_CLEARANCE_RADIUS_M = 60;
export const MULTIPLAYER_SPAWN_SLOTS: readonly SpawnSlotDef[] = [
    { x: 3560, z: 752, headingDeg: 270 },
    { x: 3600, z: 672, headingDeg: 270 },
    { x: 3600, z: 832, headingDeg: 270 },
    { x: 3640, z: 592, headingDeg: 270 },
    { x: 3640, z: 912, headingDeg: 270 }
];

export const SUB_HULL_CIRCLE_OFFSETS: readonly number[] = [-9.0, 0, 9.0];
export const SUB_HULL_BEAM_RADIUS_M = 2.6;

/**
 * Testa se um ponto `(wx, wz)` atinge qualquer um dos 3 círculos longitudinais
 * do casco de um submarino (`SUB_HULL_CIRCLE_OFFSETS` com raio `SUB_HULL_BEAM_RADIUS_M + extraRadius`).
 * Zero-GC.
 */
export function testSubHullCircleHit(
    wx: number,
    wz: number,
    subX: number,
    subZ: number,
    subHeadingRad: number,
    extraRadius: number
): boolean {
    const r = SUB_HULL_BEAM_RADIUS_M + extraRadius;
    const rSq = r * r;
    const sinH = Math.sin(subHeadingRad);
    const cosH = Math.cos(subHeadingRad);
    for (let i = 0; i < SUB_HULL_CIRCLE_OFFSETS.length; i++) {
        const off = SUB_HULL_CIRCLE_OFFSETS[i];
        const dx = wx - (subX + sinH * off);
        const dz = wz - (subZ - cosH * off);
        if (dx * dx + dz * dz <= rSq) return true;
    }
    return false;
}

export const CATALINA_SECTOR_BOUNDS: readonly CatalinaSectorBound[] = [
    { zone: 'US_COAST', minX: -4350, maxX: ATLANTIC_GEO.ZONE_WEST_X, spawnX: -4050, minZ: -1950, maxZ: 1950 },
    { zone: 'MID_ATLANTIC', minX: ATLANTIC_GEO.ZONE_WEST_X, maxX: ATLANTIC_GEO.ZONE_EAST_X, spawnX: -1200, minZ: -1950, maxZ: 1950 },
    { zone: 'BISCAY_CHANNEL', minX: ATLANTIC_GEO.ZONE_EAST_X, maxX: 4350, spawnX: 3000, minZ: -1950, maxZ: 1950 }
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
