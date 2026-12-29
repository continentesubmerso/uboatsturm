import {
    MSG_WORLD_KEYFRAME,
    MSG_WORLD_SNAPSHOT,
    NetReader,
    NetWriter
} from '../net/protocol';
import type { ShipState } from '../GameTypes';
import type { AtlanticEncounterDirector } from './AtlanticEncounterDirector';

export interface FreighterNetEntry {
    active: boolean;
    stateIdx: number;
    x: number;
    z: number;
    headingRad: number;
    hp: number;
}

export interface CorvetteNetEntry {
    active: boolean;
    stateIdx: number;
    x: number;
    z: number;
    headingRad: number;
    hp: number;
}

export interface CatalinaNetEntry {
    active: boolean;
    x: number;
    y: number;
    z: number;
    headingRad: number;
}

export interface WorldSnapshotBuf {
    epoch: number;
    hostTimeMs: number;
    convoysSunk: number;
    escalationTier: number;
    freighters: FreighterNetEntry[];
    corvettes: CorvetteNetEntry[];
    catalinas: CatalinaNetEntry[];
}

import {
    MAX_FREIGHTERS,
    MAX_CORVETTES,
    MAX_CATALINAS
} from '../net/sharedConstants';

const MAX_SNAP_FREIGHTERS = MAX_FREIGHTERS;
const MAX_SNAP_CORVETTES = MAX_CORVETTES;
const MAX_SNAP_CATALINAS = MAX_CATALINAS;

const TWO_PI = Math.PI * 2;
const Q16_SCALE = 65535 / TWO_PI;

function packAngle(rad: number): number {
    let a = rad % TWO_PI;
    if (a < 0) a += TWO_PI;
    return Math.round(a * Q16_SCALE) & 0xffff;
}

function unpackAngle(q: number): number {
    return (q / 65535) * TWO_PI;
}

function shipStateToIdx(state: ShipState): number {
    if (state === 'sailing') return 0;
    if (state === 'damaged') return 1;
    if (state === 'sinking') return 2;
    return 3; // sunk
}

export function idxToShipState(idx: number): ShipState {
    if (idx === 0) return 'sailing';
    if (idx === 1) return 'damaged';
    if (idx === 2) return 'sinking';
    return 'sunk';
}

export function createWorldSnapshotBuf(): WorldSnapshotBuf {
    const freighters: FreighterNetEntry[] = [];
    for (let i = 0; i < MAX_SNAP_FREIGHTERS; i++) {
        freighters.push({ active: false, stateIdx: 3, x: 0, z: 0, headingRad: 0, hp: 0 });
    }
    const corvettes: CorvetteNetEntry[] = [];
    for (let i = 0; i < MAX_SNAP_CORVETTES; i++) {
        corvettes.push({ active: false, stateIdx: 3, x: 0, z: 0, headingRad: 0, hp: 0 });
    }
    const catalinas: CatalinaNetEntry[] = [];
    for (let i = 0; i < MAX_SNAP_CATALINAS; i++) {
        catalinas.push({ active: false, x: 0, y: 28, z: 0, headingRad: 0 });
    }
    return {
        epoch: 0,
        hostTimeMs: 0,
        convoysSunk: 0,
        escalationTier: 0,
        freighters,
        corvettes,
        catalinas
    };
}

export function encodeWorldSnapshot(
    w: NetWriter,
    senderSlot: number,
    seq: number,
    epoch: number,
    hostTimeMs: number,
    director: AtlanticEncounterDirector,
    isKeyframe: boolean
): Uint8Array {
    w.reset(isKeyframe ? MSG_WORLD_KEYFRAME : MSG_WORLD_SNAPSHOT, senderSlot, seq);
    w.writeU8(epoch);
    w.writeU32(hostTimeMs >>> 0);

    const fCount = Math.min(director.freighters.length, MAX_SNAP_FREIGHTERS);
    w.writeU8(fCount);
    for (let i = 0; i < fCount; i++) {
        const f = director.freighters[i];
        w.writeU8(f.state !== 'sunk' ? 1 : 0);
        w.writeU8(shipStateToIdx(f.state));
        w.writeF32(f.x);
        w.writeF32(f.z);
        w.writeU16(packAngle(f.headingRad));
        w.writeU8(Math.max(0, Math.min(255, Math.round(f.hp))));
    }

    const cCount = Math.min(director.corvettes.length, MAX_SNAP_CORVETTES);
    w.writeU8(cCount);
    for (let i = 0; i < cCount; i++) {
        const c = director.corvettes[i];
        w.writeU8(c.state !== 'sunk' ? 1 : 0);
        w.writeU8(shipStateToIdx(c.state));
        w.writeF32(c.x);
        w.writeF32(c.z);
        w.writeU16(packAngle(c.headingRad));
        w.writeU8(Math.max(0, Math.min(255, Math.round(c.hp))));
    }

    const aCount = Math.min(director.catalinas.length, MAX_SNAP_CATALINAS);
    w.writeU8(aCount);
    for (let i = 0; i < aCount; i++) {
        const a = director.catalinas[i];
        w.writeU8(a.isInScene ? 1 : 0);
        w.writeF32(a.x);
        w.writeI16(Math.round(a.y * 10));
        w.writeF32(a.z);
        w.writeU16(packAngle(a.headingRad));
    }

    if (isKeyframe) {
        w.writeU16(director.getConvoysSunk());
        w.writeU8(director.getEscalationTier());
    }
    return w.finish();
}

export function decodeWorldSnapshot(
    r: NetReader,
    out: WorldSnapshotBuf,
    isKeyframe: boolean
): boolean {
    if (r.remaining() < 6) return false;
    out.epoch = r.readU8();
    out.hostTimeMs = r.readU32();

    const fCount = r.readU8();
    if (fCount > MAX_SNAP_FREIGHTERS) return false;
    for (let i = 0; i < fCount; i++) {
        if (r.remaining() < 13) return false;
        const dst = out.freighters[i];
        dst.active = r.readU8() !== 0;
        dst.stateIdx = r.readU8();
        dst.x = r.readF32();
        dst.z = r.readF32();
        dst.headingRad = unpackAngle(r.readU16());
        dst.hp = r.readU8();
    }

    if (r.remaining() < 1) return false;
    const cCount = r.readU8();
    if (cCount > MAX_SNAP_CORVETTES) return false;
    for (let i = 0; i < cCount; i++) {
        if (r.remaining() < 13) return false;
        const dst = out.corvettes[i];
        dst.active = r.readU8() !== 0;
        dst.stateIdx = r.readU8();
        dst.x = r.readF32();
        dst.z = r.readF32();
        dst.headingRad = unpackAngle(r.readU16());
        dst.hp = r.readU8();
    }

    if (r.remaining() < 1) return false;
    const aCount = r.readU8();
    if (aCount > MAX_SNAP_CATALINAS) return false;
    for (let i = 0; i < aCount; i++) {
        if (r.remaining() < 13) return false;
        const dst = out.catalinas[i];
        dst.active = r.readU8() !== 0;
        dst.x = r.readF32();
        dst.y = r.readI16() * 0.1;
        dst.z = r.readF32();
        dst.headingRad = unpackAngle(r.readU16());
    }

    if (isKeyframe && r.remaining() >= 3) {
        out.convoysSunk = r.readU16();
        out.escalationTier = r.readU8();
    }
    return true;
}
