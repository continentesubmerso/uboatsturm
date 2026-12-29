/**
 * Relay WebSocket completo em Cloudflare Workers + Durable Object (WebSocket Hibernation API)
 * para UBOAT Sturm — compatível com o plano gratuito (SQLite-backed Durable Objects).
 *
 * Paridade total de protocolo binário com `server/relayServer.mjs` e `src/game/net/protocol.ts`.
 * Proteções de cota gratuita (`multiplayer_spec.md §3.2`):
 *  - Allowlist de `Origin` (itch.io, localhost, EXTRA_ALLOWED_ORIGINS; vazio permitido para Node.js headlessHost)
 *  - Limite de tamanho de frame (128 B cliente / 1024 B snapshot & keyframe)
 *  - Rate limiting por socket (60 msg/s em janela de 1 s; close 1008 após 3 janelas seguidas)
 *  - Teto global de 25 salas e 5 jogadores por sala
 *  - `GET /rooms` com `Cache-Control: public, max-age=3`
 */

const ALLOWED_ORIGINS = [
    'https://html-classic.itch.zone',
    'http://localhost:8080',
    'http://127.0.0.1:8080',
    'http://localhost:5173',
    'http://127.0.0.1:5173'
];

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
    MAX_ROOMS,
    MAX_OPEN_ROOMS,
    MAX_CALLSIGN_LEN,
    MAX_ROOM_NAME_LEN,
    ROOM_CODE_LEN,
    SLOT_DEDICATED,
    SLOT_RELAY,
    FIRE_WEAPON_CORVETTE_SHELL,
    FIRE_PROXIMITY_RADIUS_SQ,
    RATE_LIMIT_MSG_PER_SEC,
    RATE_LIMIT_MAX_STRIKES,
    HOST_STALE_MS,
    MEMBER_TIMEOUT_MS,
    MAX_FRAME_BYTES,
    MAX_CLIENT_FRAME_BYTES
} from './sharedConstants.mjs';

const MAX_PLAYERS = MULTIPLAYER_MAX_PLAYERS;

function isOriginAllowed(origin, env) {
    if (!origin) return true; // headlessHost.mjs / clientes Node sem header Origin
    if (ALLOWED_ORIGINS.includes(origin)) return true;
    if (/^https:\/\/[a-z0-9-]+\.itch\.io$/i.test(origin)) return true;
    if (env && typeof env.EXTRA_ALLOWED_ORIGINS === 'string' && env.EXTRA_ALLOWED_ORIGINS.length > 0) {
        const extras = env.EXTRA_ALLOWED_ORIGINS.split(',');
        for (let i = 0; i < extras.length; i++) {
            if (extras[i].trim() === origin) return true;
        }
    }
    return false;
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

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const origin = request.headers.get('Origin') ?? '';
        if (!isOriginAllowed(origin, env)) {
            return new Response('Forbidden origin', { status: 403 });
        }

        if (url.pathname === '/rooms' || url.pathname === '/ws') {
            const lobbyId = env.LOBBY_DO.idFromName('global-hub');
            const stub = env.LOBBY_DO.get(lobbyId);
            return stub.fetch(request);
        }

        return new Response('UBOAT Sturm Relay (Cloudflare Worker)', { status: 200 });
    }
};

export class LobbyDO {
    constructor(ctx, env) {
        this.ctx = ctx;
        this.env = env;
        this.rooms = new Map();
        this.lobbySubscribers = new Set();
        this.meta = new Map();
        this.restoreFromHibernation();
    }

    persistWsAttachment(ws) {
        if (typeof ws?.serializeAttachment !== 'function') return;
        const info = this.meta.get(ws);
        if (!info) return;
        const room = info.roomCode ? this.rooms.get(info.roomCode) : null;
        const m =
            room && info.slotId >= 0 && info.slotId < MAX_PLAYERS
                ? room.members[info.slotId]
                : null;
        try {
            ws.serializeAttachment({
                roomCode: info.roomCode,
                slotId: info.slotId,
                isDedicated: info.isDedicated,
                isLobbySubscriber: this.lobbySubscribers.has(ws),
                callsign: m ? m.callsign : '',
                emblemId: m ? m.emblemId : 0,
                flags: m ? m.flags : 0,
                ffPoints: m ? m.ffPoints : 0,
                roomMeta: room
                    ? {
                          code: room.code,
                          name: room.name,
                          isPublic: room.isPublic,
                          hostSlot: room.hostSlot,
                          hostType: room.hostType,
                          hostEpoch: room.hostEpoch
                      }
                    : null
            });
        } catch {
            // ignore in non-hibernation environments
        }
    }

