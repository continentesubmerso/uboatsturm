import type { AtlanticZoneId } from '../GameTypes.js';

export interface TheaterBounds {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
}

export interface TheaterZone {
    id: AtlanticZoneId;
    label: string;
    minX: number;
    maxX: number;
}

export interface TheaterHarbor {
    id: string;
    name?: string;
    dockX: number;
    dockZ: number;
    dockRadiusM: number;
    safeRadiusM: number;
    headingDeg?: number;
    services: number;
    hidden?: boolean;
}

export interface TheaterLandmark {
    id: string;
    kind: string;
    name: string;
    x: number;
    z: number;
    headingDeg: number;
    active: boolean;
    services: number;
    hidden: boolean;
}

export interface TheaterPolygon {
    id: string;
    kind: 0 | 1 | 2;
    isArctic?: boolean;
    xz: Float32Array;
    bbox: Float32Array;
}

export interface TheaterColliders {
    /** [minX, minZ, maxX, maxZ, ...] */
    boxes: Float32Array;
    /** [x, z, r, ...] */
    circles: Float32Array;
    /** [x, z, r, ...] */
    projectileObstacles: Float32Array;
}

export interface TheaterRenderChunk {
    id: string;
    centerX: number;
    centerZ: number;
    cullRadius: number;
    maxDrawDist: number;
    polygonRefs: Uint16Array;
}

export interface TheaterCollisionOut {
    collided: boolean;
    x: number;
    z: number;
    normalX: number;
    normalZ: number;
    penetration: number;
}

export interface TheaterConfig {
    schemaVersion: number;
    id: string;
    bounds: TheaterBounds;
    visualBounds?: TheaterBounds;
    zones: ReadonlyArray<TheaterZone>;
    harbors: ReadonlyArray<TheaterHarbor>;
    landmarks?: ReadonlyArray<TheaterLandmark>;
    spawnSlots: ReadonlyArray<{ x: number; z: number; headingDeg: number }>;
    aiSpawnBands: ReadonlyArray<{
        zone: 'US_COAST' | 'MID_ATLANTIC' | 'BISCAY_CHANNEL';
        minX: number;
        maxX: number;
        spawnX: number;
        z: number;
    }>;
    coast: ReadonlyArray<TheaterPolygon>;
    colliders: TheaterColliders;
    chunks: ReadonlyArray<TheaterRenderChunk>;
    minimap: { polygons: Float32Array; scale: number };
}

export function isInsideTheaterHarborSafeZone(
    theater: TheaterConfig,
    x: number,
    z: number,
    extraMarginM = 0
): boolean {
    for (let i = 0; i < theater.harbors.length; i++) {
        const h = theater.harbors[i];
        const r = h.safeRadiusM + extraMarginM;
        const dx = x - h.dockX;
        const dz = z - h.dockZ;
        if (dx * dx + dz * dz <= r * r) return true;
    }
    return false;
}

export function isInsideTheaterHarborDock(
    theater: TheaterConfig,
    x: number,
    z: number
): boolean {
    for (let i = 0; i < theater.harbors.length; i++) {
        const h = theater.harbors[i];
        const dx = x - h.dockX;
        const dz = z - h.dockZ;
        if (dx * dx + dz * dz <= h.dockRadiusM * h.dockRadiusM) return true;
    }
    return false;
}

const ZONE_LORIENT_DOCK = { id: 'LORIENT_HARBOR' as AtlanticZoneId, label: 'BASE DE LORIENT (KEROMAN)' };
const ZONE_LORIENT_APPROACH = { id: 'LORIENT_HARBOR' as AtlanticZoneId, label: 'BAY OF BISCAY • LORIENT' };
const ZONE_MID_ATLANTIC_FALLBACK = { id: 'MID_ATLANTIC' as AtlanticZoneId, label: 'MID-ATLANTIC GAP' };

