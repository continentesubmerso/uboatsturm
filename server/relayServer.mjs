/**
 * Servidor relay WebSocket leve em Node.js (dev / self-host).
 * Requer o pacote opcional `ws` instalado no ambiente (`npm i -D ws`).
 * Execute com: `node server/relayServer.mjs` (porta padrão 8080, env `PORT`).
 *
 * Protocolo binário compatível com `src/game/net/protocol.ts`.
 * Também expõe `GET /rooms` (JSON) como fallback de polling para `Open Rooms`.
 */
import http from 'node:http';
import {
    CODE_ALPHABET,
    CALLSIGN_RE,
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
    MULTIPLAYER_MAX_PLAYERS,
    MAX_OPEN_ROOMS,
    MAX_ROOMS,
    MAX_CALLSIGN_LEN,
    MAX_ROOM_NAME_LEN,
    ROOM_CODE_LEN,
    SLOT_DEDICATED,
    SLOT_RELAY,
    FIRE_WEAPON_CORVETTE_SHELL,
    FIRE_PROXIMITY_RADIUS_SQ,
    HOST_STALE_MS,
    MEMBER_TIMEOUT_MS,
    MAX_FRAME_BYTES,
    MAX_CLIENT_FRAME_BYTES,
    RATE_LIMIT_MSG_PER_SEC,
    RATE_LIMIT_MAX_STRIKES
} from '../dist/server/game/net/sharedConstants.js';

const PORT = Number(process.env.PORT ?? 8080);
const MAX_PLAYERS = MULTIPLAYER_MAX_PLAYERS;
const DEDICATED_TOKEN = process.env.RELAY_DEDICATED_TOKEN ?? '';

const rooms = new Map();
const lobbySubscribers = new Set();
let lobbyBroadcastTimer = null;

function makeCode() {
    for (let a = 0; a < 32; a++) {
        let code = '';
        for (let i = 0; i < ROOM_CODE_LEN; i++) {
            code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
        }
        if (!rooms.has(code)) return code;
    }
    return 'UB0001';
}

function readAscii(dv, offset, len) {
    let s = '';
    for (let i = 0; i < len; i++) {
        const c = dv.getUint8(offset + i);
        if (c !== 0) s += String.fromCharCode(c);
    }
    return s;
}

function writeAscii(u8, offset, len, str) {
    for (let i = 0; i < len; i++) {
        u8[offset + i] = i < str.length ? str.charCodeAt(i) & 0x7f : 0;
    }
}

function buildOpenRoomsArray() {
    const list = [];
    for (const room of rooms.values()) {
        if (!room.isPublic) continue;
        const players = room.members.filter(Boolean).length;
        list.push({
            code: room.code,
            name: room.name,
            players,
            maxPlayers: MAX_PLAYERS,
            hostType: room.hostType ?? 0,
            status: players >= MAX_PLAYERS ? 1 : 0
        });
        if (list.length >= MAX_OPEN_ROOMS) break;
    }
    return list;
}

function encodeRoomList() {
    const list = buildOpenRoomsArray();
    const buf = new ArrayBuffer(4 + 1 + list.length * 30);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    dv.setUint8(0, MSG_ROOM_LIST);
    dv.setUint8(1, 0xfe);
    dv.setUint16(2, 0, true);
    dv.setUint8(4, list.length);
    let pos = 5;
    for (const item of list) {
        writeAscii(u8, pos, 6, item.code);
        pos += 6;
        writeAscii(u8, pos, 20, item.name);
        pos += 20;
        dv.setUint8(pos++, item.players);
        dv.setUint8(pos++, item.maxPlayers);
        dv.setUint8(pos++, item.hostType);
        dv.setUint8(pos++, item.status);
    }
    return u8;
}

function scheduleLobbyBroadcast() {
    if (lobbyBroadcastTimer) return;
    lobbyBroadcastTimer = setTimeout(() => {
        lobbyBroadcastTimer = null;
        if (lobbySubscribers.size === 0) return;
        const pkt = encodeRoomList();
        for (const ws of lobbySubscribers) {
            if (ws.readyState === 1) ws.send(pkt);
        }
    }, 300);
}

