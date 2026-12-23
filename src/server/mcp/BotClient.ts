/**
 * Cliente headless de jogador (`role = 0`) para o servidor MCP `uboat-mcp`.
 * Reaproveita o codec binário Zero-GC de `src/game/net/protocol.ts` e a lib `ws`
 * (sem Phaser, WebGL ou áudio).
 */
import {
    computeMultiplayerSpawn,
    MULTIPLAYER_SPAWN_PROTECTION_SEC,
    resolveSubHullSeparation,
    type SeparationDeltaOut,
    type SpawnPoseOut
} from '../../game/net/MultiplayerRules.js';
import {
    encodeFire,
    encodeSubState,
    decodeSubState,
    FIRE_WEAPON_FLAK_START,
    FIRE_WEAPON_FLAK_STOP,
    FIRE_WEAPON_GUN88,
    FIRE_WEAPON_TORPEDO,
    MAX_CALLSIGN_LEN,
    MAX_ROOM_NAME_LEN,
    MSG_CREATE_ROOM,
    MSG_HELLO,
    MSG_HIT,
    MSG_HOST_TRANSFER,
    MSG_JOIN,
    MSG_JOIN_ACK,
    MSG_LEAVE,
    MSG_PLAYER_META,
    MSG_ROOM_LIST,
    MSG_ROOM_LIST_SUBSCRIBE,
    MSG_STATE_EVENT,
    MSG_SUB_STATE,
    MSG_WORLD_KEYFRAME,
    MSG_WORLD_SNAPSHOT,
    NetReader,
    NetWriter,
    PROTO_VERSION,
    ROOM_CODE_LEN,
    sanitizeCallsign,
    type FireMsg,
    type RoomListItem,
    type SubNetState
} from '../../game/net/protocol.js';

declare const process: { env: Record<string, string | undefined>; argv: string[] };
declare function setTimeout(cb: () => void, ms: number): unknown;
declare function clearTimeout(id: unknown): void;
declare function setInterval(cb: () => void, ms: number): unknown;
declare function clearInterval(id: unknown): void;

interface WsLike {
    readyState: number;
    binaryType: string;
    send(data: Uint8Array): void;
    close(): void;
    on(event: string, listener: (...args: unknown[]) => void): void;
}

const TWO_PI = Math.PI * 2;
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
const DEPTH_LABEL = ['SURFACE', 'PERISCOPE', 'DEEP'] as const;
const THROTTLE_SPEED_MPS = [-6.5, 0, 5.6, 11.2, 16.8] as const;
const MAX_EVENTS = 20;
const TACTICAL_MAX_DIST_M = 3500;
const TACTICAL_MAX_ITEMS = 4;
const TACTICAL_MAX_EVENTS = 5;
const SUB_AVOID_RADIUS_M = 180;

export type AutoPatrolMode = 'hunt_convoy' | 'patrol_lorient' | 'attack_corvette' | 'friendly_fire_test';

const SUB_FLAG_RENEGADE = 1 << 0;
const SUB_FLAG_HUNTED = 1 << 1;
const SUB_FLAG_SPAWN_PROTECTED = 1 << 7;

const EVT_RENEGADE_ON = 5;
const EVT_HUNT_ON = 7;
const EVT_SUB_DAMAGE = 8;

const WEAPON_DAMAGE_PCT = [75, 28, 4, 30, 60] as const;

interface RemoteSubEntry {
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

interface ShipEntry {
    idx: number;
    active: boolean;
    stateIdx: number;
    x: number;
    z: number;
    headingRad: number;
    hp: number;
}

interface CatalinaEntry {
    idx: number;
    active: boolean;
    x: number;
    y: number;
    z: number;
    headingRad: number;
}

export interface BotEventEntry {
    tMs: number;
    type: string;
    summary: string;
}

export class BotClient {
    private readonly relayUrl: string;
    private ws: WsLike | null = null;
    private tickTimer: ReturnType<typeof setInterval> | null = null;
    private seq = 1;
    private localProjSeq = 1;
    private spawnProtectTimer = 0;
    private connected = false;

    private slotId = -1;
    private hostSlot = -1;
    private hostEpoch = 0;
    private roomCode = '';
    private callsign = 'UBot';
    private emblemId = 0;

    // Estado local do submarino (Zero-GC)
    private x = 1040;
    private y = 0;
    private z = 450;
    private headingRad = Math.PI * 1.5; // 270° (Oeste)
    private throttleIdx = 2; // KF
    private rudderDeg = 0;
    private depthState = 0; // 0=SURFACE, 1=PERISCOPE, 2=DEEP
    private hullPct = 100;
    private crewMask = 0x3f;
    private flags = 0;
    private convoysSunk = 0;
    private escalationTier = 0;

    // Estado Zero-GC da patrulha autônoma (run_auto_patrol)
    private patrolActive = false;
    private patrolMode: AutoPatrolMode = 'hunt_convoy';
    private patrolTargetIdx = -1;
    private patrolEndMs = 0;
    private patrolDurationSec = 60;
    private patrolSpawnX = 0;
    private patrolSpawnZ = 0;
    private patrolGunCd = 0;
    private patrolTorpCd = 0;
    private patrolFlakCd = 0;
    private patrolFlakOn = false;
    private patrolShots = 0;
    private patrolHitsClaimed = 0;
    private patrolHitsReceived = 0;
    private patrolSunkEvents = 0;
    private patrolMinHull = 100;
    private patrolMaxDist = 0;
    private patrolResolve: ((summary: Record<string, unknown>) => void) | null = null;