    restoreFromHibernation() {
        if (typeof this.ctx?.getWebSockets !== 'function') return;
        const sockets = this.ctx.getWebSockets();
        const now = Date.now();
        for (let i = 0; i < sockets.length; i++) {
            const ws = sockets[i];
            if (typeof ws.deserializeAttachment !== 'function') continue;
            let att;
            try {
                att = ws.deserializeAttachment();
            } catch {
                continue;
            }
            if (!att || typeof att !== 'object') continue;
            const info = {
                roomCode: typeof att.roomCode === 'string' ? att.roomCode : null,
                slotId: typeof att.slotId === 'number' ? att.slotId : -1,
                isDedicated: Boolean(att.isDedicated),
                winStartMs: 0,
                msgCount: 0,
                strikes: 0
            };
            this.meta.set(ws, info);
            if (att.isLobbySubscriber) {
                this.lobbySubscribers.add(ws);
            }
            if (info.roomCode && att.roomMeta) {
                let room = this.rooms.get(info.roomCode);
                if (!room) {
                    room = {
                        code: att.roomMeta.code,
                        name: att.roomMeta.name,
                        isPublic: Boolean(att.roomMeta.isPublic),
                        hostSlot: att.roomMeta.hostSlot ?? 0,
                        hostType: att.roomMeta.hostType ?? 0,
                        hostEpoch: att.roomMeta.hostEpoch ?? 1,
                        lastKeyframe: null,
                        members: [null, null, null, null, null],
                        dedicatedWs: null
                    };
                    this.rooms.set(room.code, room);
                }
                if (info.slotId === SLOT_DEDICATED) {
                    room.dedicatedWs = ws;
                } else if (info.slotId >= 0 && info.slotId < MAX_PLAYERS) {
                    room.members[info.slotId] = {
                        slotId: info.slotId,
                        callsign: att.callsign || `P${info.slotId + 1}`,
                        emblemId: att.emblemId ?? 0,
                        flags: att.flags ?? 0,
                        ffPoints: att.ffPoints ?? 0,
                        connected: true,
                        ws,
                        x: 0,
                        z: 0,
                        hasPos: false,
                        lastStateMs: now,
                        lastActivityMs: now
                    };
                }
            }
        }
    }

    makeCode() {
        for (let a = 0; a < 32; a++) {
            let code = '';
            for (let i = 0; i < ROOM_CODE_LEN; i++) {
                code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
            }
            if (!this.rooms.has(code)) return code;
        }
        return 'UB0001';
    }

    getMeta(ws) {
        let m = this.meta.get(ws);
        if (!m) {
            m = {
                roomCode: null,
                slotId: -1,
                isDedicated: false,
                winStartMs: 0,
                msgCount: 0,
                strikes: 0
            };
            this.meta.set(ws, m);
        }
        return m;
    }