export function getTheaterZoneAt(
    theater: TheaterConfig,
    x: number,
    z: number
): { id: AtlanticZoneId; label: string } {
    if (isInsideTheaterHarborSafeZone(theater, x, z)) {
        return isInsideTheaterHarborDock(theater, x, z)
            ? ZONE_LORIENT_DOCK
            : ZONE_LORIENT_APPROACH;
    }
    for (let i = 0; i < theater.zones.length; i++) {
        const zone = theater.zones[i];
        if (x >= zone.minX && x <= zone.maxX) {
            return zone;
        }
    }
    return ZONE_MID_ATLANTIC_FALLBACK;
}

function isPointInPolygonXZ(xz: Float32Array, x: number, z: number): boolean {
    const n = xz.length;
    if (n < 6) return false;
    let inside = false;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
        const xi = xz[i];
        const zi = xz[i + 1];
        const xj = xz[j];
        const zj = xz[j + 1];
        const intersect =
            (zi > z) !== (zj > z) &&
            x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
        if (intersect) inside = !inside;
    }
    return inside;
}

function distanceSqPointToSegmentXZ(
    px: number,
    pz: number,
    ax: number,
    az: number,
    bx: number,
    bz: number
): number {
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz;
    if (lenSq <= 1e-9) {
        const dx = px - ax;
        const dz = pz - az;
        return dx * dx + dz * dz;
    }
    let t = ((px - ax) * abx + (pz - az) * abz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const cx = ax + t * abx;
    const cz = az + t * abz;
    const dx = px - cx;
    const dz = pz - cz;
    return dx * dx + dz * dz;
}

export function isPointOnTheaterLand(
    theater: TheaterConfig,
    x: number,
    z: number,
    margin = 0
): boolean {
    const boxes = theater.colliders.boxes;
    for (let i = 0; i < boxes.length; i += 4) {
        if (
            x >= boxes[i] - margin &&
            x <= boxes[i + 2] + margin &&
            z >= boxes[i + 1] - margin &&
            z <= boxes[i + 3] + margin
        ) {
            return true;
        }
    }
    const circles = theater.colliders.circles;
    for (let i = 0; i < circles.length; i += 3) {
        const dx = x - circles[i];
        const dz = z - circles[i + 1];
        const r = circles[i + 2] + margin;
        if (dx * dx + dz * dz <= r * r) {
            return true;
        }
    }
    const coast = theater.coast;
    const marginSq = margin * margin;
    for (let p = 0; p < coast.length; p++) {
        const poly = coast[p];
        const bbox = poly.bbox;
        if (
            x < bbox[0] - margin ||
            x > bbox[2] + margin ||
            z < bbox[1] - margin ||
            z > bbox[3] + margin
        ) {
            continue;
        }
        const xz = poly.xz;
        if (isPointInPolygonXZ(xz, x, z)) {
            return true;
        }
        if (margin > 0) {
            const n = xz.length;
            for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
                if (
                    distanceSqPointToSegmentXZ(
                        x,
                        z,
                        xz[j],
                        xz[j + 1],
                        xz[i],
                        xz[i + 1]
                    ) <= marginSq
                ) {
                    return true;
                }
            }
        }
    }
    return false;
}