    private readonly writer = new NetWriter();
    private readonly reader = new NetReader();
    private readonly fireBuf: FireMsg = {
        weapon: 0,
        sourceIdx: 0xff,
        x: 0,
        y: 0,
        z: 0,
        azRad: 0,
        elOrParam: 0
    };
    private readonly localStateBuf: SubNetState = {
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
    private readonly rxSubBuf: SubNetState = {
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

    private readonly remoteSubs: RemoteSubEntry[] = [];
    private readonly freighters: ShipEntry[] = [];
    private readonly corvettes: ShipEntry[] = [];
    private readonly catalinas: CatalinaEntry[] = [];
    private readonly events: BotEventEntry[] = [];
    private readonly spawnScratch: SpawnPoseOut = { x: 0, z: 0, headingRad: 0 };
    private readonly sepScratch: SeparationDeltaOut = { dx: 0, dz: 0, collided: false };
    private eventHead = 0;
    private eventCount = 0;

    private pendingRoomList: ((rooms: RoomListItem[]) => void) | null = null;
    private pendingJoinAck: ((ack: { result: number; slotId: number; hostSlot: number; hostEpoch: number }) => void) | null = null;

    constructor(relayUrl: string) {
        this.relayUrl = relayUrl;
        for (let i = 0; i < 5; i++) {
            this.remoteSubs.push({
                slotId: i,
                connected: false,
                callsign: '',
                emblemId: 0,
                flags: 0,
                x: 0,
                y: 0,
                z: 0,
                headingRad: 0,
                depthState: 0,
                hullPct: 100
            });
        }
        for (let i = 0; i < 8; i++) {
            this.freighters.push({ idx: i, active: false, stateIdx: 3, x: 0, z: 0, headingRad: 0, hp: 0 });
        }
        for (let i = 0; i < 4; i++) {
            this.corvettes.push({ idx: i, active: false, stateIdx: 3, x: 0, z: 0, headingRad: 0, hp: 0 });
        }
        for (let i = 0; i < 3; i++) {
            this.catalinas.push({ idx: i, active: false, x: 0, y: 28, z: 0, headingRad: 0 });
        }
    }

    private pushEvent(type: string, summary: string): void {
        const entry = this.events[this.eventHead];
        if (entry) {
            entry.tMs = Date.now();
            entry.type = type;
            entry.summary = summary;
        } else {
            this.events[this.eventHead] = { tMs: Date.now(), type, summary };
        }
        this.eventHead = (this.eventHead + 1) % MAX_EVENTS;
        if (this.eventCount < MAX_EVENTS) this.eventCount++;
    }

    private async ensureConnected(): Promise<WsLike> {
        if (this.ws && this.ws.readyState === 1) return this.ws;
        const mod = (await import('ws' as string)) as { default: new (url: string) => WsLike };
        const WsCtor = mod.default;
        const ws = new WsCtor(this.relayUrl);
        ws.binaryType = 'arraybuffer';
        this.ws = ws;

        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Relay connection timeout (5s)')), 5000);
            ws.on('open', () => {
                clearTimeout(timer);
                this.connected = true;
                this.sendHello();
                resolve();
            });
            ws.on('error', (err: unknown) => {
                clearTimeout(timer);
                reject(err instanceof Error ? err : new Error(String(err)));
            });
        });

        ws.on('message', (raw: unknown) => {
            const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer);
            const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
            this.handlePacket(buf as ArrayBuffer);
        });
        ws.on('close', () => {
            this.connected = false;
            this.finishAutoPatrol();
            this.stopLoop();
        });
        return ws;
    }

    private sendHello(): void {
        if (!this.ws || this.ws.readyState !== 1) return;
        this.writer.reset(MSG_HELLO, 0, this.seq++);
        this.writer.writeU8(PROTO_VERSION);
        this.writer.writeU8(0); // role = player
        this.writer.writeFixedAscii('', 16);
        this.ws.send(this.writer.finish());
    }