function sendJoinAck(ws, result, slotId, hostSlot, hostEpoch, roomCode = '') {
    const buf = new ArrayBuffer(4 + 24);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    dv.setUint8(0, MSG_JOIN_ACK);
    dv.setUint8(1, SLOT_RELAY);
    dv.setUint16(2, 0, true);
    dv.setUint8(4, result);
    dv.setUint8(5, slotId);
    dv.setUint8(6, hostSlot);
    dv.setUint8(7, hostEpoch);
    dv.setUint32(8, Date.now() >>> 0, true);
    writeAscii(u8, 12, ROOM_CODE_LEN, roomCode);
    ws.send(u8);
}

function sendPlayerMeta(targetWs, m) {
    const buf = new ArrayBuffer(4 + 20);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    dv.setUint8(0, MSG_PLAYER_META);
    dv.setUint8(1, SLOT_RELAY);
    dv.setUint16(2, 0, true);
    dv.setUint8(4, m.slotId);
    dv.setUint8(5, m.connected ? 1 : 0);
    writeAscii(u8, 6, MAX_CALLSIGN_LEN, m.callsign);
    dv.setUint8(21, m.emblemId);
    dv.setUint8(22, m.flags);
    dv.setUint8(23, m.ffPoints);
    targetWs.send(u8);
}

function broadcastRoom(room, data, exceptWs = null) {
    for (const m of room.members) {
        if (m && m.ws !== exceptWs && m.ws.readyState === 1) {
            try {
                m.ws.send(data);
            } catch {
                removeMember(m.ws);
            }
        }
    }
    if (room.dedicatedWs && room.dedicatedWs !== exceptWs && room.dedicatedWs.readyState === 1) {
        try {
            room.dedicatedWs.send(data);
        } catch {
            removeMember(room.dedicatedWs);
        }
    }
}

function broadcastRoomNear(room, data, fx, fz, maxDistSq, exceptWs = null) {
    for (const m of room.members) {
        if (!m || m.ws === exceptWs || m.ws.readyState !== 1) continue;
        if (m.hasPos) {
            const dx = m.x - fx;
            const dz = m.z - fz;
            if (dx * dx + dz * dz > maxDistSq) continue;
        }
        try {
            m.ws.send(data);
        } catch {
            removeMember(m.ws);
        }
    }
}

function sendHostTransfer(room, reason) {
    const buf = new ArrayBuffer(7);
    const dv = new DataView(buf);
    dv.setUint8(0, MSG_HOST_TRANSFER);
    dv.setUint8(1, SLOT_RELAY);
    dv.setUint16(2, 0, true);
    dv.setUint8(4, room.hostSlot);
    dv.setUint8(5, room.hostEpoch);
    dv.setUint8(6, reason);
    broadcastRoom(room, new Uint8Array(buf));
    const newHost = room.members[room.hostSlot];
    if (newHost && newHost.ws.readyState === 1 && room.lastKeyframe) {
        const kf = new Uint8Array(room.lastKeyframe);
        if (kf.byteLength > 4) kf[4] = room.hostEpoch & 0xff;
        newHost.ws.send(kf);
    }
}

function checkStaleHost(room, senderSlot, now) {
    if (room.hostSlot === SLOT_DEDICATED || senderSlot === room.hostSlot) return;
    const host = room.members[room.hostSlot];
    if (!host || now - host.lastStateMs < HOST_STALE_MS) return;
    room.hostSlot = senderSlot;
    room.hostEpoch = (room.hostEpoch + 1) & 0xff;
    sendHostTransfer(room, 1);
}

function pruneDeadMembers(room, now) {
    for (let i = 0; i < MAX_PLAYERS; i++) {
        const m = room.members[i];
        if (!m) continue;
        if (now - m.lastActivityMs >= MEMBER_TIMEOUT_MS) {
            try {
                m.ws.close(1001, 'Idle timeout');
            } catch {
                // ignore
            }
            removeMember(m.ws);
        }
    }
}

