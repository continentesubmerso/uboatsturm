/**
 * Lógica de auto-patrulha Zero-GC extraída de `BotClient.ts`.
 */
import type { CatalinaEntry, RemoteSubEntry, ShipEntry } from './BotPacketCodec.js';

export type AutoPatrolMode = 'hunt_convoy' | 'patrol_lorient' | 'attack_corvette' | 'friendly_fire_test';

const RAD_TO_DEG = 180 / Math.PI;
const SUB_AVOID_RADIUS_M = 180;

export interface BotPatrolHost {
    readonly connected: boolean;
    readonly slotId: number;
    readonly x: number;
    readonly z: number;
    readonly headingRad: number;
    readonly hullPct: number;
    readonly batteryPct: number;
    depthState: number;
    throttleIdx: number;
    rudderDeg: number;
    readonly remoteSubs: RemoteSubEntry[];
    readonly freighters: ShipEntry[];
    readonly corvettes: ShipEntry[];
    readonly catalinas: CatalinaEntry[];

    patrolMode: AutoPatrolMode;
    patrolTargetIdx: number;
    patrolStartMs: number;
    patrolEndMs: number;
    patrolSpawnX: number;
    patrolSpawnZ: number;
    patrolGunCd: number;
    patrolTorpCd: number;
    patrolFlakCd: number;
    patrolFlakOn: boolean;
    patrolShots: number;
    patrolHitsClaimed: number;
    patrolFirstShotSec: number | null;
    patrolEngageDistSum: number;
    patrolEngageDistCount: number;
    patrolMinHull: number;
    patrolMaxDist: number;

    fireWeapon(args: {
        weapon: 'TORPEDO' | 'GUN88' | 'FLAK_START' | 'FLAK_STOP';
        targetKind?: 'AI_SHIP' | 'CORVETTE' | 'CATALINA' | 'SUB';
        targetIdx?: number;
        azDeg?: number;
        elevDeg?: number;
    }): { fired: boolean; claimedHit: boolean };
    finishAutoPatrol(): void;
}

