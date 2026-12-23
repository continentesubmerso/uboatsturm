import type { AtlanticZoneId } from '../GameTypes';

/**
 * Constantes e consultas geográficas puras do Atlântico Norte (sem Phaser/WebGL),
 * compartilháveis entre `NorthAtlanticMap3D` e o host dedicado headless em Node.js.
 */
export const ATLANTIC_GEO = {
    WORLD_WIDTH: 3024,
    HALF_WIDTH: 1512,
    ZONE_WEST_X: -756,
    ZONE_EAST_X: 756,
    LORIENT_BAY_Z: 450,
    LORIENT_DOCK_X: 1534,
    LORIENT_DOCK_Z: 450,
    LORIENT_DOCK_RADIUS_M: 88,
    LORIENT_SAFE_RADIUS_M: 600
} as const;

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
