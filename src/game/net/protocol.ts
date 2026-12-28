/**
 * Codec binário Zero-GC compartilhado entre cliente WebGL e servidor/relay.
 * Todos os campos multi-byte são little-endian.
 */

export {
    PROTO_VERSION,
    SLOT_DEDICATED,
    SLOT_RELAY,
    MAX_CALLSIGN_LEN,
    MAX_ROOM_NAME_LEN,
    ROOM_CODE_LEN,
    MAX_OPEN_ROOMS,
    MSG_HELLO,
    MSG_ROOM_LIST_SUBSCRIBE,
    MSG_ROOM_LIST,
    MSG_CREATE_ROOM,
    MSG_JOIN,
    MSG_JOIN_ACK,
    MSG_PLAYER_META,
    MSG_LEAVE,
    MSG_SUB_STATE,
    MSG_WORLD_SNAPSHOT,
    MSG_WORLD_KEYFRAME,
    MSG_FIRE,
    MSG_HIT,
    MSG_STATE_EVENT,
    MSG_HOST_TRANSFER,
    MSG_PING,
    MSG_ERROR,
    FIRE_WEAPON_TORPEDO,
    FIRE_WEAPON_GUN88,
    FIRE_WEAPON_FLAK_START,
    FIRE_WEAPON_FLAK_STOP,
    FIRE_WEAPON_CORVETTE_SHELL,
    FIRE_WEAPON_CATALINA_BOMB,
    FIRE_WEAPON_CATALINA_STRAFE,
    FIRE_PROXIMITY_RADIUS_M,
    CREW_MASK_ALIVE_BITS,
    CREW_ANIM_SHIFT,
    CREW_ANIM_MANNED,
    CREW_ANIM_RETRACTING,
    CREW_ANIM_MANNING,
    CREW_ANIM_SUBMERGED
} from './sharedConstants.js';
import {
    MAX_CALLSIGN_LEN,
    MAX_ROOM_NAME_LEN,
    MSG_SUB_STATE,
    MSG_FIRE
} from './sharedConstants.js';

export interface FireMsg {
    weapon: number;
    sourceIdx: number; // 0xFF para jogador, 0..3 corveta, 0..2 catalina
    x: number;
    y: number;
    z: number;
    azRad: number;
    elOrParam: number; // elevação rad (88mm/20mm), flightDist m (corveta), speed m/s (torpedo/catalina)
}

export const enum JoinResult {
    OK = 0,
    FULL = 1,
    NOT_FOUND = 2,
    BAD_CALLSIGN = 3,
    CALLSIGN_TAKEN = 4,
    VERSION = 5
}

export const enum RoomStatus {
    OPEN = 0,
    FULL = 1,
    MIGRATING = 2
}

export const enum HostType {
    PLAYER = 0,
    DEDICATED = 1
}

export interface RoomListItem {
    code: string;
    name: string;
    players: number;
    maxPlayers: number;
    hostType: number;
    status: number;
}

export interface PlayerMetaMsg {
    slotId: number;
    connected: boolean;
    callsign: string;
    emblemId: number;
    flags: number;
    ffPoints: number;
}

export interface SubNetState {
    x: number;
    z: number;
    yCm: number;
    headingRad: number;
    speedCmS: number;
    rudderDeg: number;
    throttleIdx: number;
    depthState: number;
    flags: number;
    hullPct: number;
    crewMask: number;
    flakAzRad: number;
    flakElDeg: number;
    gunAzRad: number;
    periscopeExt: number;
}

export function sanitizeCallsign(raw: string): string {
    return raw.replace(/[^A-Za-z0-9]/g, '').slice(0, MAX_CALLSIGN_LEN);
}

export function isValidCallsign(callsign: string): boolean {
    return /^[A-Za-z0-9]{1,15}$/.test(callsign);
}

export function sanitizeRoomName(raw: string): string {
    return raw.replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, MAX_ROOM_NAME_LEN);
}

const TWO_PI = Math.PI * 2;
const Q16_SCALE = 65535 / TWO_PI;

function packAngleQ16(rad: number): number {
    let a = rad % TWO_PI;
    if (a < 0) a += TWO_PI;
    return Math.round(a * Q16_SCALE) & 0xffff;
}

function unpackAngleQ16(q: number): number {
    return (q / 65535) * TWO_PI;
}

/** Escritor binário reutilizável (Zero-GC) sobre um `ArrayBuffer(2048)`. */
export class NetWriter {
    private readonly buf = new ArrayBuffer(2048);
    private readonly view = new DataView(this.buf);
    private readonly u8 = new Uint8Array(this.buf);
    private pos = 0;

    public reset(type: number, senderSlot: number, seq: number): this {
        this.pos = 0;
        this.writeU8(type);
        this.writeU8(senderSlot);
        this.writeU16(seq);
        return this;
    }

    public writeU8(v: number): void {
        this.view.setUint8(this.pos++, v & 0xff);
    }

    public writeI8(v: number): void {
        this.view.setInt8(this.pos++, Math.max(-128, Math.min(127, Math.round(v))));
    }

    public writeU16(v: number): void {
        this.view.setUint16(this.pos, v & 0xffff, true);
        this.pos += 2;
    }