export function resolveTheaterCircleCollision(
    theater: TheaterConfig,
    x: number,
    z: number,
    radius: number,
    out: TheaterCollisionOut
): TheaterCollisionOut {
    let curX = x;
    let curZ = z;
    let collided = false;
    let bestPen = 0;
    let normX = 0;
    let normZ = 0;

    const boxes = theater.colliders.boxes;
    for (let i = 0; i < boxes.length; i += 4) {
        const minX = boxes[i];
        const minZ = boxes[i + 1];
        const maxX = boxes[i + 2];
        const maxZ = boxes[i + 3];
        const closestX = curX < minX ? minX : curX > maxX ? maxX : curX;
        const closestZ = curZ < minZ ? minZ : curZ > maxZ ? maxZ : curZ;
        const dx = curX - closestX;
        const dz = curZ - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < radius * radius) {
            collided = true;
            if (distSq > 1e-6) {
                const dist = Math.sqrt(distSq);
                const pen = radius - dist;
                const nx = dx / dist;
                const nz = dz / dist;
                curX += nx * pen;
                curZ += nz * pen;
                if (pen > bestPen) {
                    bestPen = pen;
                    normX = nx;
                    normZ = nz;
                }
            } else {
                const penLeft = Math.abs(curX - minX);
                const penRight = Math.abs(maxX - curX);
                const penTop = Math.abs(curZ - minZ);
                const penBottom = Math.abs(maxZ - curZ);
                const minSide = Math.min(penLeft, penRight, penTop, penBottom);

                let nx = 0;
                let nz = 0;
                if (minSide === penLeft) {
                    curX = minX - radius;
                    nx = -1;
                } else if (minSide === penRight) {
                    curX = maxX + radius;
                    nx = 1;
                } else if (minSide === penTop) {
                    curZ = minZ - radius;
                    nz = -1;
                } else {
                    curZ = maxZ + radius;
                    nz = 1;
                }
                const pen = minSide + radius;
                if (pen > bestPen) {
                    bestPen = pen;
                    normX = nx;
                    normZ = nz;
                }
            }
        }
    }

    const circles = theater.colliders.circles;
    for (let i = 0; i < circles.length; i += 3) {
        const minDist = circles[i + 2] + radius;
        const dx = curX - circles[i];
        const dz = curZ - circles[i + 1];
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist && distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const pen = minDist - dist;
            const nx = dx / dist;
            const nz = dz / dist;
            curX += nx * pen;
            curZ += nz * pen;
            collided = true;
            if (pen > bestPen) {
                bestPen = pen;
                normX = nx;
                normZ = nz;
            }
        }
    }

    const coast = theater.coast;
    const radiusSq = radius * radius;
    for (let p = 0; p < coast.length; p++) {
        const poly = coast[p];
        const bbox = poly.bbox;
        if (
            curX < bbox[0] - radius ||
            curX > bbox[2] + radius ||
            curZ < bbox[1] - radius ||
            curZ > bbox[3] + radius
        ) {
            continue;
        }
        const xz = poly.xz;
        const n = xz.length;
        if (n < 6) continue;

        const inside = isPointInPolygonXZ(xz, curX, curZ);
        let bestEdgeDistSq = Infinity;
        let closestX = curX;
        let closestZ = curZ;

        for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
            const ax = xz[j];
            const az = xz[j + 1];
            const bx = xz[i];
            const bz = xz[i + 1];
            const abx = bx - ax;
            const abz = bz - az;
            const lenSq = abx * abx + abz * abz;
            let t = 0;
            if (lenSq > 1e-9) {
                t = ((curX - ax) * abx + (curZ - az) * abz) / lenSq;
                if (t < 0) t = 0;
                else if (t > 1) t = 1;
            }
            const cx = ax + t * abx;
            const cz = az + t * abz;
            const dx = curX - cx;
            const dz = curZ - cz;
            const dSq = dx * dx + dz * dz;
            if (dSq < bestEdgeDistSq) {
                bestEdgeDistSq = dSq;
                closestX = cx;
                closestZ = cz;
            }
        }

        if (inside || bestEdgeDistSq < radiusSq) {
            collided = true;
            const dx = curX - closestX;
            const dz = curZ - closestZ;
            const dist = Math.sqrt(bestEdgeDistSq);
            let nx = 0;
            let nz = 0;
            let pen = 0;
            if (dist > 1e-6) {
                if (inside) {
                    nx = -dx / dist;
                    nz = -dz / dist;
                    pen = dist + radius;
                } else {
                    nx = dx / dist;
                    nz = dz / dist;
                    pen = radius - dist;
                }
            } else {
                nx = 0;
                nz = 1;
                pen = radius;
            }
            curX += nx * pen;
            curZ += nz * pen;
            if (pen > bestPen) {
                bestPen = pen;
                normX = nx;
                normZ = nz;
            }
        }
    }

    out.collided = collided;
    out.x = curX;
    out.z = curZ;
    out.normalX = normX;
    out.normalZ = normZ;
    out.penetration = bestPen;
    return out;
}
