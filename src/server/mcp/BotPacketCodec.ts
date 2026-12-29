/**
 * Helpers puros de decodificação de pacotes de mundo/eventos para `BotClient`.
 */
import type { NetReader } from '../../game/net/protocol.js';
import {
    EVT_CATALINA_DOWN,
    EVT_CORVETTE_SUNK,
    EVT_FF_WARNING,
    EVT_HUNT_ON,
    EVT_PLAYER_RESPAWN,
    EVT_RENEGADE_ON,
    EVT_SHIP_SUNK,
    EVT_SUB_DAMAGE,
    SUB_FLAG_HUNTED,
    SUB_FLAG_RENEGADE,
    SUB_FLAG_SPAWN_PROTECTED
} from '../../game/net/sharedConstants.js';
import {
    MULTIPLAYER_SPAWN_CLEARANCE_RADIUS_M,
    SUB_HULL_BEAM_RADIUS_M,
    SUB_HULL_CIRCLE_OFFSETS
} from '../../game/net/MultiplayerRules.js';

const TWO_PI = Math.PI * 2;
const RAD_TO_DEG = 180 / Math.PI;

export interface RemoteSubEntry {
    slotId: number;
    connected: boolean;
    callsign: string;
    emblemId: number;
    flags: number;
    x: number;
    y: number;
    z: number;
    headingRad: number;
    depthState: number;
    hullPct: number;
}

export interface ShipEntry {
    idx: number;
    active: boolean;
    stateIdx: number;
    x: number;
    z: number;
    headingRad: number;
    hp: number;
}

export interface CatalinaEntry {
    idx: number;
    active: boolean;
    x: number;
    y: number;
    z: number;
    headingRad: number;
}

export interface SnapshotDecodeOut {
    convoysSunkDelta: number;
    convoysSunk: number;
    escalationTier: number;
    keyframeUpdated: boolean;
}

export function decodeWorldSnapshotPacket(
    r: NetReader,
    isKeyframe: boolean,
    hostEpoch: number,
    prevConvoysSunk: number,
    freighters: ShipEntry[],
    corvettes: ShipEntry[],
    catalinas: CatalinaEntry[],
    out: SnapshotDecodeOut
): boolean {
    if (r.remaining() < 6) return false;
    const epoch = r.readU8();
    r.readU32(); // hostTimeMs
    if (((epoch - hostEpoch) & 0xff) >= 128) return false;

    const fCount = r.readU8();
    for (let i = 0; i < fCount; i++) {
        if (r.remaining() < 13) return false;
        if (i < freighters.length) {
            const f = freighters[i];
            f.active = r.readU8() !== 0;
            f.stateIdx = r.readU8();
            f.x = r.readF32();
            f.z = r.readF32();
            f.headingRad = (r.readU16() / 65535) * TWO_PI;
            f.hp = r.readU8();
        } else {
            r.readU8();
            r.readU8();
            r.readF32();
            r.readF32();
            r.readU16();
            r.readU8();
        }
    }

    if (r.remaining() < 1) return false;
    const cCount = r.readU8();
    for (let i = 0; i < cCount; i++) {
        if (r.remaining() < 13) return false;
        if (i < corvettes.length) {
            const c = corvettes[i];
            c.active = r.readU8() !== 0;
            c.stateIdx = r.readU8();
            c.x = r.readF32();
            c.z = r.readF32();
            c.headingRad = (r.readU16() / 65535) * TWO_PI;
            c.hp = r.readU8();
        } else {
            r.readU8();
            r.readU8();
            r.readF32();
            r.readF32();
            r.readU16();
            r.readU8();
        }
    }

    if (r.remaining() < 1) return false;
    const aCount = r.readU8();
    for (let i = 0; i < aCount; i++) {
        if (r.remaining() < 13) return false;
        if (i < catalinas.length) {
            const a = catalinas[i];
            a.active = r.readU8() !== 0;
            a.x = r.readF32();
            a.y = r.readI16() * 0.1;
            a.z = r.readF32();
            a.headingRad = (r.readU16() / 65535) * TWO_PI;
        } else {
            r.readU8();
            r.readF32();
            r.readI16();
            r.readF32();
            r.readU16();
        }
    }

    out.keyframeUpdated = false;
    out.convoysSunkDelta = 0;
    if (isKeyframe && r.remaining() >= 3) {
        const newConvoysSunk = r.readU16();
        out.convoysSunkDelta = newConvoysSunk > prevConvoysSunk ? newConvoysSunk - prevConvoysSunk : 0;
        out.convoysSunk = newConvoysSunk;
        out.escalationTier = r.readU8();
        out.keyframeUpdated = true;
    }
    return true;
}

