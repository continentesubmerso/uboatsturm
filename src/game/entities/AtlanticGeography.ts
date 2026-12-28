import type { AtlanticZoneId } from '../GameTypes';

/**
 * Constantes e consultas geográficas puras do Atlântico Norte (sem Phaser/WebGL),
 * compartilháveis entre `NorthAtlanticMap3D` e o host dedicado headless em Node.js.
 */
export const ATLANTIC_GEO = {
    WORLD_WIDTH: 9072,
    HALF_WIDTH: 4536,
    ZONE_WEST_X: -1400,
    ZONE_EAST_X: 2700,
    LORIENT_BAY_Z: 752,
    LORIENT_DOCK_X: 4126,
    LORIENT_DOCK_Z: 752,
    LORIENT_DOCK_RADIUS_M: 88,
    LORIENT_SAFE_RADIUS_M: 60,
    LORIENT_AI_SPAWN_EXCLUSION_M: 1000
} as const;

export interface AiSpawnBand {
    readonly zone: 'US_COAST' | 'MID_ATLANTIC' | 'BISCAY_CHANNEL';
    readonly minX: number;
    readonly maxX: number;
    readonly spawnX: number;
    readonly z: number;
}

export const AI_SPAWN_BANDS: readonly AiSpawnBand[] = [
    { zone: 'US_COAST', minX: -4350, maxX: ATLANTIC_GEO.ZONE_WEST_X, spawnX: -4050, z: -780 },
    { zone: 'MID_ATLANTIC', minX: ATLANTIC_GEO.ZONE_WEST_X, maxX: ATLANTIC_GEO.ZONE_EAST_X, spawnX: -1200, z: 0 },
    { zone: 'BISCAY_CHANNEL', minX: ATLANTIC_GEO.ZONE_EAST_X, maxX: 4350, spawnX: 3000, z: 660 }
];

export function isInsideLorientSafeZone(x: number, z: number, extraMarginM = 0): boolean {
    const r = ATLANTIC_GEO.LORIENT_SAFE_RADIUS_M + extraMarginM;
    const dx = x - ATLANTIC_GEO.LORIENT_DOCK_X;
    const dz = z - ATLANTIC_GEO.LORIENT_DOCK_Z;
    return dx * dx + dz * dz <= r * r;
}

export function isInsideLorientDock(x: number, z: number): boolean {
    const r = ATLANTIC_GEO.LORIENT_DOCK_RADIUS_M;
    const dx = x - ATLANTIC_GEO.LORIENT_DOCK_X;
    const dz = z - ATLANTIC_GEO.LORIENT_DOCK_Z;
    return dx * dx + dz * dz <= r * r;
}

export function getAtlanticZoneAt(
    x: number,
    z: number
): { id: AtlanticZoneId; label: string } {
    if (isInsideLorientSafeZone(x, z)) {
        return {
            id: 'LORIENT_HARBOR',
            label: isInsideLorientDock(x, z)
                ? 'BASE DE LORIENT (KEROMAN)'
                : 'BAY OF BISCAY • LORIENT'
        };
    }
    if (x < ATLANTIC_GEO.ZONE_WEST_X) {
        return { id: 'US_COAST', label: 'US COAST' };
    }
    if (x > ATLANTIC_GEO.ZONE_EAST_X) {
        return { id: 'BISCAY_CHANNEL', label: 'BAY OF BISCAY / CHANNEL' };
    }
    return { id: 'MID_ATLANTIC', label: 'MID-ATLANTIC GAP' };
}