function removeMember(ws) {
    lobbySubscribers.delete(ws);
    if (!ws._roomCode) return;
    const room = rooms.get(ws._roomCode);
    const slotId = ws._slotId;
    ws._roomCode = null;
    ws._slotId = -1;
    if (!room) return;

    if (slotId === SLOT_DEDICATED) {
        if (room.dedicatedWs) {
            room.dedicatedWs = null;
        }
        for (let i = 0; i < MAX_PLAYERS; i++) {
            const m = room.members[i];
            if (m && m.ws.readyState === 1) {
                try {
                    m.ws.close(1000, 'Dedicated host disconnected');
                } catch {
                    // ignore
                }
            }
            room.members[i] = null;
        }
        rooms.delete(room.code);
        scheduleLobbyBroadcast();
        return;
    }

    const departing = room.members[slotId];
    room.members[slotId] = null;
    if (departing) {
        const gone = { ...departing, connected: false };
        for (const m of room.members) {
            if (m && m.ws.readyState === 1) sendPlayerMeta(m.ws, gone);
        }
        if (room.dedicatedWs && room.dedicatedWs.readyState === 1) {
            sendPlayerMeta(room.dedicatedWs, gone);
        }
    }

    const alive = room.members.filter(Boolean);
    if (alive.length === 0 && !room.dedicatedWs) {
        rooms.delete(room.code);
        scheduleLobbyBroadcast();
        return;
    }

    if (room.hostSlot === slotId) {
        room.hostSlot = alive[0].slotId;
        room.hostEpoch = (room.hostEpoch + 1) & 0xff;
        sendHostTransfer(room, 0);
    }
    scheduleLobbyBroadcast();
}