    private startLoop(): void {
        if (this.tickTimer) return;
        const dt = 0.1; // 10 Hz
        this.tickTimer = setInterval(() => {
            if (!this.ws || this.ws.readyState !== 1 || this.slotId < 0) return;
            if (this.patrolActive) {
                this.stepAutoPatrol(dt);
            }
            const speed = THROTTLE_SPEED_MPS[this.throttleIdx] ?? 0;
            const turnRate = (this.rudderDeg / 35) * 0.22;
            this.headingRad = ((this.headingRad + turnRate * dt) % TWO_PI + TWO_PI) % TWO_PI;
            this.x += Math.sin(this.headingRad) * speed * dt;
            this.z -= Math.cos(this.headingRad) * speed * dt;
            const targetY = this.depthState === 0 ? 0 : this.depthState === 1 ? -15 : -50;
            this.y += (targetY - this.y) * Math.min(1, dt * 1.5);

            // Separação física longitudinal 3×3 contra outros submarinos na mesma cota
            for (let i = 0; i < this.remoteSubs.length; i++) {
                const m = this.remoteSubs[i];
                if (!m.connected || m.slotId === this.slotId || m.depthState !== this.depthState) continue;
                const sep = resolveSubHullSeparation(
                    this.x,
                    this.z,
                    this.headingRad,
                    m.x,
                    m.z,
                    m.headingRad,
                    this.sepScratch
                );
                if (sep.collided) {
                    this.x += sep.dx * 0.5;
                    this.z += sep.dz * 0.5;
                }
            }

            if (this.spawnProtectTimer > 0) {
                this.spawnProtectTimer = Math.max(0, this.spawnProtectTimer - dt);
                this.flags |= SUB_FLAG_SPAWN_PROTECTED;
            } else {
                this.flags &= ~SUB_FLAG_SPAWN_PROTECTED;
            }

            const s = this.localStateBuf;
            s.x = this.x;
            s.z = this.z;
            s.yCm = Math.round(this.y * 100);
            s.headingRad = this.headingRad;
            s.speedCmS = Math.round(speed * 100);
            s.rudderDeg = this.rudderDeg;
            s.throttleIdx = this.throttleIdx;
            s.depthState = this.depthState;
            s.flags = this.flags;
            s.hullPct = this.hullPct;
            s.crewMask = this.crewMask;
            s.periscopeExt = this.depthState === 1 ? 255 : 0;
            this.ws.send(encodeSubState(this.writer, this.slotId, this.seq++, s));
        }, 100);
    }

    private stopLoop(): void {
        if (this.tickTimer) {
            clearInterval(this.tickTimer);
            this.tickTimer = null;
        }
    }

    private handlePacket(buf: ArrayBuffer): void {
        if (buf.byteLength < 4) return;
        const r = this.reader.reset(buf);
        const type = r.readU8();
        const senderSlot = r.readU8();
        r.readU16();

        switch (type) {
            case MSG_ROOM_LIST: {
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
                const cb = this.pendingRoomList;
                this.pendingRoomList = null;
                cb?.(items);
                break;
            }
            case MSG_JOIN_ACK: {
                const result = r.readU8();
                const slotId = r.readU8();
                const hostSlot = r.readU8();
                const hostEpoch = r.readU8();
                if (result === 0) {
                    this.slotId = slotId;
                    this.hostSlot = hostSlot;
                    this.hostEpoch = hostEpoch;
                    const spawn = computeMultiplayerSpawn(slotId, this.remoteSubs, this.spawnScratch);
                    this.x = spawn.x;
                    this.z = spawn.z;
                    this.headingRad = spawn.headingRad;
                    this.hullPct = 100;
                    this.spawnProtectTimer = MULTIPLAYER_SPAWN_PROTECTION_SEC;
                    this.flags |= SUB_FLAG_SPAWN_PROTECTED;
                    this.startLoop();
                }
                const cb = this.pendingJoinAck;
                this.pendingJoinAck = null;
                cb?.({ result, slotId, hostSlot, hostEpoch });
                break;
            }
            case MSG_PLAYER_META: {
                const slotId = r.readU8();
                const conn = r.readU8() !== 0;
                const callsign = r.readFixedAscii(MAX_CALLSIGN_LEN);
                const emblemId = r.readU8();
                const flags = r.readU8();
                if (slotId >= 0 && slotId < 5) {
                    const m = this.remoteSubs[slotId];
                    m.connected = conn;
                    m.callsign = callsign;
                    m.emblemId = emblemId;
                    m.flags = flags;
                }
                this.pushEvent('PLAYER_META', `slot=${slotId} ${callsign} connected=${conn}`);
                break;
            }
            case MSG_SUB_STATE: {
                if (r.remaining() < 24) return;
                decodeSubState(r, this.rxSubBuf);
                if (senderSlot >= 0 && senderSlot < 5 && senderSlot !== this.slotId) {
                    const m = this.remoteSubs[senderSlot];
                    m.connected = true;
                    m.x = this.rxSubBuf.x;
                    m.y = this.rxSubBuf.yCm * 0.01;
                    m.z = this.rxSubBuf.z;
                    m.headingRad = this.rxSubBuf.headingRad;
                    m.depthState = this.rxSubBuf.depthState;
                    m.hullPct = this.rxSubBuf.hullPct;
                    m.flags = this.rxSubBuf.flags;
                }
                break;
            }
            case MSG_WORLD_SNAPSHOT:
            case MSG_WORLD_KEYFRAME: {
                const isKeyframe = type === MSG_WORLD_KEYFRAME;
                const epoch = r.readU8();
                r.readU32(); // hostTimeMs
                if (epoch < this.hostEpoch) return;
                const fCount = r.readU8();
                for (let i = 0; i < fCount && i < 8; i++) {
                    const f = this.freighters[i];
                    f.active = r.readU8() !== 0;
                    f.stateIdx = r.readU8();
                    f.x = r.readF32();
                    f.z = r.readF32();
                    f.headingRad = (r.readU16() / 65535) * TWO_PI;
                    f.hp = r.readU8();
                }
                const cCount = r.readU8();
                for (let i = 0; i < cCount && i < 4; i++) {
                    const c = this.corvettes[i];
                    c.active = r.readU8() !== 0;
                    c.stateIdx = r.readU8();
                    c.x = r.readF32();
                    c.z = r.readF32();
                    c.headingRad = (r.readU16() / 65535) * TWO_PI;
                    c.hp = r.readU8();
                }
                const aCount = r.readU8();
                for (let i = 0; i < aCount && i < 3; i++) {
                    const a = this.catalinas[i];
                    a.active = r.readU8() !== 0;
                    a.x = r.readF32();
                    a.y = r.readI16() * 0.1;
                    a.z = r.readF32();
                    a.headingRad = (r.readU16() / 65535) * TWO_PI;
                }
                if (isKeyframe && r.remaining() >= 3) {
                    const newConvoysSunk = r.readU16();
                    if (this.patrolActive && newConvoysSunk > this.convoysSunk) {
                        this.patrolSunkEvents += newConvoysSunk - this.convoysSunk;
                    }
                    this.convoysSunk = newConvoysSunk;
                    this.escalationTier = r.readU8();
                }
                break;
            }
            case MSG_HIT: {
                if (r.remaining() < 14) return;
                const kind = r.readU8();
                const targetIdx = r.readU8();
                const weapon = r.readU8();
                this.pushEvent('HIT', `from=${senderSlot} kind=${kind} target=${targetIdx} w=${weapon}`);
                break;
            }
            case MSG_STATE_EVENT: {
                if (r.remaining() < 12) return;
                const ev = r.readU8();
                const a = r.readU8();
                const b = r.readU8();
                const c = r.readU8();
                if (ev === EVT_SUB_DAMAGE && a === this.slotId) {
                    if (this.patrolActive) {
                        this.patrolHitsReceived++;
                    }
                    const dmg = WEAPON_DAMAGE_PCT[c] ?? 20;
                    this.hullPct = Math.max(0, this.hullPct - dmg);
                    if (this.hullPct <= 0) {
                        const spawn = computeMultiplayerSpawn(this.slotId, this.remoteSubs, this.spawnScratch);
                        this.x = spawn.x;
                        this.z = spawn.z;
                        this.headingRad = spawn.headingRad;
                        this.hullPct = 100;
                        this.flags &= ~(SUB_FLAG_RENEGADE | SUB_FLAG_HUNTED);
                        this.spawnProtectTimer = MULTIPLAYER_SPAWN_PROTECTION_SEC;
                        this.flags |= SUB_FLAG_SPAWN_PROTECTED;
                    }
                } else if (ev === EVT_RENEGADE_ON && a === this.slotId) {
                    this.flags |= SUB_FLAG_RENEGADE;
                } else if (ev === EVT_HUNT_ON && a === this.slotId) {
                    this.flags |= SUB_FLAG_HUNTED;
                }
                this.pushEvent('STATE_EVENT', `code=${ev} a=${a} b=${b} c=${c}`);
                break;
            }
            case MSG_HOST_TRANSFER: {
                this.hostSlot = r.readU8();
                this.hostEpoch = r.readU8();
                this.pushEvent('HOST_TRANSFER', `newHost=${this.hostSlot} epoch=${this.hostEpoch}`);
                break;
            }
        }
    }