export function decodeStateEventSummary(ev: number, a: number, b: number, c: number): string {
    switch (ev) {
        case EVT_SHIP_SUNK:
            return `SHIP_SUNK(by=${a},target=${b})`;
        case EVT_CORVETTE_SUNK:
            return `CORVETTE_SUNK(by=${a},target=${b})`;
        case EVT_CATALINA_DOWN:
            return `CATALINA_DOWN(by=${a},target=${b})`;
        case EVT_FF_WARNING:
            return `FF_WARNING(attacker=${a},victim=${b},pts=${c})`;
        case EVT_RENEGADE_ON:
            return `RENEGADE_ON(slot=${a})`;
        case EVT_HUNT_ON:
            return `HUNT_ON(slot=${a})`;
        case EVT_SUB_DAMAGE:
            return `SUB_DAMAGE(slot=${a},from=${b},w=${c})`;
        case EVT_PLAYER_RESPAWN:
            return `PLAYER_RESPAWN(slot=${a})`;
        default:
            return `EVENT_${ev}(a=${a},b=${b},c=${c})`;
    }
}

export interface DecodedSubFlags {
    spawnProtection: boolean;
    periscope: boolean;
    renegade: boolean;
    hunted: boolean;
    sinking: boolean;
}

export function decodeSubFlags(flags: number, depthState: number, hullPct: number): DecodedSubFlags {
    return {
        spawnProtection: (flags & SUB_FLAG_SPAWN_PROTECTED) !== 0,
        periscope: depthState === 1,
        renegade: (flags & SUB_FLAG_RENEGADE) !== 0,
        hunted: (flags & SUB_FLAG_HUNTED) !== 0,
        sinking: hullPct <= 0
    };
}

export function isInGhgBlindZone(
    selfHdgRad: number,
    selfX: number,
    selfZ: number,
    targetX: number,
    targetZ: number
): boolean {
    const hdgDeg = (((selfHdgRad * RAD_TO_DEG) % 360) + 360) % 360;
    const brgDeg = (((Math.atan2(targetX - selfX, -(targetZ - selfZ)) * RAD_TO_DEG) % 360) + 360) % 360;
    const relDeg = (((brgDeg - hdgDeg) % 360) + 360) % 360;
    return relDeg >= 160 && relDeg <= 200;
}

export interface HullClearanceInfo {
    minHullDistM: number;
    nearestKind: 'SUB' | 'AI_SHIP' | 'CORVETTE' | 'NONE';
    nearestIdx: number;
    belowSpawnClearance: boolean;
}

export function computeMinHullClearance(
    selfX: number,
    selfZ: number,
    selfHdgRad: number,
    selfDepth: number,
    selfSlot: number,
    remoteSubs: readonly RemoteSubEntry[],
    freighters: readonly ShipEntry[],
    corvettes: readonly ShipEntry[]
): HullClearanceInfo {
    let minDist = Infinity;
    let nearestKind: HullClearanceInfo['nearestKind'] = 'NONE';
    let nearestIdx = -1;
    let minSubCenterDist = Infinity;

    const sinS = Math.sin(selfHdgRad);
    const cosS = Math.cos(selfHdgRad);

    for (let i = 0; i < remoteSubs.length; i++) {
        const m = remoteSubs[i];
        if (!m.connected || m.slotId === selfSlot) continue;
        const centerDist = Math.hypot(m.x - selfX, m.z - selfZ);
        if (centerDist < minSubCenterDist) minSubCenterDist = centerDist;
        if (m.depthState !== selfDepth) continue;
        const sinM = Math.sin(m.headingRad);
        const cosM = Math.cos(m.headingRad);
        for (let a = 0; a < SUB_HULL_CIRCLE_OFFSETS.length; a++) {
            const ax = selfX + sinS * SUB_HULL_CIRCLE_OFFSETS[a];
            const az = selfZ - cosS * SUB_HULL_CIRCLE_OFFSETS[a];
            for (let b = 0; b < SUB_HULL_CIRCLE_OFFSETS.length; b++) {
                const bx = m.x + sinM * SUB_HULL_CIRCLE_OFFSETS[b];
                const bz = m.z - cosM * SUB_HULL_CIRCLE_OFFSETS[b];
                const edgeDist = Math.max(0, Math.hypot(bx - ax, bz - az) - SUB_HULL_BEAM_RADIUS_M * 2);
                if (edgeDist < minDist) {
                    minDist = edgeDist;
                    nearestKind = 'SUB';
                    nearestIdx = m.slotId;
                }
            }
        }
    }

    if (selfDepth === 0) {
        for (let i = 0; i < freighters.length; i++) {
            const f = freighters[i];
            if (!f.active || f.hp <= 0) continue;
            const d = Math.max(0, Math.hypot(f.x - selfX, f.z - selfZ) - 18);
            if (d < minDist) {
                minDist = d;
                nearestKind = 'AI_SHIP';
                nearestIdx = f.idx;
            }
        }
        for (let i = 0; i < corvettes.length; i++) {
            const c = corvettes[i];
            if (!c.active || c.hp <= 0) continue;
            const d = Math.max(0, Math.hypot(c.x - selfX, c.z - selfZ) - 12);
            if (d < minDist) {
                minDist = d;
                nearestKind = 'CORVETTE';
                nearestIdx = c.idx;
            }
        }
    }

    return {
        minHullDistM: Number.isFinite(minDist) ? Math.round(minDist) : -1,
        nearestKind,
        nearestIdx,
        belowSpawnClearance: minSubCenterDist < MULTIPLAYER_SPAWN_CLEARANCE_RADIUS_M
    };
}