    public writeI16(v: number): void {
        this.view.setInt16(this.pos, Math.max(-32768, Math.min(32767, Math.round(v))), true);
        this.pos += 2;
    }

    public writeU32(v: number): void {
        this.view.setUint32(this.pos, v >>> 0, true);
        this.pos += 4;
    }

    public writeF32(v: number): void {
        this.view.setFloat32(this.pos, v, true);
        this.pos += 4;
    }

    public writeFixedAscii(str: string, maxLen: number): void {
        const n = Math.min(str.length, maxLen);
        for (let i = 0; i < maxLen; i++) {
            this.u8[this.pos + i] = i < n ? str.charCodeAt(i) & 0x7f : 0;
        }
        this.pos += maxLen;
    }

    public finish(): Uint8Array {
        return this.u8.subarray(0, this.pos);
    }
}

/** Leitor binário reutilizável (Zero-GC). */
export class NetReader {
    private readonly buf = new ArrayBuffer(2048);
    private readonly u8 = new Uint8Array(this.buf);
    private readonly view = new DataView(this.buf);
    private pos = 0;
    private end = 0;

    public reset(data: ArrayBuffer | Uint8Array): this {
        const src = data instanceof Uint8Array ? data : new Uint8Array(data);
        const len = Math.min(src.byteLength, this.u8.byteLength);
        this.u8.set(src.subarray(0, len));
        this.end = len;
        this.pos = 0;
        return this;
    }

    public remaining(): number {
        return this.end - this.pos;
    }

    public readU8(): number {
        return this.view!.getUint8(this.pos++);
    }

    public readI8(): number {
        return this.view!.getInt8(this.pos++);
    }

    public readU16(): number {
        const v = this.view!.getUint16(this.pos, true);
        this.pos += 2;
        return v;
    }

    public readI16(): number {
        const v = this.view!.getInt16(this.pos, true);
        this.pos += 2;
        return v;
    }

    public readU32(): number {
        const v = this.view!.getUint32(this.pos, true);
        this.pos += 4;
        return v;
    }

    public readF32(): number {
        const v = this.view!.getFloat32(this.pos, true);
        this.pos += 4;
        return v;
    }

    public readFixedAscii(maxLen: number): string {
        let out = '';
        for (let i = 0; i < maxLen; i++) {
            const c = this.u8![this.pos + i];
            if (c !== 0) out += String.fromCharCode(c);
        }
        this.pos += maxLen;
        return out;
    }
}

export function encodeSubState(
    w: NetWriter,
    senderSlot: number,
    seq: number,
    s: SubNetState
): Uint8Array {
    w.reset(MSG_SUB_STATE, senderSlot, seq);
    w.writeF32(s.x);
    w.writeF32(s.z);
    w.writeI16(s.yCm);
    w.writeU16(packAngleQ16(s.headingRad));
    w.writeI16(s.speedCmS);
    w.writeI8(s.rudderDeg);
    w.writeU8(s.throttleIdx);
    w.writeU8(s.depthState);
    w.writeU8(s.flags);
    w.writeU8(s.hullPct);
    w.writeU8(s.crewMask);
    w.writeU16(packAngleQ16(s.flakAzRad));
    w.writeI8(s.flakElDeg);
    w.writeU16(packAngleQ16(s.gunAzRad));
    w.writeU8(s.periscopeExt);
    return w.finish();
}

export function decodeSubState(r: NetReader, out: SubNetState): void {
    out.x = r.readF32();
    out.z = r.readF32();
    out.yCm = r.readI16();
    out.headingRad = unpackAngleQ16(r.readU16());
    out.speedCmS = r.readI16();
    out.rudderDeg = r.readI8();
    out.throttleIdx = r.readU8();
    out.depthState = r.readU8();
    out.flags = r.readU8();
    out.hullPct = r.readU8();
    out.crewMask = r.readU8();
    out.flakAzRad = unpackAngleQ16(r.readU16());
    out.flakElDeg = r.readI8();
    out.gunAzRad = unpackAngleQ16(r.readU16());
    out.periscopeExt = r.readU8();
}

/**
 * Codifica `MSG_FIRE` (header 4B + payload 20B = 24B).
 * Offsets no pacote: `x` em 6, `y` em 10, `z` em 14 (usados pelo relay para filtro de proximidade).
 */
export function encodeFire(
    w: NetWriter,
    senderSlot: number,
    seq: number,
    msg: FireMsg
): Uint8Array {
    w.reset(MSG_FIRE, senderSlot, seq);
    w.writeU8(msg.weapon);
    w.writeU8(msg.sourceIdx);
    w.writeF32(msg.x);
    w.writeF32(msg.y);
    w.writeF32(msg.z);
    w.writeU16(packAngleQ16(msg.azRad));
    w.writeF32(msg.elOrParam);
    return w.finish();
}

export function decodeFire(r: NetReader, out: FireMsg): void {
    out.weapon = r.readU8();
    out.sourceIdx = r.readU8();
    out.x = r.readF32();
    out.y = r.readF32();
    out.z = r.readF32();
    out.azRad = unpackAngleQ16(r.readU16());
    out.elOrParam = r.readF32();
}