    public async listRooms(): Promise<RoomListItem[]> {
        const ws = await this.ensureConnected();
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pendingRoomList = null;
                reject(new Error('list_rooms timeout'));
            }, 4000);
            this.pendingRoomList = (rooms) => {
                clearTimeout(timer);
                resolve(rooms);
            };
            this.writer.reset(MSG_ROOM_LIST_SUBSCRIBE, 0, this.seq++);
            ws.send(this.writer.finish());
        });
    }

    public async createRoom(args: {
        name?: string;
        visibility?: 'public' | 'private';
        callsign?: string;
        emblemId?: number;
    }): Promise<{ code: string; slotId: number; hostSlot: number; hostEpoch: number }> {
        const ws = await this.ensureConnected();
        this.callsign = sanitizeCallsign(args.callsign ?? 'UBot') || 'UBot';
        this.emblemId = Math.max(0, Math.min(7, Math.round(args.emblemId ?? 0)));
        const roomName = (args.name ?? 'Bot Patrol').slice(0, MAX_ROOM_NAME_LEN);
        const isPublic = (args.visibility ?? 'public') === 'public';

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pendingJoinAck = null;
                reject(new Error('create_room timeout'));
            }, 4000);
            this.pendingJoinAck = (ack) => {
                clearTimeout(timer);
                resolve({ code: this.roomCode, ...ack });
            };
            this.writer.reset(MSG_CREATE_ROOM, 0, this.seq++);
            this.writer.writeU8(isPublic ? 1 : 0);
            this.writer.writeFixedAscii(roomName, MAX_ROOM_NAME_LEN);
            this.writer.writeFixedAscii(this.callsign, MAX_CALLSIGN_LEN);
            this.writer.writeU8(this.emblemId);
            ws.send(this.writer.finish());
        });
    }

    public async joinRoom(args: {
        code: string;
        callsign?: string;
        emblemId?: number;
    }): Promise<{ result: number; slotId: number; hostSlot: number; hostEpoch: number }> {
        const ws = await this.ensureConnected();
        this.roomCode = args.code.toUpperCase().slice(0, ROOM_CODE_LEN);
        this.callsign = sanitizeCallsign(args.callsign ?? 'UBot') || 'UBot';
        this.emblemId = Math.max(0, Math.min(7, Math.round(args.emblemId ?? 0)));

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pendingJoinAck = null;
                reject(new Error('join_room timeout'));
            }, 4000);
            this.pendingJoinAck = (ack) => {
                clearTimeout(timer);
                resolve(ack);
            };
            this.writer.reset(MSG_JOIN, 0, this.seq++);
            this.writer.writeFixedAscii(this.roomCode, ROOM_CODE_LEN);
            this.writer.writeFixedAscii(this.callsign, MAX_CALLSIGN_LEN);
            this.writer.writeU8(this.emblemId);
            ws.send(this.writer.finish());
        });
    }

    public leaveRoom(): { left: boolean } {
        this.finishAutoPatrol();
        this.stopLoop();
        if (this.ws && this.ws.readyState === 1) {
            this.writer.reset(MSG_LEAVE, Math.max(0, this.slotId), this.seq++);
            this.ws.send(this.writer.finish());
            this.ws.close();
        }
        this.ws = null;
        this.connected = false;
        this.slotId = -1;
        return { left: true };
    }

    public setHelm(args: {
        throttleStage?: number;
        rudderDeg?: number;
        depthState?: number;
    }): { throttleIdx: number; rudderDeg: number; depthState: string } {
        if (typeof args.throttleStage === 'number') {
            this.throttleIdx = Math.max(0, Math.min(4, Math.round(args.throttleStage)));
        }
        if (typeof args.rudderDeg === 'number') {
            this.rudderDeg = Math.max(-35, Math.min(35, Math.round(args.rudderDeg)));
        }
        if (typeof args.depthState === 'number') {
            this.depthState = Math.max(0, Math.min(2, Math.round(args.depthState)));
        }
        return {
            throttleIdx: this.throttleIdx,
            rudderDeg: this.rudderDeg,
            depthState: DEPTH_LABEL[this.depthState] ?? 'SURFACE'
        };
    }

    public fireWeapon(args: {
        weapon: 'TORPEDO' | 'GUN88' | 'FLAK_START' | 'FLAK_STOP';
        targetKind?: 'AI_SHIP' | 'CORVETTE' | 'CATALINA' | 'SUB';
        targetIdx?: number;
        azDeg?: number;
        elevDeg?: number;
    }): { fired: boolean; claimedHit: boolean } {
        if (!this.ws || this.ws.readyState !== 1 || this.slotId < 0) {
            return { fired: false, claimedHit: false };
        }
        const weaponCode =
            args.weapon === 'TORPEDO'
                ? FIRE_WEAPON_TORPEDO
                : args.weapon === 'GUN88'
                  ? FIRE_WEAPON_GUN88
                  : args.weapon === 'FLAK_START'
                    ? FIRE_WEAPON_FLAK_START
                    : FIRE_WEAPON_FLAK_STOP;
        const azRad = (args.azDeg ?? 0) * DEG_TO_RAD;
        const elRad = (args.elevDeg ?? 0) * DEG_TO_RAD;
        const f = this.fireBuf;
        f.weapon = weaponCode;
        f.sourceIdx = 0xff;
        f.x = this.x;
        f.y = this.y;
        f.z = this.z;
        f.azRad = azRad;
        f.elOrParam = elRad;
        this.ws.send(encodeFire(this.writer, this.slotId, this.seq++, f));

        let claimedHit = false;
        if (args.targetKind !== undefined && typeof args.targetIdx === 'number') {
            const kind =
                args.targetKind === 'AI_SHIP'
                    ? 0
                    : args.targetKind === 'CORVETTE'
                      ? 1
                      : args.targetKind === 'SUB'
                        ? 2
                        : 3;
            let tx = this.x;
            let tz = this.z;
            if (kind === 0 && this.freighters[args.targetIdx]) {
                tx = this.freighters[args.targetIdx].x;
                tz = this.freighters[args.targetIdx].z;
            } else if (kind === 1 && this.corvettes[args.targetIdx]) {
                tx = this.corvettes[args.targetIdx].x;
                tz = this.corvettes[args.targetIdx].z;
            } else if (kind === 2 && this.remoteSubs[args.targetIdx]) {
                tx = this.remoteSubs[args.targetIdx].x;
                tz = this.remoteSubs[args.targetIdx].z;
            } else if (kind === 3 && this.catalinas[args.targetIdx]) {
                tx = this.catalinas[args.targetIdx].x;
                tz = this.catalinas[args.targetIdx].z;
            }
            const hitWeapon = args.weapon === 'TORPEDO' ? 0 : args.weapon === 'GUN88' ? 1 : 2;
            this.localProjSeq = ((this.localProjSeq + 1) & 0xffff) || 1;
            this.writer.reset(MSG_HIT, this.slotId, this.seq++);
            this.writer.writeU8(kind);
            this.writer.writeU8(args.targetIdx);
            this.writer.writeU8(hitWeapon);
            this.writer.writeU16(this.localProjSeq);
            this.writer.writeF32(tx);
            this.writer.writeF32(tz);
            this.writer.writeU8(hitWeapon === 0 ? 45 : hitWeapon === 1 ? 22 : 1);
            this.ws.send(this.writer.finish());
            claimedHit = true;
        }
        return { fired: true, claimedHit };
    }

    private stepAutoPatrol(dt: number): void {
        if (this.patrolGunCd > 0) this.patrolGunCd -= dt;
        if (this.patrolTorpCd > 0) this.patrolTorpCd -= dt;
        if (this.patrolFlakCd > 0) this.patrolFlakCd -= dt;

        if (this.hullPct < this.patrolMinHull) {
            this.patrolMinHull = this.hullPct;
        }
        const distFromSpawn = Math.hypot(this.x - this.patrolSpawnX, this.z - this.patrolSpawnZ);
        if (distFromSpawn > this.patrolMaxDist) {
            this.patrolMaxDist = distFromSpawn;
        }

        if (!this.connected || Date.now() >= this.patrolEndMs) {
            this.finishAutoPatrol();
            return;
        }

        // Defesa aérea automática contra Catalina
        if (this.depthState === 0) {
            let bestCatIdx = -1;
            let bestCatDist = 1450;
            for (let i = 0; i < this.catalinas.length; i++) {
                const a = this.catalinas[i];
                if (!a.active) continue;
                const d = Math.hypot(a.x - this.x, a.z - this.z);
                if (d < bestCatDist) {
                    bestCatDist = d;
                    bestCatIdx = a.idx;
                }
            }
            if (bestCatIdx >= 0 && bestCatDist <= 1400) {
                if (this.patrolFlakCd <= 0) {
                    const a = this.catalinas[bestCatIdx];
                    const azDeg = (((Math.atan2(a.x - this.x, -(a.z - this.z)) * RAD_TO_DEG) % 360) + 360) % 360;
                    const elevDeg = Math.atan2(a.y > 0 ? a.y : 34, Math.max(1, bestCatDist)) * RAD_TO_DEG;
                    const res = this.fireWeapon({
                        weapon: 'FLAK_START',
                        targetKind: 'CATALINA',
                        targetIdx: bestCatIdx,
                        azDeg,
                        elevDeg
                    });
                    if (res.fired) this.patrolShots++;
                    if (res.claimedHit) this.patrolHitsClaimed++;
                    this.patrolFlakCd = 3.0;
                    this.patrolFlakOn = true;
                }
            } else if (this.patrolFlakOn) {
                this.fireWeapon({ weapon: 'FLAK_STOP' });
                this.patrolFlakOn = false;
            }
        } else if (this.patrolFlakOn) {
            this.fireWeapon({ weapon: 'FLAK_STOP' });
            this.patrolFlakOn = false;
        }

        // Seleção de alvo de superfície (Zero-GC)
        let targetKind: 'AI_SHIP' | 'CORVETTE' | 'SUB' | null = null;
        let targetIdx = -1;
        let tx = 0;
        let tz = 0;

        if (this.patrolMode === 'friendly_fire_test') {
            if (
                this.patrolTargetIdx >= 0 &&
                this.patrolTargetIdx < this.remoteSubs.length &&
                this.patrolTargetIdx !== this.slotId &&
                this.remoteSubs[this.patrolTargetIdx].connected
            ) {
                const m = this.remoteSubs[this.patrolTargetIdx];
                targetKind = 'SUB';
                targetIdx = m.slotId;
                tx = m.x;
                tz = m.z;
            } else {
                let bestD = Infinity;
                for (let i = 0; i < this.remoteSubs.length; i++) {
                    const m = this.remoteSubs[i];
                    if (!m.connected || m.slotId === this.slotId) continue;
                    const d = Math.hypot(m.x - this.x, m.z - this.z);
                    if (d < bestD) {
                        bestD = d;
                        targetKind = 'SUB';
                        targetIdx = m.slotId;
                        tx = m.x;
                        tz = m.z;
                    }
                }
            }
        } else if (this.patrolMode === 'attack_corvette') {
            if (
                this.patrolTargetIdx >= 0 &&
                this.patrolTargetIdx < this.corvettes.length &&
                this.corvettes[this.patrolTargetIdx].active &&
                this.corvettes[this.patrolTargetIdx].hp > 0
            ) {
                const c = this.corvettes[this.patrolTargetIdx];
                targetKind = 'CORVETTE';
                targetIdx = c.idx;
                tx = c.x;
                tz = c.z;
            } else {
                let bestD = Infinity;
                for (let i = 0; i < this.corvettes.length; i++) {
                    const c = this.corvettes[i];
                    if (!c.active || c.hp <= 0) continue;
                    const d = Math.hypot(c.x - this.x, c.z - this.z);
                    if (d < bestD) {
                        bestD = d;
                        targetKind = 'CORVETTE';
                        targetIdx = c.idx;
                        tx = c.x;
                        tz = c.z;
                    }
                }
                if (targetKind === null) {
                    for (let i = 0; i < this.freighters.length; i++) {
                        const f = this.freighters[i];
                        if (!f.active || f.hp <= 0) continue;
                        const d = Math.hypot(f.x - this.x, f.z - this.z);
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
        } else if (this.patrolMode === 'patrol_lorient') {
            let bestD = 1400;
            for (let i = 0; i < this.corvettes.length; i++) {
                const c = this.corvettes[i];
                if (!c.active || c.hp <= 0) continue;
                const d = Math.hypot(c.x - this.x, c.z - this.z);
                if (d < bestD) {
                    bestD = d;
                    targetKind = 'CORVETTE';
                    targetIdx = c.idx;
                    tx = c.x;
                    tz = c.z;
                }
            }
            if (targetKind === null) {
                for (let i = 0; i < this.freighters.length; i++) {
                    const f = this.freighters[i];
                    if (!f.active || f.hp <= 0) continue;
                    const d = Math.hypot(f.x - this.x, f.z - this.z);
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
            // hunt_convoy
            if (
                this.patrolTargetIdx >= 0 &&
                this.patrolTargetIdx < this.freighters.length &&
                this.freighters[this.patrolTargetIdx].active &&
                this.freighters[this.patrolTargetIdx].hp > 0
            ) {
                const f = this.freighters[this.patrolTargetIdx];
                targetKind = 'AI_SHIP';
                targetIdx = f.idx;
                tx = f.x;
                tz = f.z;
            } else {
                let bestD = Infinity;
                for (let i = 0; i < this.freighters.length; i++) {
                    const f = this.freighters[i];
                    if (!f.active || f.hp <= 0) continue;
                    const d = Math.hypot(f.x - this.x, f.z - this.z);
                    if (d < bestD) {
                        bestD = d;
                        targetKind = 'AI_SHIP';
                        targetIdx = f.idx;
                        tx = f.x;
                        tz = f.z;
                    }
                }
                if (targetKind === null) {
                    for (let i = 0; i < this.corvettes.length; i++) {
                        const c = this.corvettes[i];
                        if (!c.active || c.hp <= 0) continue;
                        const d = Math.hypot(c.x - this.x, c.z - this.z);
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

        const dx = tx - this.x;
        const dz = tz - this.z;
        const targetDist = Math.hypot(dx, dz);

        let dirX = targetDist > 1 ? dx / targetDist : 0;
        let dirZ = targetDist > 1 ? dz / targetDist : -1;

        // Evasão de colisão contra outros submarinos na mesma cota
        for (let i = 0; i < this.remoteSubs.length; i++) {
            const m = this.remoteSubs[i];
            if (!m.connected || m.slotId === this.slotId || m.depthState !== this.depthState) continue;
            const sx = this.x - m.x;
            const sz = this.z - m.z;
            const sd = Math.hypot(sx, sz);
            if (sd > 0.1 && sd < SUB_AVOID_RADIUS_M) {
                const w = (SUB_AVOID_RADIUS_M - sd) / SUB_AVOID_RADIUS_M;
                dirX += (sx / sd) * w * 2.0;
                dirZ += (sz / sd) * w * 2.0;
            }
        }

        const desiredHeadingDeg = (((Math.atan2(dirX, -dirZ) * RAD_TO_DEG) % 360) + 360) % 360;
        const currentHeadingDeg = (((this.headingRad * RAD_TO_DEG) % 360) + 360) % 360;
        const angleDiff = ((desiredHeadingDeg - currentHeadingDeg + 540) % 360) - 180;

        this.rudderDeg = Math.max(-35, Math.min(35, Math.round(angleDiff * 1.2)));
        this.throttleIdx = targetDist > 450 ? 4 : targetDist > 220 ? 3 : 2;
        this.depthState = this.hullPct < 40 ? 1 : 0;

        if (targetKind !== null && targetIdx >= 0) {
            const azDeg = (((Math.atan2(dx, -dz) * RAD_TO_DEG) % 360) + 360) % 360;
            const targetDiff = ((azDeg - currentHeadingDeg + 540) % 360) - 180;
            if (this.depthState === 0 && targetDist <= 1150 && this.patrolGunCd <= 0) {
                const res = this.fireWeapon({
                    weapon: 'GUN88',
                    targetKind,
                    targetIdx,
                    azDeg,
                    elevDeg: 10
                });
                if (res.fired) this.patrolShots++;
                if (res.claimedHit) this.patrolHitsClaimed++;
                this.patrolGunCd = 4.0;
            }
            if (targetDist <= 1050 && Math.abs(targetDiff) < 30 && this.patrolTorpCd <= 0) {
                const res = this.fireWeapon({
                    weapon: 'TORPEDO',
                    targetKind,
                    targetIdx,
                    azDeg
                });
                if (res.fired) this.patrolShots++;
                if (res.claimedHit) this.patrolHitsClaimed++;
                this.patrolTorpCd = 8.0;
            }
        }
    }

    private finishAutoPatrol(): void {
        if (!this.patrolActive && !this.patrolResolve) return;
        this.patrolActive = false;
        if (this.patrolFlakOn && this.ws && this.ws.readyState === 1 && this.slotId >= 0) {
            this.fireWeapon({ weapon: 'FLAK_STOP' });
        }
        this.patrolFlakOn = false;
        const resolve = this.patrolResolve;
        this.patrolResolve = null;
        if (resolve) {
            resolve({
                mode: this.patrolMode,
                sec: this.patrolDurationSec,
                shots: this.patrolShots,
                hits: this.patrolHitsClaimed,
                dmgIn: this.patrolHitsReceived,
                sunk: this.patrolSunkEvents,
                minHull: Math.round(this.patrolMinHull),
                maxDist: Math.round(this.patrolMaxDist),
                self: {
                    slot: this.slotId,
                    x: Math.round(this.x),
                    z: Math.round(this.z),
                    hdg: Math.round(((this.headingRad * RAD_TO_DEG) % 360 + 360) % 360),
                    dep: DEPTH_LABEL[this.depthState] ?? 'SURFACE',
                    hull: Math.round(this.hullPct),
                    flg: this.flags
                }
            });
        }
    }

    public runAutoPatrol(args: {
        durationSec?: number;
        mode?: AutoPatrolMode;
        targetIdx?: number;
    }): Promise<Record<string, unknown>> {
        if (!this.connected || this.slotId < 0) {
            return Promise.resolve({ ok: false, err: 'not_connected' });
        }
        if (this.patrolActive) {
            this.finishAutoPatrol();
        }
        const durationSec = Math.max(15, Math.min(180, Math.round(args.durationSec ?? 60)));
        this.patrolMode = args.mode ?? 'hunt_convoy';
        this.patrolTargetIdx = typeof args.targetIdx === 'number' ? Math.round(args.targetIdx) : -1;
        this.patrolDurationSec = durationSec;
        this.patrolEndMs = Date.now() + durationSec * 1000;
        this.patrolSpawnX = this.x;
        this.patrolSpawnZ = this.z;
        this.patrolGunCd = 0;
        this.patrolTorpCd = 0;
        this.patrolFlakCd = 0;
        this.patrolFlakOn = false;
        this.patrolShots = 0;
        this.patrolHitsClaimed = 0;
        this.patrolHitsReceived = 0;
        this.patrolSunkEvents = 0;
        this.patrolMinHull = this.hullPct;
        this.patrolMaxDist = 0;
        this.patrolActive = true;
        return new Promise((resolve) => {
            this.patrolResolve = resolve;
        });
    }

    public getTacticalState(): Record<string, unknown> {
        const subs = [];
        for (let i = 0; i < this.remoteSubs.length; i++) {
            const m = this.remoteSubs[i];
            if (!m.connected || m.slotId === this.slotId) continue;
            subs.push({
                slot: m.slotId,
                cs: m.callsign,
                d: Math.round(Math.hypot(m.x - this.x, m.z - this.z)),
                brg: Math.round((((Math.atan2(m.x - this.x, -(m.z - this.z)) * RAD_TO_DEG) % 360) + 360) % 360),
                dep: DEPTH_LABEL[m.depthState] ?? 'SURFACE',
                hull: Math.round(m.hullPct),
                flg: m.flags
            });
        }
        subs.sort((a, b) => a.d - b.d);

        const frt = [];
        for (let i = 0; i < this.freighters.length; i++) {
            const f = this.freighters[i];
            if (!f.active || f.hp <= 0) continue;
            const d = Math.round(Math.hypot(f.x - this.x, f.z - this.z));
            if (d > TACTICAL_MAX_DIST_M) continue;
            frt.push({
                i: f.idx,
                x: Math.round(f.x),
                z: Math.round(f.z),
                d,
                hp: f.hp
            });
        }
        frt.sort((a, b) => a.d - b.d);
        if (frt.length > TACTICAL_MAX_ITEMS) frt.length = TACTICAL_MAX_ITEMS;

        const corv = [];
        for (let i = 0; i < this.corvettes.length; i++) {
            const c = this.corvettes[i];
            if (!c.active || c.hp <= 0) continue;
            const d = Math.round(Math.hypot(c.x - this.x, c.z - this.z));
            if (d > TACTICAL_MAX_DIST_M) continue;
            corv.push({
                i: c.idx,
                x: Math.round(c.x),
                z: Math.round(c.z),
                d,
                hp: c.hp
            });
        }
        corv.sort((a, b) => a.d - b.d);
        if (corv.length > TACTICAL_MAX_ITEMS) corv.length = TACTICAL_MAX_ITEMS;

        const cat = [];
        for (let i = 0; i < this.catalinas.length; i++) {
            const a = this.catalinas[i];
            if (!a.active) continue;
            const d = Math.round(Math.hypot(a.x - this.x, a.z - this.z));
            if (d > TACTICAL_MAX_DIST_M) continue;
            cat.push({
                i: a.idx,
                x: Math.round(a.x),
                y: Math.round(a.y),
                z: Math.round(a.z),
                d
            });
        }
        cat.sort((a, b) => a.d - b.d);
        if (cat.length > TACTICAL_MAX_ITEMS) cat.length = TACTICAL_MAX_ITEMS;

        const evCount = Math.min(this.eventCount, TACTICAL_MAX_EVENTS);
        const ev: string[] = [];
        for (let i = 0; i < evCount; i++) {
            const idx = (this.eventHead - evCount + i + MAX_EVENTS) % MAX_EVENTS;
            const e = this.events[idx];
            ev.push(`${e.type}:${e.summary}`);
        }
        const spd = Math.round((THROTTLE_SPEED_MPS[this.throttleIdx] ?? 0) * 10) / 10;
        return {
            ok: this.connected,
            self: {
                slot: this.slotId,
                x: Math.round(this.x),
                z: Math.round(this.z),
                hdg: Math.round(((this.headingRad * RAD_TO_DEG) % 360 + 360) % 360),
                spd,
                thr: this.throttleIdx,
                rud: this.rudderDeg,
                dep: DEPTH_LABEL[this.depthState] ?? 'SURFACE',
                hull: Math.round(this.hullPct),
                flg: this.flags
            },
            sunk: this.convoysSunk,
            tier: this.escalationTier,
            subs,
            frt,
            corv,
            cat,
            ev
        };
    }

    public async waitTicks(seconds: number): Promise<Record<string, unknown>> {
        const clamped = Math.max(1, Math.min(30, Number.isFinite(seconds) ? seconds : 1));
        const ms = Math.round(clamped * 1000);
        await new Promise<void>((resolve) => setTimeout(resolve, ms));
        return this.getTacticalState();
    }
}
