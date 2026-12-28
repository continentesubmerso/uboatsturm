/**
 * Codec binário Zero-GC para o host dedicado headless (`server/headlessHost.mjs`).
 */
import {
    MSG_HELLO,
    MSG_CREATE_ROOM,
    MSG_WORLD_SNAPSHOT,
    MSG_WORLD_KEYFRAME,
    MSG_FIRE,
    MSG_STATE_EVENT,
    SLOT_DEDICATED,
    PROTO_VERSION,
    computeEscalationTier
} from '../dist/server/game/net/sharedConstants.js';

const TWO_PI = Math.PI * 2;
const Q16_SCALE = 65535 / TWO_PI;

// Buffers fixos pré-alocados (Zero-GC)
const txBuf = new ArrayBuffer(1024);
const txDv = new DataView(txBuf);
const txU8 = new Uint8Array(txBuf);
const recentProjIds = new Uint32Array(16);
let recentProjHead = 0;

export function writeAscii(u8, offset, len, str) {
    for (let i = 0; i < len; i++) {
        u8[offset + i] = i < str.length ? str.charCodeAt(i) & 0x7f : 0;
    }
}

export function packAngle(rad) {
    let a = rad % TWO_PI;
    if (a < 0) a += TWO_PI;
    return Math.round(a * Q16_SCALE) & 0xffff;
}

export function isDuplicateProj(senderSlot, id) {
    if (id === 0) return false;
    const key = ((senderSlot & 0xff) << 16) | (id & 0xffff);
    for (let i = 0; i < recentProjIds.length; i++) {
        if (recentProjIds[i] === key) return true;
    }
    recentProjIds[recentProjHead] = key;
    recentProjHead = (recentProjHead + 1) & 15;
    return false;
}

export function encodeHello(token) {
    txDv.setUint8(0, MSG_HELLO);
    txDv.setUint8(1, SLOT_DEDICATED);
    txDv.setUint16(2, 0, true);
    txDv.setUint8(4, PROTO_VERSION);
    txDv.setUint8(5, 1); // role = dedicated_host
    writeAscii(txU8, 6, 16, token);
    return txU8.subarray(0, 22);
}

export function encodeCreateRoom(isPublic, roomName) {
    txDv.setUint8(0, MSG_CREATE_ROOM);
    txDv.setUint8(1, SLOT_DEDICATED);
    txDv.setUint16(2, 1, true);
    txDv.setUint8(4, isPublic ? 1 : 0);
    writeAscii(txU8, 5, 20, roomName);
    writeAscii(txU8, 25, 15, 'DEDICATED');
    txDv.setUint8(40, 0);
    return txU8.subarray(0, 41);
}

export function sendStateEvent(ws, seq, eventCode, a, b, c, x, z) {
    if (ws.readyState !== 1) return;
    txDv.setUint8(0, MSG_STATE_EVENT);
    txDv.setUint8(1, SLOT_DEDICATED);
    txDv.setUint16(2, seq & 0xffff, true);
    txDv.setUint8(4, eventCode);
    txDv.setUint8(5, a);
    txDv.setUint8(6, b);
    txDv.setUint8(7, c);
    txDv.setFloat32(8, x, true);
    txDv.setFloat32(12, z, true);
    ws.send(txU8.subarray(0, 16));
}

export function sendFire(ws, seq, weapon, sourceIdx, x, y, z, azRad, elOrParam) {
    if (ws.readyState !== 1) return;
    txDv.setUint8(0, MSG_FIRE);
    txDv.setUint8(1, SLOT_DEDICATED);
    txDv.setUint16(2, seq & 0xffff, true);
    txDv.setUint8(4, weapon);
    txDv.setUint8(5, sourceIdx);
    txDv.setFloat32(6, x, true);
    txDv.setFloat32(10, y, true);
    txDv.setFloat32(14, z, true);
    const wrappedAz = ((azRad % TWO_PI) + TWO_PI) % TWO_PI;
    txDv.setUint16(18, Math.round(wrappedAz * Q16_SCALE) & 0xffff, true);
    txDv.setFloat32(20, elOrParam, true);
    ws.send(txU8.subarray(0, 24));
}

export function encodeWorldSnapshot(seq, epoch, isKeyframe, simTimeSec, freighters, corvettes, catalinas, convoysSunk) {
    let pos = 0;
    txDv.setUint8(pos++, isKeyframe ? MSG_WORLD_KEYFRAME : MSG_WORLD_SNAPSHOT);
    txDv.setUint8(pos++, SLOT_DEDICATED);
    txDv.setUint16(pos, seq & 0xffff, true);
    pos += 2;
    txDv.setUint8(pos++, epoch);
    txDv.setUint32(pos, Math.round(simTimeSec * 1000) >>> 0, true);
    pos += 4;

    txDv.setUint8(pos++, freighters.length);
    for (let i = 0; i < freighters.length; i++) {
        const f = freighters[i];
        txDv.setUint8(pos++, f.stateIdx !== 3 ? 1 : 0);
        txDv.setUint8(pos++, f.stateIdx);
        txDv.setFloat32(pos, f.x, true);
        pos += 4;
        txDv.setFloat32(pos, f.z, true);
        pos += 4;
        txDv.setUint16(pos, packAngle(f.headingRad), true);
        pos += 2;
        txDv.setUint8(pos++, Math.max(0, Math.min(255, Math.round(f.hp))));
    }

    txDv.setUint8(pos++, corvettes.length);
    for (let i = 0; i < corvettes.length; i++) {
        const c = corvettes[i];
        txDv.setUint8(pos++, c.stateIdx !== 3 ? 1 : 0);
        txDv.setUint8(pos++, c.stateIdx);
        txDv.setFloat32(pos, c.x, true);
        pos += 4;
        txDv.setFloat32(pos, c.z, true);
        pos += 4;
        txDv.setUint16(pos, packAngle(c.headingRad), true);
        pos += 2;
        txDv.setUint8(pos++, Math.max(0, Math.min(255, Math.round(c.hp))));
    }

    txDv.setUint8(pos++, catalinas.length);
    for (let i = 0; i < catalinas.length; i++) {
        const a = catalinas[i];
        txDv.setUint8(pos++, a.active ? 1 : 0);
        txDv.setFloat32(pos, a.x, true);
        pos += 4;
        txDv.setInt16(pos, Math.round(a.y * 10), true);
        pos += 2;
        txDv.setFloat32(pos, a.z, true);
        pos += 4;
        txDv.setUint16(pos, packAngle(a.headingRad), true);
        pos += 2;
    }

    if (isKeyframe) {
        txDv.setUint16(pos, convoysSunk & 0xffff, true);
        pos += 2;
        txDv.setUint8(pos++, computeEscalationTier(convoysSunk));
    }
    return txU8.subarray(0, pos);
}
