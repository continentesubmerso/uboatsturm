import {
    decodeFire,
    decodeSubState,
    encodeFire,
    encodeSubState,
    FireMsg,
    JoinResult,
    MAX_CALLSIGN_LEN,
    MAX_ROOM_NAME_LEN,
    MSG_CREATE_ROOM,
    MSG_FIRE,
    MSG_HIT,
    MSG_HOST_TRANSFER,
    MSG_JOIN,
    MSG_JOIN_ACK,
    MSG_LEAVE,
    MSG_PING,
    MSG_PLAYER_META,
    MSG_ROOM_LIST,
    MSG_ROOM_LIST_SUBSCRIBE,
    MSG_STATE_EVENT,
    MSG_SUB_STATE,
    MSG_WORLD_KEYFRAME,
    MSG_WORLD_SNAPSHOT,
    NetReader,
    NetWriter,
    PlayerMetaMsg,
    ROOM_CODE_LEN,
    RoomListItem,
    sanitizeCallsign,
    sanitizeRoomName,
    SubNetState
} from './protocol';
import { session } from './SessionContext';
import {
    createWorldSnapshotBuf,
    decodeWorldSnapshot,
    encodeWorldSnapshot,
    WorldSnapshotBuf
} from '../systems/EncounterNetCodec';
import type { AtlanticEncounterDirector } from '../systems/AtlanticEncounterDirector';

const CALLSIGN_KEY = 'uboatsturm.callsign';
const EMBLEM_KEY = 'uboatsturm.emblemId';

export interface JoinAckEvent {
    result: JoinResult;
    slotId: number;
    hostSlot: number;
    hostEpoch: number;
    serverTimeMs: number;
}

export interface HostTransferEvent {
    newHostSlot: number;
    newEpoch: number;
    reason: number;
}

export function loadSavedCallsign(): string {
    try {
        const raw = window.localStorage.getItem(CALLSIGN_KEY);
        return raw ? sanitizeCallsign(raw) : session.callsign;
    } catch {
        return session.callsign;
    }
}

export function saveCallsign(callsign: string): void {
    const clean = sanitizeCallsign(callsign);
    session.callsign = clean || 'U96';
    try {
        window.localStorage.setItem(CALLSIGN_KEY, session.callsign);
    } catch {
        // iframe ou navegação privada
    }
}

export function loadSavedEmblemId(): number {
    try {
        const raw = window.localStorage.getItem(EMBLEM_KEY);
        const n = raw ? parseInt(raw, 10) : session.emblemId;
        return Number.isFinite(n) && n >= 0 && n <= 7 ? n : session.emblemId;
    } catch {
        return session.emblemId;
    }
}

export function saveEmblemId(id: number): void {
    session.emblemId = Math.max(0, Math.min(7, id | 0));
    try {
        window.localStorage.setItem(EMBLEM_KEY, String(session.emblemId));
    } catch {
        // iframe ou navegação privada
    }
}

export class NetSession {
    public ws: WebSocket | null = null;
    public connected = false;
    public hostSlot = 0;
    public hostEpoch = 0;
    public roomCode = '';

    private seq = 0;
    private localProjSeq = 1;
    private connectTimer: number | null = null;
    private pingTimer: number | null = null;
    private readonly writer = new NetWriter();
    private readonly reader = new NetReader();
    private readonly rxSubState: SubNetState = {
        x: 0,
        z: 0,
        yCm: 0,
        headingRad: 0,
        speedCmS: 0,
        rudderDeg: 0,
        throttleIdx: 2,
        depthState: 0,
        flags: 0,
        hullPct: 100,
        crewMask: 0x3f,
        flakAzRad: 0,
        flakElDeg: 0,
        gunAzRad: 0,
        periscopeExt: 0
    };
    private readonly rxMeta: PlayerMetaMsg = {
        slotId: 0,
        connected: false,
        callsign: '',
        emblemId: 0,
        flags: 0,
        ffPoints: 0
    };
    private readonly cachedMeta: PlayerMetaMsg[] = Array.from({ length: 5 }, (_, slotId) => ({
        slotId,
        connected: false,
        callsign: '',
        emblemId: 0,
        flags: 0,
        ffPoints: 0
    }));
    private readonly hasCachedMeta = new Uint8Array(5);
    private readonly rxWorldSnap: WorldSnapshotBuf = createWorldSnapshotBuf();
    private readonly rxFire: FireMsg = {
        weapon: 0,
        sourceIdx: 0xff,
        x: 0,
        y: 0,
        z: 0,
        azRad: 0,
        elOrParam: 0
    };
    private readonly txFire: FireMsg = {
        weapon: 0,
        sourceIdx: 0xff,
        x: 0,
        y: 0,
        z: 0,
        azRad: 0,
        elOrParam: 0
    };