export function stepBotAutoPatrol(host: BotPatrolHost, dt: number): void {
    if (host.patrolGunCd > 0) host.patrolGunCd -= dt;
    if (host.patrolTorpCd > 0) host.patrolTorpCd -= dt;
    if (host.patrolFlakCd > 0) host.patrolFlakCd -= dt;

    if (host.hullPct < host.patrolMinHull) {
        host.patrolMinHull = host.hullPct;
    }
    const distFromSpawn = Math.hypot(host.x - host.patrolSpawnX, host.z - host.patrolSpawnZ);
    if (distFromSpawn > host.patrolMaxDist) {
        host.patrolMaxDist = distFromSpawn;
    }

    if (!host.connected || Date.now() >= host.patrolEndMs) {
        host.finishAutoPatrol();
        return;
    }

    // Defesa aérea automática contra Catalina
    if (host.depthState === 0) {
        let bestCatIdx = -1;
        let bestCatDist = 1450;
        for (let i = 0; i < host.catalinas.length; i++) {
            const a = host.catalinas[i];
            if (!a.active) continue;
            const d = Math.hypot(a.x - host.x, a.z - host.z);
            if (d < bestCatDist) {
                bestCatDist = d;
                bestCatIdx = a.idx;
            }
        }
        if (bestCatIdx >= 0 && bestCatDist <= 1400) {
            if (host.patrolFlakCd <= 0) {
                const a = host.catalinas[bestCatIdx];
                const azDeg = (((Math.atan2(a.x - host.x, -(a.z - host.z)) * RAD_TO_DEG) % 360) + 360) % 360;
                const elevDeg = Math.atan2(a.y > 0 ? a.y : 34, Math.max(1, bestCatDist)) * RAD_TO_DEG;
                const res = host.fireWeapon({
                    weapon: 'FLAK_START',
                    targetKind: 'CATALINA',
                    targetIdx: bestCatIdx,
                    azDeg,
                    elevDeg
                });
                if (res.fired) {
                    host.patrolShots++;
                    if (host.patrolFirstShotSec === null) {
                        host.patrolFirstShotSec = Math.round(((Date.now() - host.patrolStartMs) / 1000) * 10) / 10;
                    }
                    host.patrolEngageDistSum += bestCatDist;
                    host.patrolEngageDistCount++;
                }
                if (res.claimedHit) host.patrolHitsClaimed++;
                host.patrolFlakCd = 3.0;
                host.patrolFlakOn = true;
            }
        } else if (host.patrolFlakOn) {
            host.fireWeapon({ weapon: 'FLAK_STOP' });
            host.patrolFlakOn = false;
        }
    } else if (host.patrolFlakOn) {
        host.fireWeapon({ weapon: 'FLAK_STOP' });
        host.patrolFlakOn = false;
    }

    // Seleção de alvo de superfície (Zero-GC)
    let targetKind: 'AI_SHIP' | 'CORVETTE' | 'SUB' | null = null;
    let targetIdx = -1;
    let tx = 0;
    let tz = 0;

    if (host.patrolMode === 'friendly_fire_test') {
        if (
            host.patrolTargetIdx >= 0 &&
            host.patrolTargetIdx < host.remoteSubs.length &&
            host.patrolTargetIdx !== host.slotId &&
            host.remoteSubs[host.patrolTargetIdx].connected
        ) {
            const m = host.remoteSubs[host.patrolTargetIdx];
            targetKind = 'SUB';
            targetIdx = m.slotId;
            tx = m.x;
            tz = m.z;
        } else {
            let bestD = Infinity;
            for (let i = 0; i < host.remoteSubs.length; i++) {
                const m = host.remoteSubs[i];
                if (!m.connected || m.slotId === host.slotId) continue;
                const d = Math.hypot(m.x - host.x, m.z - host.z);
                if (d < bestD) {
                    bestD = d;
                    targetKind = 'SUB';
                    targetIdx = m.slotId;
                    tx = m.x;
                    tz = m.z;
                }
            }
        }
    } else if (host.patrolMode === 'attack_corvette') {
        if (
            host.patrolTargetIdx >= 0 &&
            host.patrolTargetIdx < host.corvettes.length &&
            host.corvettes[host.patrolTargetIdx].active &&
            host.corvettes[host.patrolTargetIdx].hp > 0
        ) {
            const c = host.corvettes[host.patrolTargetIdx];
            targetKind = 'CORVETTE';
            targetIdx = c.idx;
            tx = c.x;
            tz = c.z;
        } else {
            let bestD = Infinity;
            for (let i = 0; i < host.corvettes.length; i++) {
                const c = host.corvettes[i];
                if (!c.active || c.hp <= 0) continue;
                const d = Math.hypot(c.x - host.x, c.z - host.z);
                if (d < bestD) {
                    bestD = d;
                    targetKind = 'CORVETTE';
                    targetIdx = c.idx;
                    tx = c.x;
                    tz = c.z;
                }
            }
            if (targetKind === null) {
                for (let i = 0; i < host.freighters.length; i++) {
                    const f = host.freighters[i];
                    if (!f.active || f.hp <= 0) continue;
                    const d = Math.hypot(f.x - host.x, f.z - host.z);
                    if (d < bestD) {
                        bestD = d;
                        targetKind = 'AI_SHIP';
                        targetIdx = f.idx;
                        tx = f.x;
                        tz = f.z;
                    }
                }
            }
            if (targetKind === null) {
                tx = 350;
                tz = 200;
            }
        }
    } else if (host.patrolMode === 'patrol_lorient') {
        let bestD = 1400;
        for (let i = 0; i < host.corvettes.length; i++) {
            const c = host.corvettes[i];
            if (!c.active || c.hp <= 0) continue;
            const d = Math.hypot(c.x - host.x, c.z - host.z);
            if (d < bestD) {
                bestD = d;
                targetKind = 'CORVETTE';
                targetIdx = c.idx;
                tx = c.x;
                tz = c.z;
            }
        }
        if (targetKind === null) {
            for (let i = 0; i < host.freighters.length; i++) {
                const f = host.freighters[i];
                if (!f.active || f.hp <= 0) continue;
                const d = Math.hypot(f.x - host.x, f.z - host.z);
                if (d < bestD) {
                    bestD = d;
                    targetKind = 'AI_SHIP';
                    targetIdx = f.idx;
                    tx = f.x;
                    tz = f.z;
                }
            }
        }
        if (targetKind === null) {
            tx = 1100;
            tz = 450;
        }
    } else {
        if (
            host.patrolTargetIdx >= 0 &&
            host.patrolTargetIdx < host.freighters.length &&
            host.freighters[host.patrolTargetIdx].active &&
            host.freighters[host.patrolTargetIdx].hp > 0
        ) {
            const f = host.freighters[host.patrolTargetIdx];
            targetKind = 'AI_SHIP';
            targetIdx = f.idx;
            tx = f.x;
            tz = f.z;
        } else {
            let bestD = Infinity;
            for (let i = 0; i < host.freighters.length; i++) {
                const f = host.freighters[i];
                if (!f.active || f.hp <= 0) continue;
                const d = Math.hypot(f.x - host.x, f.z - host.z);
                if (d < bestD) {
                    bestD = d;
                    targetKind = 'AI_SHIP';
                    targetIdx = f.idx;
                    tx = f.x;
                    tz = f.z;
                }
            }
            if (targetKind === null) {
                for (let i = 0; i < host.corvettes.length; i++) {
                    const c = host.corvettes[i];
                    if (!c.active || c.hp <= 0) continue;
                    const d = Math.hypot(c.x - host.x, c.z - host.z);
                    if (d < bestD) {
                        bestD = d;
                        targetKind = 'CORVETTE';
                        targetIdx = c.idx;
                        tx = c.x;
                        tz = c.z;
                    }
                }
            }
        }
    }

    const dx = tx - host.x;
    const dz = tz - host.z;
    const targetDist = Math.hypot(dx, dz);

    let dirX = targetDist > 1 ? dx / targetDist : 0;
    let dirZ = targetDist > 1 ? dz / targetDist : -1;

    // Evasão de colisão contra outros submarinos na mesma cota
    for (let i = 0; i < host.remoteSubs.length; i++) {
        const m = host.remoteSubs[i];
        if (!m.connected || m.slotId === host.slotId || m.depthState !== host.depthState) continue;
        const sx = host.x - m.x;
        const sz = host.z - m.z;
        const sd = Math.hypot(sx, sz);
        if (sd > 0.1 && sd < SUB_AVOID_RADIUS_M) {
            const w = (SUB_AVOID_RADIUS_M - sd) / SUB_AVOID_RADIUS_M;
            dirX += (sx / sd) * w * 2.0;
            dirZ += (sz / sd) * w * 2.0;
        }
    }

    const desiredHeadingDeg = (((Math.atan2(dirX, -dirZ) * RAD_TO_DEG) % 360) + 360) % 360;
    const currentHeadingDeg = (((host.headingRad * RAD_TO_DEG) % 360) + 360) % 360;
    const angleDiff = ((desiredHeadingDeg - currentHeadingDeg + 540) % 360) - 180;

    host.rudderDeg = Math.max(-35, Math.min(35, Math.round(angleDiff * 1.2)));
    host.throttleIdx = targetDist > 450 ? 4 : targetDist > 220 ? 3 : 2;
    if (host.hullPct < 40) {
        if (host.depthState === 0) {
            if (host.batteryPct >= 20) host.depthState = 1;
        } else if (host.batteryPct <= 0) {
            host.depthState = 0;
        }
    } else {
        host.depthState = 0;
    }

    if (targetKind !== null && targetIdx >= 0) {
        const azDeg = (((Math.atan2(dx, -dz) * RAD_TO_DEG) % 360) + 360) % 360;
        const targetDiff = ((azDeg - currentHeadingDeg + 540) % 360) - 180;
        if (host.depthState === 0 && targetDist <= 1150 && host.patrolGunCd <= 0) {
            const res = host.fireWeapon({
                weapon: 'GUN88',
                targetKind,
                targetIdx,
                azDeg,
                elevDeg: 10
            });
            if (res.fired) {
                host.patrolShots++;
                if (host.patrolFirstShotSec === null) {
                    host.patrolFirstShotSec = Math.round(((Date.now() - host.patrolStartMs) / 1000) * 10) / 10;
                }
                host.patrolEngageDistSum += targetDist;
                host.patrolEngageDistCount++;
            }
            if (res.claimedHit) host.patrolHitsClaimed++;
            host.patrolGunCd = 4.0;
        }
        if (targetDist <= 1050 && Math.abs(targetDiff) < 30 && host.patrolTorpCd <= 0) {
            const res = host.fireWeapon({
                weapon: 'TORPEDO',
                targetKind,
                targetIdx,
                azDeg
            });
            if (res.fired) {
                host.patrolShots++;
                if (host.patrolFirstShotSec === null) {
                    host.patrolFirstShotSec = Math.round(((Date.now() - host.patrolStartMs) / 1000) * 10) / 10;
                }
                host.patrolEngageDistSum += targetDist;
                host.patrolEngageDistCount++;
            }
            if (res.claimedHit) host.patrolHitsClaimed++;
            host.patrolTorpCd = 8.0;
        }
    }
}