    buildOpenRoomsArray() {
        const list = [];
        for (const room of this.rooms.values()) {
            if (!room.isPublic) continue;
            let players = 0;
            for (let i = 0; i < MAX_PLAYERS; i++) {
                if (room.members[i]) players++;
            }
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

    encodeRoomList() {
        const list = this.buildOpenRoomsArray();
        const buf = new ArrayBuffer(4 + 1 + list.length * 30);
        const dv = new DataView(buf);
        const u8 = new Uint8Array(buf);
        dv.setUint8(0, MSG_ROOM_LIST);
        dv.setUint8(1, SLOT_RELAY);
        dv.setUint16(2, 0, true);
        dv.setUint8(4, list.length);
        let pos = 5;
        for (let i = 0; i < list.length; i++) {
            const item = list[i];
            writeAscii(u8, pos, ROOM_CODE_LEN, item.code);
            pos += ROOM_CODE_LEN;
            writeAscii(u8, pos, MAX_ROOM_NAME_LEN, item.name);
            pos += MAX_ROOM_NAME_LEN;
            dv.setUint8(pos++, item.players);
            dv.setUint8(pos++, item.maxPlayers);
            dv.setUint8(pos++, item.hostType);
            dv.setUint8(pos++, item.status);
        }
        return u8;
    }

    broadcastLobby() {
        if (this.lobbySubscribers.size === 0) return;
        const pkt = this.encodeRoomList();
        for (const ws of this.lobbySubscribers) {
            try {
                ws.send(pkt);
            } catch {
                this.lobbySubscribers.delete(ws);
            }
        }
    }

    sendJoinAck(ws, result, slotId, hostSlot, hostEpoch, roomCode = '') {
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

    sendPlayerMeta(targetWs, m) {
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

    broadcastRoom(room, data, exceptWs = null) {
        for (let i = 0; i < MAX_PLAYERS; i++) {
            const m = room.members[i];
            if (m && m.ws !== exceptWs) {
                try {
                    m.ws.send(data);
                } catch {
                    this.removeMember(m.ws);
                }
            }
        }
        if (room.dedicatedWs && room.dedicatedWs !== exceptWs) {
            try {
                room.dedicatedWs.send(data);
            } catch {
                // close event handles cleanup
            }
        }
    }

    broadcastRoomNear(room, data, fx, fz, maxDistSq, exceptWs = null) {
        for (let i = 0; i < MAX_PLAYERS; i++) {
            const m = room.members[i];
            if (!m || m.ws === exceptWs) continue;
            if (m.hasPos) {
                const dx = m.x - fx;
                const dz = m.z - fz;
                if (dx * dx + dz * dz > maxDistSq) continue;
            }
            try {
                m.ws.send(data);
            } catch {
                this.removeMember(m.ws);
            }
        }
    }

    sendHostTransfer(room, reason) {
        const buf = new ArrayBuffer(7);
        const dv = new DataView(buf);
        dv.setUint8(0, MSG_HOST_TRANSFER);
        dv.setUint8(1, SLOT_RELAY);
        dv.setUint16(2, 0, true);
        dv.setUint8(4, room.hostSlot);
        dv.setUint8(5, room.hostEpoch);
        dv.setUint8(6, reason);
        this.broadcastRoom(room, new Uint8Array(buf));
        const newHost = room.members[room.hostSlot];
        if (newHost && room.lastKeyframe) {
            try {
                const kf = new Uint8Array(room.lastKeyframe);
                if (kf.byteLength > 4) kf[4] = room.hostEpoch & 0xff;
                newHost.ws.send(kf);
            } catch {
                // ignore
            }
        }
        for (let i = 0; i < MAX_PLAYERS; i++) {
            const m = room.members[i];
            if (m) this.persistWsAttachment(m.ws);
        }
    }

    checkStaleHost(room, senderSlot, now) {
        if (room.hostSlot === SLOT_DEDICATED || senderSlot === room.hostSlot) return;
        const host = room.members[room.hostSlot];
        if (!host || now - host.lastStateMs < HOST_STALE_MS) return;
        room.hostSlot = senderSlot;
        room.hostEpoch = (room.hostEpoch + 1) & 0xff;
        this.sendHostTransfer(room, 1);
    }

    pruneDeadMembers(room, now) {
        for (let i = 0; i < MAX_PLAYERS; i++) {
            const m = room.members[i];
            if (!m) continue;
            if (now - m.lastActivityMs >= MEMBER_TIMEOUT_MS) {
                try {
                    m.ws.close(1001, 'Idle timeout');
                } catch {
                    // ignore
                }
                this.removeMember(m.ws);
            }
        }
    }

    removeMember(ws) {
        this.lobbySubscribers.delete(ws);
        const info = this.meta.get(ws);
        if (!info || !info.roomCode) return;
        const room = this.rooms.get(info.roomCode);
        const slotId = info.slotId;
        info.roomCode = null;
        info.slotId = -1;
        if (!room) return;

        if (slotId === SLOT_DEDICATED) {
            if (room.dedicatedWs === ws) room.dedicatedWs = null;
            for (let i = 0; i < MAX_PLAYERS; i++) {
                const m = room.members[i];
                if (m) {
                    const mInfo = this.meta.get(m.ws);
                    if (mInfo) {
                        mInfo.roomCode = null;
                        mInfo.slotId = -1;
                    }
                    this.persistWsAttachment(m.ws);
                    try {
                        m.ws.close(1000, 'Dedicated host disconnected');
                    } catch {
                        // ignore
                    }
                }
                room.members[i] = null;
            }
            this.rooms.delete(room.code);
            this.persistWsAttachment(ws);
            this.broadcastLobby();
            return;
        }

        const departing = room.members[slotId];
        room.members[slotId] = null;
        this.persistWsAttachment(ws);
        if (departing) {
            const gone = { ...departing, connected: false };
            for (let i = 0; i < MAX_PLAYERS; i++) {
                const m = room.members[i];
                if (m) {
                    try {
                        this.sendPlayerMeta(m.ws, gone);
                    } catch {
                        // ignore
                    }
                }
            }
            if (room.dedicatedWs) {
                try {
                    this.sendPlayerMeta(room.dedicatedWs, gone);
                } catch {
                    // ignore
                }
            }
        }

        let firstAlive = null;
        for (let i = 0; i < MAX_PLAYERS; i++) {
            if (room.members[i]) {
                firstAlive = room.members[i];
                break;
            }
        }
        if (!firstAlive && !room.dedicatedWs) {
            this.rooms.delete(room.code);
            this.broadcastLobby();
            return;
        }

        if (room.hostSlot === slotId && firstAlive) {
            room.hostSlot = firstAlive.slotId;
            room.hostEpoch = (room.hostEpoch + 1) & 0xff;
            this.sendHostTransfer(room, 0);
        }
        this.broadcastLobby();
    }

    async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === '/rooms') {
            return new Response(JSON.stringify(this.buildOpenRoomsArray()), {
                headers: {
                    'Content-Type': 'application/json',
                    'Cache-Control': 'public, max-age=3',
                    'Access-Control-Allow-Origin': '*'
                }
            });
        }

        if (url.pathname === '/ws') {
            if (request.headers.get('Upgrade') !== 'websocket') {
                return new Response('Expected WebSocket', { status: 426 });
            }
            const pair = new WebSocketPair();
            const [client, server] = Object.values(pair);
            this.ctx.acceptWebSocket(server);
            this.getMeta(server);
            return new Response(null, { status: 101, webSocket: client });
        }

        return new Response('Not found', { status: 404 });
    }

    webSocketMessage(ws, raw) {
        const bytes =
            raw instanceof ArrayBuffer
                ? new Uint8Array(raw)
                : raw instanceof Uint8Array
                  ? raw
                  : null;
        if (!bytes || bytes.byteLength < 4) return;
        if (bytes.byteLength > MAX_FRAME_BYTES) {
            ws.close(1009, 'Frame too large');
            return;
        }

        const info = this.getMeta(ws);
        const now = Date.now();
        if (!info.isDedicated) {
            if (now - info.winStartMs >= 1000) {
                if (info.msgCount <= RATE_LIMIT_MSG_PER_SEC) info.strikes = 0;
                info.winStartMs = now;
                info.msgCount = 0;
            }
            info.msgCount++;
            if (info.msgCount > RATE_LIMIT_MSG_PER_SEC) {
                if (info.msgCount === RATE_LIMIT_MSG_PER_SEC + 1) {
                    info.strikes++;
                    if (info.strikes >= RATE_LIMIT_MAX_STRIKES) {
                        ws.close(1008, 'Rate limit exceeded');
                    }
                }
                return;
            }
        }

        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const type = dv.getUint8(0);
        const activeRoom = info.roomCode ? this.rooms.get(info.roomCode) : null;
        const isActiveHost = Boolean(activeRoom && info.slotId === activeRoom.hostSlot);
        if (
            bytes.byteLength > MAX_CLIENT_FRAME_BYTES &&
            (!isActiveHost || (type !== MSG_WORLD_SNAPSHOT && type !== MSG_WORLD_KEYFRAME))
        ) {
            ws.close(1009, 'Client frame too large');
            return;
        }
        if (activeRoom && info.slotId >= 0 && info.slotId < MAX_PLAYERS) {
            const m = activeRoom.members[info.slotId];
            if (m) m.lastActivityMs = now;
        }

        if (type === MSG_HELLO && bytes.byteLength >= 22) {
            const role = dv.getUint8(5);
            const token = readAscii(dv, 6, 16);
            const expectedToken =
                this.env && typeof this.env.RELAY_DEDICATED_TOKEN === 'string'
                    ? this.env.RELAY_DEDICATED_TOKEN
                    : '';
            if (role === 1 && (!expectedToken || token === expectedToken)) {
                info.isDedicated = true;
                this.persistWsAttachment(ws);
            }
            return;
        }

        if (type === MSG_ROOM_LIST_SUBSCRIBE) {
            this.lobbySubscribers.add(ws);
            this.persistWsAttachment(ws);
            ws.send(this.encodeRoomList());
            return;
        }
        if (type === MSG_PING) {
            ws.send(bytes);
            if (info.roomCode) {
                const room = this.rooms.get(info.roomCode);
                if (room) this.pruneDeadMembers(room, now);
            }
            return;
        }
        if (type === MSG_LEAVE) {
            this.removeMember(ws);
            return;
        }
        if (type === MSG_CREATE_ROOM && bytes.byteLength >= 41) {
            this.removeMember(ws);
            if (this.rooms.size >= MAX_ROOMS) {
                this.sendJoinAck(ws, 1, 0, 0, 0);
                return;
            }
            const isPublic = dv.getUint8(4) !== 0;
            const name =
                readAscii(dv, 5, MAX_ROOM_NAME_LEN).replace(/[^A-Za-z0-9 ]/g, '').trim() ||
                'Patrol';
            const callsign = readAscii(dv, 25, MAX_CALLSIGN_LEN);
            const emblemId = dv.getUint8(40) & 0x07;
            if (!CALLSIGN_RE.test(callsign)) {
                this.sendJoinAck(ws, 3, 0, 0, 0);
                return;
            }
            const code = this.makeCode();
            if (info.isDedicated) {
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
                this.rooms.set(code, room);
                info.roomCode = code;
                info.slotId = SLOT_DEDICATED;
                this.persistWsAttachment(ws);
                this.sendJoinAck(ws, 0, SLOT_DEDICATED, SLOT_DEDICATED, 1, code);
                this.broadcastLobby();
                return;
            }
            const member = {
                slotId: 0,
                callsign,
                emblemId,
                flags: 0,
                ffPoints: 0,
                connected: true,
                ws,
                x: 0,
                z: 0,
                hasPos: false,
                lastStateMs: Date.now(),
                lastActivityMs: Date.now()
            };
            const room = {
                code,
                name,
                isPublic,
                hostSlot: 0,
                hostType: 0,
                hostEpoch: 1,
                lastKeyframe: null,
                members: [member, null, null, null, null],
                dedicatedWs: null
            };
            this.rooms.set(code, room);
            info.roomCode = code;
            info.slotId = 0;
            this.persistWsAttachment(ws);
            this.sendJoinAck(ws, 0, 0, 0, 1, code);
            this.sendPlayerMeta(ws, member);
            this.broadcastLobby();
            return;
        }
        if (type === MSG_JOIN && bytes.byteLength >= 26) {
            this.removeMember(ws);
            const code = readAscii(dv, 4, ROOM_CODE_LEN).toUpperCase();
            const callsign = readAscii(dv, 10, MAX_CALLSIGN_LEN);
            const emblemId = dv.getUint8(25) & 0x07;
            if (!CALLSIGN_RE.test(callsign)) {
                this.sendJoinAck(ws, 3, 0, 0, 0);
                return;
            }
            const room = this.rooms.get(code);
            if (!room) {
                this.sendJoinAck(ws, 2, 0, 0, 0);
                return;
            }
            let freeSlot = -1;
            for (let i = 0; i < MAX_PLAYERS; i++) {
                const m = room.members[i];
                if (m && m.callsign.toLowerCase() === callsign.toLowerCase()) {
                    this.sendJoinAck(ws, 4, 0, 0, 0);
                    return;
                }
                if (!m && freeSlot === -1) freeSlot = i;
            }
            if (freeSlot === -1) {
                this.sendJoinAck(ws, 1, 0, 0, 0);
                return;
            }
            const member = {
                slotId: freeSlot,
                callsign,
                emblemId,
                flags: 0,
                ffPoints: 0,
                connected: true,
                ws,
                x: 0,
                z: 0,
                hasPos: false,
                lastStateMs: Date.now(),
                lastActivityMs: Date.now()
            };
            room.members[freeSlot] = member;
            info.roomCode = code;
            info.slotId = freeSlot;
            this.persistWsAttachment(ws);
            this.sendJoinAck(ws, 0, freeSlot, room.hostSlot, room.hostEpoch, code);
            for (let i = 0; i < MAX_PLAYERS; i++) {
                const m = room.members[i];
                if (m) {
                    this.sendPlayerMeta(ws, m);
                    if (m.ws !== ws) this.sendPlayerMeta(m.ws, member);
                }
            }
            if (room.dedicatedWs) {
                try {
                    this.sendPlayerMeta(room.dedicatedWs, member);
                } catch {
                    // ignore
                }
            }
            this.broadcastLobby();
            return;
        }
        if (type === MSG_WORLD_KEYFRAME) {
            const room = info.roomCode ? this.rooms.get(info.roomCode) : null;
            if (!room || info.slotId !== room.hostSlot) return;
            room.lastKeyframe = new Uint8Array(bytes);
            this.broadcastRoom(room, bytes, ws);
            return;
        }
        if (type === MSG_SUB_STATE) {
            const room = info.roomCode ? this.rooms.get(info.roomCode) : null;
            if (!room) return;
            bytes[1] = info.slotId & 0xff;
            if (bytes.byteLength >= 12 && info.slotId >= 0 && info.slotId < MAX_PLAYERS) {
                const m = room.members[info.slotId];
                if (m) {
                    m.x = dv.getFloat32(4, true);
                    m.z = dv.getFloat32(8, true);
                    m.hasPos = true;
                    m.lastStateMs = now;
                }
                this.checkStaleHost(room, info.slotId, now);
                this.pruneDeadMembers(room, now);
            }
            this.broadcastRoom(room, bytes, ws);
            return;
        }
        if (type === MSG_FIRE) {
            const room = info.roomCode ? this.rooms.get(info.roomCode) : null;
            if (!room) return;
            if (bytes.byteLength >= 5) {
                const weapon = dv.getUint8(4);
                if (weapon >= FIRE_WEAPON_CORVETTE_SHELL && info.slotId !== room.hostSlot) {
                    return;
                }
            }
            bytes[1] = info.slotId & 0xff;
            if (bytes.byteLength >= 18) {
                const fx = dv.getFloat32(6, true);
                const fz = dv.getFloat32(14, true);
                this.broadcastRoomNear(room, bytes, fx, fz, FIRE_PROXIMITY_RADIUS_SQ, ws);
            } else {
                this.broadcastRoom(room, bytes, ws);
            }
            return;
        }
        if (type === MSG_WORLD_SNAPSHOT) {
            const room = info.roomCode ? this.rooms.get(info.roomCode) : null;
            if (!room || info.slotId !== room.hostSlot) return;
            this.broadcastRoom(room, bytes, ws);
            return;
        }
        if (type === MSG_HIT) {
            const room = info.roomCode ? this.rooms.get(info.roomCode) : null;
            if (!room) return;
            bytes[1] = info.slotId & 0xff;
            this.broadcastRoom(room, bytes, ws);
            return;
        }
        if (type === MSG_STATE_EVENT) {
            const room = info.roomCode ? this.rooms.get(info.roomCode) : null;
            if (!room || info.slotId !== room.hostSlot) return;
            this.broadcastRoom(room, bytes, ws);
        }
    }

    webSocketClose(ws) {
        this.removeMember(ws);
        this.meta.delete(ws);
    }

    webSocketError(ws) {
        this.removeMember(ws);
        this.meta.delete(ws);
    }
}