    public onRoomList?: (rooms: RoomListItem[]) => void;
    public onJoinAck?: (evt: JoinAckEvent) => void;
    public onPlayerMeta?: (meta: PlayerMetaMsg) => void;
    public onSubState?: (senderSlot: number, state: SubNetState) => void;
    public onWorldSnapshot?: (snap: WorldSnapshotBuf, isKeyframe: boolean) => void;
    public onFire?: (senderSlot: number, msg: FireMsg) => void;
    public onHit?: (
        senderSlot: number,
        kind: number,
        targetIdx: number,
        weapon: number,
        projectileId: number,
        x: number,
        z: number,
        damageQ: number
    ) => void;
    public onStateEvent?: (
        eventCode: number,
        a: number,
        b: number,
        c: number,
        x: number,
        z: number
    ) => void;
    public onHostTransfer?: (evt: HostTransferEvent) => void;
    public onDisconnect?: (reason: string) => void;

    public getRelayUrl(): string {
        return import.meta.env.VITE_RELAY_URL ?? 'ws://localhost:8080/ws';
    }

    public connect(onOpen?: () => void, onFail?: (err: string) => void): void {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            onOpen?.();
            return;
        }
        this.disconnect();

        let opened = false;
        const url = this.getRelayUrl();
        try {
            const ws = new WebSocket(url);
            ws.binaryType = 'arraybuffer';
            this.ws = ws;

            this.connectTimer = window.setTimeout(() => {
                if (!opened) {
                    this.disconnect();
                    onFail?.('Server offline (5s timeout)');
                }
            }, 5000);

            ws.onopen = () => {
                opened = true;
                this.connected = true;
                if (this.connectTimer !== null) {
                    window.clearTimeout(this.connectTimer);
                    this.connectTimer = null;
                }
                this.stopPing();
                this.pingTimer = window.setInterval(() => this.sendPing(), 5000);
                onOpen?.();
            };

            ws.onmessage = (ev) => {
                if (ev.data instanceof ArrayBuffer) {
                    this.handlePacket(ev.data);
                }
            };

            ws.onerror = () => {
                if (!opened) {
                    this.disconnect();
                    onFail?.('Could not connect to relay server');
                }
            };

            ws.onclose = (ev) => {
                const wasConnected = this.connected;
                this.connected = false;
                this.ws = null;
                if (this.connectTimer !== null) {
                    window.clearTimeout(this.connectTimer);
                    this.connectTimer = null;
                }
                this.stopPing();
                if (wasConnected) {
                    console.warn('Relay closed', ev.code, ev.reason);
                    this.onDisconnect?.(
                        ev.reason
                            ? `Connection lost (${ev.code} ${ev.reason})`
                            : `Connection lost (${ev.code})`
                    );
                }
            };
        } catch {
            onFail?.('Invalid relay URL');
        }
    }

    private stopPing(): void {
        if (this.pingTimer !== null) {
            window.clearInterval(this.pingTimer);
            this.pingTimer = null;
        }
    }

    public disconnect(): void {
        this.stopPing();
        if (this.connectTimer !== null) {
            window.clearTimeout(this.connectTimer);
            this.connectTimer = null;
        }
        if (this.ws) {
            try {
                if (this.ws.readyState === WebSocket.OPEN) {
                    this.writer.reset(MSG_LEAVE, session.localSlot, this.seq++);
                    this.ws.send(this.writer.finish());
                }
                this.ws.close();
            } catch {
                // ignore
            }
            this.ws = null;
        }
        this.connected = false;
        this.roomCode = '';
        this.hasCachedMeta.fill(0);
    }

    public subscribeRoomList(): void {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.writer.reset(MSG_ROOM_LIST_SUBSCRIBE, session.localSlot, this.seq++);
        this.ws.send(this.writer.finish());
    }

    public createRoom(
        name: string,
        isPublic: boolean,
        callsign: string,
        emblemId: number
    ): void {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.roomCode = '';
        this.hasCachedMeta.fill(0);
        this.writer.reset(MSG_CREATE_ROOM, 0, this.seq++);
        this.writer.writeU8(isPublic ? 1 : 0);
        this.writer.writeFixedAscii(sanitizeRoomName(name), MAX_ROOM_NAME_LEN);
        this.writer.writeFixedAscii(sanitizeCallsign(callsign), MAX_CALLSIGN_LEN);
        this.writer.writeU8(emblemId & 0xff);
        this.ws.send(this.writer.finish());
    }

    public joinRoom(code: string, callsign: string, emblemId: number): void {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.hasCachedMeta.fill(0);
        const cleanCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LEN);
        this.roomCode = cleanCode;
        this.writer.reset(MSG_JOIN, 0, this.seq++);
        this.writer.writeFixedAscii(cleanCode, ROOM_CODE_LEN);
        this.writer.writeFixedAscii(sanitizeCallsign(callsign), MAX_CALLSIGN_LEN);
        this.writer.writeU8(emblemId & 0xff);
        this.ws.send(this.writer.finish());
    }

    public sendSubState(state: SubNetState): void {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const bytes = encodeSubState(this.writer, session.localSlot, this.seq++, state);
        this.ws.send(bytes);
    }

    public sendWorldSnapshot(
        director: AtlanticEncounterDirector,
        isKeyframe: boolean
    ): void {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const bytes = encodeWorldSnapshot(
            this.writer,
            session.localSlot,
            this.seq++,
            this.hostEpoch,
            Date.now(),
            director,
            isKeyframe
        );
        this.ws.send(bytes);
    }

    public sendFire(
        weapon: number,
        sourceIdx: number,
        x: number,
        y: number,
        z: number,
        azRad: number,
        elOrParam: number,
        senderSlotOverride?: number
    ): void {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const m = this.txFire;
        m.weapon = weapon;
        m.sourceIdx = sourceIdx;
        m.x = x;
        m.y = y;
        m.z = z;
        m.azRad = azRad;
        m.elOrParam = elOrParam;
        const bytes = encodeFire(
            this.writer,
            senderSlotOverride ?? session.localSlot,
            this.seq++,
            m
        );
        this.ws.send(bytes);
    }

    public replayCachedPlayerMeta(cb: (meta: PlayerMetaMsg) => void): void {
        for (let i = 0; i < 5; i++) {
            if (this.hasCachedMeta[i] !== 0) {
                cb(this.cachedMeta[i]);
            }
        }
    }

    public sendHitClaim(
        kind: number,
        targetIdx: number,
        weapon: number,
        x: number,
        z: number,
        damageQ: number
    ): void {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.localProjSeq = ((this.localProjSeq + 1) & 0xffff) || 1;
        this.writer.reset(MSG_HIT, session.localSlot, this.seq++);
        this.writer.writeU8(kind);
        this.writer.writeU8(targetIdx);
        this.writer.writeU8(weapon);
        this.writer.writeU16(this.localProjSeq);
        this.writer.writeF32(x);
        this.writer.writeF32(z);
        this.writer.writeU8(damageQ);
        this.ws.send(this.writer.finish());
    }

    public sendStateEvent(
        eventCode: number,
        a: number,
        b: number,
        c: number,
        x: number,
        z: number
    ): void {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.writer.reset(MSG_STATE_EVENT, session.localSlot, this.seq++);
        this.writer.writeU8(eventCode);
        this.writer.writeU8(a);
        this.writer.writeU8(b);
        this.writer.writeU8(c);
        this.writer.writeF32(x);
        this.writer.writeF32(z);
        this.ws.send(this.writer.finish());
    }

    public sendPing(): void {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.writer.reset(MSG_PING, session.localSlot, this.seq++);
        this.writer.writeU32(Date.now() >>> 0);
        this.ws.send(this.writer.finish());
    }

    private handlePacket(buf: ArrayBuffer): void {
        if (buf.byteLength < 4) return;
        const r = this.reader.reset(buf);
        const type = r.readU8();
        const senderSlot = r.readU8();
        r.readU16(); // seq

        switch (type) {
            case MSG_ROOM_LIST: {
                if (r.remaining() < 1) return;
                const count = r.readU8();
                const items: RoomListItem[] = [];
                for (let i = 0; i < count && r.remaining() >= 30; i++) {
                    items.push({
                        code: r.readFixedAscii(ROOM_CODE_LEN),
                        name: r.readFixedAscii(MAX_ROOM_NAME_LEN),
                        players: r.readU8(),
                        maxPlayers: r.readU8(),
                        hostType: r.readU8(),
                        status: r.readU8()
                    });
                }
                this.onRoomList?.(items);
                break;
            }
            case MSG_JOIN_ACK: {
                if (r.remaining() < 8) return;
                const result = r.readU8() as JoinResult;
                const slotId = r.readU8();
                const hostSlot = r.readU8();
                const hostEpoch = r.readU8();
                const serverTimeMs = r.readU32();
                const ackCode =
                    r.remaining() >= ROOM_CODE_LEN ? r.readFixedAscii(ROOM_CODE_LEN) : '';
                if (result === JoinResult.OK) {
                    session.localSlot = slotId;
                    session.isHost = slotId === hostSlot;
                    this.hostSlot = hostSlot;
                    this.hostEpoch = hostEpoch;
                    if (ackCode) this.roomCode = ackCode;
                }
                this.onJoinAck?.({ result, slotId, hostSlot, hostEpoch, serverTimeMs });
                break;
            }
            case MSG_PLAYER_META: {
                if (r.remaining() < 20) return;
                const m = this.rxMeta;
                m.slotId = r.readU8();
                m.connected = r.readU8() !== 0;
                m.callsign = r.readFixedAscii(MAX_CALLSIGN_LEN);
                m.emblemId = r.readU8();
                m.flags = r.readU8();
                m.ffPoints = r.readU8();
                if (m.slotId >= 0 && m.slotId < 5) {
                    const c = this.cachedMeta[m.slotId];
                    c.slotId = m.slotId;
                    c.connected = m.connected;
                    c.callsign = m.callsign;
                    c.emblemId = m.emblemId;
                    c.flags = m.flags;
                    c.ffPoints = m.ffPoints;
                    this.hasCachedMeta[m.slotId] = 1;
                }
                this.onPlayerMeta?.(m);
                break;
            }
            case MSG_SUB_STATE: {
                if (r.remaining() < 26) return;
                decodeSubState(r, this.rxSubState);
                this.onSubState?.(senderSlot, this.rxSubState);
                break;
            }
            case MSG_WORLD_SNAPSHOT:
            case MSG_WORLD_KEYFRAME: {
                const isKeyframe = type === MSG_WORLD_KEYFRAME;
                if (!decodeWorldSnapshot(r, this.rxWorldSnap, isKeyframe)) return;
                if (((this.rxWorldSnap.epoch - this.hostEpoch) & 0xff) >= 128) return;
                this.onWorldSnapshot?.(this.rxWorldSnap, isKeyframe);
                break;
            }
            case MSG_FIRE: {
                if (r.remaining() < 20) return;
                decodeFire(r, this.rxFire);
                this.onFire?.(senderSlot, this.rxFire);
                break;
            }
            case MSG_HIT: {
                if (r.remaining() < 14) return;
                const kind = r.readU8();
                const targetIdx = r.readU8();
                const weapon = r.readU8();
                const projectileId = r.readU16();
                const x = r.readF32();
                const z = r.readF32();
                const damageQ = r.readU8();
                this.onHit?.(senderSlot, kind, targetIdx, weapon, projectileId, x, z, damageQ);
                break;
            }
            case MSG_STATE_EVENT: {
                if (r.remaining() < 12) return;
                const eventCode = r.readU8();
                const a = r.readU8();
                const b = r.readU8();
                const c = r.readU8();
                const x = r.readF32();
                const z = r.readF32();
                this.onStateEvent?.(eventCode, a, b, c, x, z);
                break;
            }
            case MSG_HOST_TRANSFER: {
                if (r.remaining() < 3) return;
                const newHostSlot = r.readU8();
                const newEpoch = r.readU8();
                const reason = r.readU8();
                this.hostSlot = newHostSlot;
                this.hostEpoch = newEpoch;
                session.isHost = session.localSlot === newHostSlot;
                this.onHostTransfer?.({ newHostSlot, newEpoch, reason });
                break;
            }
        }
    }
}

export const netSession = new NetSession();