async function main() {
    let WebSocketServer;
    try {
        ({ WebSocketServer } = await import('ws'));
    } catch {
        console.error('Pacote "ws" não encontrado. Instale com: npm i -D ws');
        process.exit(1);
    }

    const server = http.createServer((req, res) => {
        if (req.url === '/rooms') {
            res.writeHead(200, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
                'Access-Control-Allow-Origin': '*'
            });
            res.end(JSON.stringify(buildOpenRoomsArray()));
            return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('UBOAT Sturm Relay OK');
    });

    const wss = new WebSocketServer({ server, maxPayload: MAX_FRAME_BYTES });
    wss.on('connection', (ws) => {
        ws.binaryType = 'arraybuffer';
        ws._roomCode = null;
        ws._slotId = -1;
        ws._isDedicated = false;
        ws._rlWinStartMs = 0;
        ws._rlMsgCount = 0;
        ws._rlStrikes = 0;

        ws.on('message', (raw) => {
            const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
            if (bytes.byteLength < 4) return;
            if (bytes.byteLength > MAX_FRAME_BYTES) {
                ws.close(1009, 'Frame too large');
                return;
            }

            if (!ws._isDedicated) {
                const now = Date.now();
                if (now - ws._rlWinStartMs >= 1000) {
                    if (ws._rlMsgCount <= RATE_LIMIT_MSG_PER_SEC) ws._rlStrikes = 0;
                    ws._rlWinStartMs = now;
                    ws._rlMsgCount = 0;
                }
                ws._rlMsgCount++;
                if (ws._rlMsgCount > RATE_LIMIT_MSG_PER_SEC) {
                    if (ws._rlMsgCount === RATE_LIMIT_MSG_PER_SEC + 1) {
                        ws._rlStrikes++;
                        if (ws._rlStrikes >= RATE_LIMIT_MAX_STRIKES) {
                            ws.close(1008, 'Rate limit exceeded');
                        }
                    }
                    return;
                }
            }

            const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            const type = dv.getUint8(0);
            const activeRoom = ws._roomCode ? rooms.get(ws._roomCode) : null;
            const isActiveHost = Boolean(activeRoom && ws._slotId === activeRoom.hostSlot);
            if (
                bytes.byteLength > MAX_CLIENT_FRAME_BYTES &&
                (!isActiveHost || (type !== MSG_WORLD_SNAPSHOT && type !== MSG_WORLD_KEYFRAME))
            ) {
                ws.close(1009, 'Client frame too large');
                return;
            }

            if (type === MSG_HELLO && bytes.byteLength >= 22) {
                const role = dv.getUint8(5);
                const token = readAscii(dv, 6, 16);
                if (role === 1 && (!DEDICATED_TOKEN || token === DEDICATED_TOKEN)) {
                    ws._isDedicated = true;
                }
                return;
            }

            if (type === MSG_ROOM_LIST_SUBSCRIBE) {
                lobbySubscribers.add(ws);
                ws.send(encodeRoomList());
                return;
            }
            if (type === MSG_PING) {
                ws.send(bytes);
                if (ws._roomCode) {
                    const room = rooms.get(ws._roomCode);
                    if (room) {
                        const m =
                            ws._slotId >= 0 && ws._slotId < MAX_PLAYERS
                                ? room.members[ws._slotId]
                                : null;
                        if (m) m.lastActivityMs = Date.now();
                        pruneDeadMembers(room, Date.now());
                    }
                }
                return;
            }
            if (type === MSG_LEAVE) {
                removeMember(ws);
                return;
            }
            if (type === MSG_CREATE_ROOM && bytes.byteLength >= 41) {
                removeMember(ws);
                if (rooms.size >= MAX_ROOMS) {
                    sendJoinAck(ws, 1, 0, 0, 0);
                    return;
                }
                const isPublic = dv.getUint8(4) !== 0;
                const name =
                    readAscii(dv, 5, MAX_ROOM_NAME_LEN).replace(/[^A-Za-z0-9 ]/g, '').trim() ||
                    'Patrol';
                const callsign = readAscii(dv, 25, MAX_CALLSIGN_LEN);
                const emblemId = dv.getUint8(40) & 0x07;
                if (!CALLSIGN_RE.test(callsign)) {
                    sendJoinAck(ws, 3, 0, 0, 0);
                    return;
                }
                const code = makeCode();
                if (ws._isDedicated) {
                    const room = {
                        code,
                        name,
                        isPublic,
                        hostSlot: SLOT_DEDICATED,
                        hostType: 1,
                        hostEpoch: 1,
                        lastKeyframe: null,
                        members: [null, null, null, null, null],
                        dedicatedWs: ws
                    };
                    rooms.set(code, room);
                    ws._roomCode = code;
                    ws._slotId = SLOT_DEDICATED;
                    sendJoinAck(ws, 0, SLOT_DEDICATED, SLOT_DEDICATED, 1, code);
                    scheduleLobbyBroadcast();
                    return;
                }
                const member = { slotId: 0, callsign, emblemId, flags: 0, ffPoints: 0, connected: true, ws, x: 0, z: 0, hasPos: false, lastStateMs: Date.now(), lastActivityMs: Date.now() };
                const room = { code, name, isPublic, hostSlot: 0, hostType: 0, hostEpoch: 1, lastKeyframe: null, members: [member, null, null, null, null], dedicatedWs: null };
                rooms.set(code, room);
                ws._roomCode = code;
                ws._slotId = 0;
                sendJoinAck(ws, 0, 0, 0, 1, code);
                sendPlayerMeta(ws, member);
                scheduleLobbyBroadcast();
                return;
            }
            if (type === MSG_JOIN && bytes.byteLength >= 26) {
                removeMember(ws);
                const code = readAscii(dv, 4, ROOM_CODE_LEN).toUpperCase();
                const callsign = readAscii(dv, 10, MAX_CALLSIGN_LEN);
                const emblemId = dv.getUint8(25) & 0x07;
                if (!CALLSIGN_RE.test(callsign)) {
                    sendJoinAck(ws, 3, 0, 0, 0);
                    return;
                }
                const room = rooms.get(code);
                if (!room) {
                    sendJoinAck(ws, 2, 0, 0, 0);
                    return;
                }
                let freeSlot = -1;
                for (let i = 0; i < MAX_PLAYERS; i++) {
                    const m = room.members[i];
                    if (m && m.callsign.toLowerCase() === callsign.toLowerCase()) {
                        sendJoinAck(ws, 4, 0, 0, 0);
                        return;
                    }
                    if (!m && freeSlot === -1) freeSlot = i;
                }
                if (freeSlot === -1) {
                    sendJoinAck(ws, 1, 0, 0, 0);
                    return;
                }
                const member = { slotId: freeSlot, callsign, emblemId, flags: 0, ffPoints: 0, connected: true, ws, x: 0, z: 0, hasPos: false, lastStateMs: Date.now(), lastActivityMs: Date.now() };
                room.members[freeSlot] = member;
                ws._roomCode = code;
                ws._slotId = freeSlot;
                sendJoinAck(ws, 0, freeSlot, room.hostSlot, room.hostEpoch, code);
                for (const m of room.members) {
                    if (m && m.ws.readyState === 1) {
                        sendPlayerMeta(ws, m);
                        if (m.ws !== ws) sendPlayerMeta(m.ws, member);
                    }
                }
                if (room.dedicatedWs && room.dedicatedWs.readyState === 1) {
                    sendPlayerMeta(room.dedicatedWs, member);
                }
                scheduleLobbyBroadcast();
                return;
            }
            if (type === MSG_WORLD_KEYFRAME) {
                const room = ws._roomCode ? rooms.get(ws._roomCode) : null;
                if (!room || ws._slotId !== room.hostSlot) return;
                room.lastKeyframe = new Uint8Array(bytes);
                broadcastRoom(room, bytes, ws);
                return;
            }
            if (type === MSG_SUB_STATE) {
                const room = ws._roomCode ? rooms.get(ws._roomCode) : null;
                if (!room) return;
                bytes[1] = ws._slotId & 0xff;
                if (bytes.byteLength >= 12 && ws._slotId >= 0 && ws._slotId < MAX_PLAYERS) {
                    const m = room.members[ws._slotId];
                    const now = Date.now();
                    if (m) {
                        m.x = dv.getFloat32(4, true);
                        m.z = dv.getFloat32(8, true);
                        m.hasPos = true;
                        m.lastStateMs = now;
                        m.lastActivityMs = now;
                    }
                    checkStaleHost(room, ws._slotId, now);
                    pruneDeadMembers(room, now);
                }
                broadcastRoom(room, bytes, ws);
                return;
            }
            if (type === MSG_FIRE) {
                const room = ws._roomCode ? rooms.get(ws._roomCode) : null;
                if (!room) return;
                if (bytes.byteLength >= 5) {
                    const weapon = dv.getUint8(4);
                    if (weapon >= FIRE_WEAPON_CORVETTE_SHELL && ws._slotId !== room.hostSlot) {
                        return;
                    }
                }
                bytes[1] = ws._slotId & 0xff;
                if (bytes.byteLength >= 18) {
                    const fx = dv.getFloat32(6, true);
                    const fz = dv.getFloat32(14, true);
                    broadcastRoomNear(room, bytes, fx, fz, FIRE_PROXIMITY_RADIUS_SQ, ws);
                } else {
                    broadcastRoom(room, bytes, ws);
                }
                return;
            }
            if (type === MSG_WORLD_SNAPSHOT) {
                const room = ws._roomCode ? rooms.get(ws._roomCode) : null;
                if (!room || ws._slotId !== room.hostSlot) return;
                broadcastRoom(room, bytes, ws);
                return;
            }
            if (type === MSG_HIT) {
                const room = ws._roomCode ? rooms.get(ws._roomCode) : null;
                if (!room) return;
                bytes[1] = ws._slotId & 0xff;
                broadcastRoom(room, bytes, ws);
                return;
            }
            if (type === MSG_STATE_EVENT) {
                const room = ws._roomCode ? rooms.get(ws._roomCode) : null;
                if (!room || ws._slotId !== room.hostSlot) return;
                broadcastRoom(room, bytes, ws);
            }
        });

        ws.on('close', () => removeMember(ws));
        ws.on('error', () => removeMember(ws));
    });

    server.listen(PORT, () => {
        console.log(`UBOAT Sturm Relay listening on ws://localhost:${PORT}/ws (GET /rooms)`);
    });
}

main();
