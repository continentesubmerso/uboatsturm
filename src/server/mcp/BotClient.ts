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
    MAX_CATALINAS,
    MAX_CORVETTES,
    MAX_FREIGHTERS
} from '../../game/net/sharedConstants.js';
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

import {
    computeMinHullClearance,
    decodeStateEventSummary,
    decodeSubFlags,
    decodeWorldSnapshotPacket,
    isInGhgBlindZone,
    type CatalinaEntry,
    type RemoteSubEntry,
    type ShipEntry,
    type SnapshotDecodeOut
} from './BotPacketCodec.js';
import {
    DIESEL_CAPACITY_MULT,
    EVT_CATALINA_DOWN,
    EVT_CORVETTE_SUNK,
    EVT_FF_WARNING,
    EVT_HUNT_ON,
    EVT_RENEGADE_ON,
    EVT_SHIP_SUNK,
    EVT_SUB_DAMAGE,
    FF_FLAK20_FLOOD_PCT,
    FF_GUN88_FLOOD_PCT,
    FF_PENALTY_GRT_PER_HIT,
    FF_TORPEDO_FLOOD_PCT,
    SUB_FLAG_HUNTED,
    SUB_FLAG_RENEGADE,
    SUB_FLAG_SPAWN_PROTECTED
} from '../../game/net/sharedConstants.js';
import { stepBotAutoPatrol, type AutoPatrolMode } from './BotAutoPatrol.js';
import { PROPULSION_MATRIX, THROTTLE_STAGES } from '../../game/PropulsionMatrix.js';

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
const FUEL_BURN_PCT_PER_SEC = [0.045, 0.008, 0.04, 0.09, 0.16] as const;
const GRT_MERCHANT_EST = 5500;
const GRT_CORVETTE = 925;
const GRT_CATALINA = 1500;
const MAX_EVENTS = 20;
const TACTICAL_MAX_DIST_M = 3500;
const TACTICAL_MAX_ITEMS = 4;
const TACTICAL_MAX_EVENTS = 5;
const TACTICAL_VERBOSE_EVENTS = 10;

export type { AutoPatrolMode };

const WEAPON_DAMAGE_PCT = [
    FF_TORPEDO_FLOOD_PCT,
    FF_GUN88_FLOOD_PCT,
    FF_FLAK20_FLOOD_PCT,
    30,
    60,
    0
] as const;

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
    private batteryPct = 100;
    private fuelPct = 100;
    private grtTotal = 0;
    private ammoTorp = 14;
    private ammoGun88 = 40;
    private ammoFlak = 240;
    private crewMask = 0x3f;
    private flags = 0;
    private convoysSunk = 0;
    private escalationTier = 0;

    // Estado Zero-GC da patrulha autônoma (run_auto_patrol)
    private patrolActive = false;
    public patrolMode: AutoPatrolMode = 'hunt_convoy';
    public patrolTargetIdx = -1;
    public patrolStartMs = 0;
    public patrolEndMs = 0;
    private patrolDurationSec = 60;
    public patrolSpawnX = 0;
    public patrolSpawnZ = 0;
    public patrolGunCd = 0;
    public patrolTorpCd = 0;
    public patrolFlakCd = 0;
    public patrolFlakOn = false;
    public patrolShots = 0;
    public patrolHitsClaimed = 0;
    private patrolHitsConfirmed = 0;
    private patrolHitsConfirmedIndirect = 0;
    private patrolHitsReceived = 0;
    private patrolSunkEvents = 0;
    private patrolSunkConfirmed = 0;
    public patrolFirstShotSec: number | null = null;
    private patrolFirstHitSec: number | null = null;
    public patrolEngageDistSum = 0;
    public patrolEngageDistCount = 0;
    public patrolMinHull = 100;
    public patrolMaxDist = 0;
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
    private readonly snapDecodeOut: SnapshotDecodeOut = {
        convoysSunkDelta: 0,
        convoysSunk: 0,
        escalationTier: 0,
        keyframeUpdated: false
    };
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
        for (let i = 0; i < MAX_FREIGHTERS; i++) {
            this.freighters.push({ idx: i, active: false, stateIdx: 3, x: 0, z: 0, headingRad: 0, hp: 0 });
        }
        for (let i = 0; i < MAX_CORVETTES; i++) {
            this.corvettes.push({ idx: i, active: false, stateIdx: 3, x: 0, z: 0, headingRad: 0, hp: 0 });
        }
        for (let i = 0; i < MAX_CATALINAS; i++) {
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

            // Simulação local da bateria conforme PROPULSION_MATRIX (marcada como batEstimated: true)
            const depthKey = DEPTH_LABEL[this.depthState] ?? 'SURFACE';
            const throttleKey = THROTTLE_STAGES[this.throttleIdx] ?? 'KF';
            const batRate = PROPULSION_MATRIX[depthKey][throttleKey].batteryRatePctPerSec;
            this.batteryPct = Math.max(0, Math.min(100, this.batteryPct + batRate * dt));
            if (this.batteryPct <= 0 && this.depthState > 0) {
                this.depthState = 0;
            }
            if (this.depthState === 0 && this.fuelPct > 0) {
                const baseBurn = FUEL_BURN_PCT_PER_SEC[this.throttleIdx] ?? 0.04;
                this.fuelPct = Math.max(0, this.fuelPct - (baseBurn / DIESEL_CAPACITY_MULT) * dt);
            }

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
                const cb = this.pendingRoomList;
                this.pendingRoomList = null;
                cb?.(items);
                break;
            }
            case MSG_JOIN_ACK: {
                if (r.remaining() < 8) return;
                const result = r.readU8();
                const slotId = r.readU8();
                const hostSlot = r.readU8();
                const hostEpoch = r.readU8();
                r.readU32(); // serverTimeMs
                const ackCode =
                    r.remaining() >= ROOM_CODE_LEN ? r.readFixedAscii(ROOM_CODE_LEN) : '';
                if (result === 0) {
                    this.slotId = slotId;
                    this.hostSlot = hostSlot;
                    this.hostEpoch = hostEpoch;
                    if (ackCode) this.roomCode = ackCode;
                    const spawn = computeMultiplayerSpawn(slotId, this.remoteSubs, this.spawnScratch);
                    this.x = spawn.x;
                    this.z = spawn.z;
                    this.headingRad = spawn.headingRad;
                    this.hullPct = 100;
                    this.batteryPct = 100;
                    this.fuelPct = 100;
                    this.grtTotal = 0;
                    this.ammoTorp = 14;
                    this.ammoGun88 = 40;
                    this.ammoFlak = 240;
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
                if (r.remaining() < 20) return;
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
                if (r.remaining() < 26) return;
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
                const ok = decodeWorldSnapshotPacket(
                    r,
                    isKeyframe,
                    this.hostEpoch,
                    this.convoysSunk,
                    this.freighters,
                    this.corvettes,
                    this.catalinas,
                    this.snapDecodeOut
                );
                if (!ok) return;
                if (this.snapDecodeOut.keyframeUpdated) {
                    if (this.patrolActive && this.snapDecodeOut.convoysSunkDelta > 0) {
                        this.patrolSunkEvents += this.snapDecodeOut.convoysSunkDelta;
                    }
                    this.convoysSunk = this.snapDecodeOut.convoysSunk;
                    this.escalationTier = this.snapDecodeOut.escalationTier;
                }
                break;
            }
            case MSG_HIT: {
                if (r.remaining() < 14) return;
                const kind = r.readU8();
                const targetIdx = r.readU8();
                const weapon = r.readU8();
                if (this.patrolActive && senderSlot === this.slotId) {
                    this.patrolHitsConfirmed++;
                    if (this.patrolFirstHitSec === null) {
                        this.patrolFirstHitSec = Math.round(((Date.now() - this.patrolStartMs) / 1000) * 10) / 10;
                    }
                }
                this.pushEvent('HIT', `from=${senderSlot} kind=${kind} target=${targetIdx} w=${weapon}`);
                break;
            }
            case MSG_STATE_EVENT: {
                if (r.remaining() < 12) return;
                const ev = r.readU8();
                const a = r.readU8();
                const b = r.readU8();
                const c = r.readU8();
                if (
                    this.patrolActive &&
                    (ev === EVT_SHIP_SUNK || ev === EVT_CORVETTE_SUNK || ev === EVT_CATALINA_DOWN) &&
                    a === this.slotId
                ) {
                    this.patrolSunkConfirmed++;
                    this.patrolHitsConfirmedIndirect++;
                    if (this.patrolFirstHitSec === null) {
                        this.patrolFirstHitSec = Math.round(((Date.now() - this.patrolStartMs) / 1000) * 10) / 10;
                    }
                }
                if (a === this.slotId) {
                    if (ev === EVT_SHIP_SUNK) {
                        this.grtTotal += GRT_MERCHANT_EST;
                    } else if (ev === EVT_CORVETTE_SUNK) {
                        this.grtTotal += GRT_CORVETTE;
                    } else if (ev === EVT_CATALINA_DOWN) {
                        this.grtTotal += GRT_CATALINA;
                    } else if (ev === EVT_FF_WARNING) {
                        this.grtTotal = Math.max(0, this.grtTotal - FF_PENALTY_GRT_PER_HIT);
                    }
                }
                if (this.patrolActive && ev === EVT_SUB_DAMAGE && b === this.slotId) {
                    this.patrolHitsConfirmedIndirect++;
                    if (this.patrolFirstHitSec === null) {
                        this.patrolFirstHitSec = Math.round(((Date.now() - this.patrolStartMs) / 1000) * 10) / 10;
                    }
                }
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
                        this.batteryPct = 100;
                        this.fuelPct = 100;
                        this.ammoTorp = 14;
                        this.ammoGun88 = 40;
                        this.ammoFlak = 240;
                        this.flags &= ~(SUB_FLAG_RENEGADE | SUB_FLAG_HUNTED);
                        this.spawnProtectTimer = MULTIPLAYER_SPAWN_PROTECTION_SEC;
                        this.flags |= SUB_FLAG_SPAWN_PROTECTED;
                    }
                } else if (ev === EVT_RENEGADE_ON && a === this.slotId) {
                    this.flags |= SUB_FLAG_RENEGADE;
                } else if (ev === EVT_HUNT_ON && a === this.slotId) {
                    this.flags |= SUB_FLAG_HUNTED;
                }
                this.pushEvent('STATE_EVENT', decodeStateEventSummary(ev, a, b, c));
                break;
            }
            case MSG_HOST_TRANSFER: {
                if (r.remaining() < 3) return;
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
    }): { fired: boolean; claimedHit: boolean; ammoLeft: { torp: number; gun88: number; flak: number } } {
        if (!this.ws || this.ws.readyState !== 1 || this.slotId < 0) {
            return {
                fired: false,
                claimedHit: false,
                ammoLeft: { torp: this.ammoTorp, gun88: this.ammoGun88, flak: this.ammoFlak }
            };
        }
        if (args.weapon === 'TORPEDO') {
            this.ammoTorp = Math.max(0, this.ammoTorp - 1);
        } else if (args.weapon === 'GUN88') {
            this.ammoGun88 = Math.max(0, this.ammoGun88 - 1);
        } else if (args.weapon === 'FLAK_START') {
            this.ammoFlak = Math.max(0, this.ammoFlak - 10);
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
        return {
            fired: true,
            claimedHit,
            ammoLeft: { torp: this.ammoTorp, gun88: this.ammoGun88, flak: this.ammoFlak }
        };
    }

    private stepAutoPatrol(dt: number): void {
        stepBotAutoPatrol(this as unknown as Parameters<typeof stepBotAutoPatrol>[0], dt);
    }

    public finishAutoPatrol(): void {
        if (!this.patrolActive && !this.patrolResolve) return;
        this.patrolActive = false;
        if (this.patrolFlakOn && this.ws && this.ws.readyState === 1 && this.slotId >= 0) {
            this.fireWeapon({ weapon: 'FLAK_STOP' });
        }
        this.patrolFlakOn = false;
        const resolve = this.patrolResolve;
        this.patrolResolve = null;
        if (resolve) {
            const avgEngageDistM =
                this.patrolEngageDistCount > 0
                    ? Math.round(this.patrolEngageDistSum / this.patrolEngageDistCount)
                    : null;
            const sunkTotal = Math.max(this.patrolSunkEvents, this.patrolSunkConfirmed);
            const totalConfirmedHits = this.patrolHitsConfirmed + this.patrolHitsConfirmedIndirect;
            resolve({
                mode: this.patrolMode,
                sec: this.patrolDurationSec,
                shots: this.patrolShots,
                claimedHits: this.patrolHitsClaimed,
                confirmedHitsNet: totalConfirmedHits,
                confirmedEvents: this.patrolHitsConfirmedIndirect,
                confirmedHits: totalConfirmedHits,
                hits: totalConfirmedHits,
                dmgIn: this.patrolHitsReceived,
                sunk: sunkTotal,
                confirmedSunk: this.patrolSunkConfirmed,
                firstShotSec: this.patrolFirstShotSec,
                firstHitSec: this.patrolFirstHitSec,
                avgEngageDistM,
                minHull: Math.round(this.patrolMinHull),
                maxDist: Math.round(this.patrolMaxDist),
                self: {
                    slot: this.slotId,
                    x: Math.round(this.x),
                    z: Math.round(this.z),
                    hdg: Math.round(((this.headingRad * RAD_TO_DEG) % 360 + 360) % 360),
                    dep: DEPTH_LABEL[this.depthState] ?? 'SURFACE',
                    hull: Math.round(this.hullPct),
                    bat: Math.round(this.batteryPct),
                    fuel: Math.round(this.fuelPct * 10) / 10,
                    grt: this.grtTotal,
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
        this.patrolStartMs = Date.now();
        this.patrolEndMs = this.patrolStartMs + durationSec * 1000;
        this.patrolSpawnX = this.x;
        this.patrolSpawnZ = this.z;
        this.patrolGunCd = 0;
        this.patrolTorpCd = 0;
        this.patrolFlakCd = 0;
        this.patrolFlakOn = false;
        this.patrolShots = 0;
        this.patrolHitsClaimed = 0;
        this.patrolHitsConfirmed = 0;
        this.patrolHitsConfirmedIndirect = 0;
        this.patrolHitsReceived = 0;
        this.patrolSunkEvents = 0;
        this.patrolSunkConfirmed = 0;
        this.patrolFirstShotSec = null;
        this.patrolFirstHitSec = null;
        this.patrolEngageDistSum = 0;
        this.patrolEngageDistCount = 0;
        this.patrolMinHull = this.hullPct;
        this.patrolMaxDist = 0;
        this.patrolActive = true;
        return new Promise((resolve) => {
            this.patrolResolve = resolve;
        });
    }

    public getTacticalState(verbose = false): Record<string, unknown> {
        const isDeep = this.depthState === 2;
        const subs = [];
        for (let i = 0; i < this.remoteSubs.length; i++) {
            const m = this.remoteSubs[i];
            if (!m.connected || m.slotId === this.slotId) continue;
            const entry: Record<string, unknown> = {
                slot: m.slotId,
                cs: m.callsign,
                d: Math.round(Math.hypot(m.x - this.x, m.z - this.z)),
                brg: Math.round((((Math.atan2(m.x - this.x, -(m.z - this.z)) * RAD_TO_DEG) % 360) + 360) % 360),
                dep: DEPTH_LABEL[m.depthState] ?? 'SURFACE',
                hull: Math.round(m.hullPct),
                flg: m.flags
            };
            if (isDeep) entry.ghgBlind = isInGhgBlindZone(this.headingRad, this.x, this.z, m.x, m.z);
            subs.push(entry);
        }
        subs.sort((a, b) => (a.d as number) - (b.d as number));

        const frt = [];
        for (let i = 0; i < this.freighters.length; i++) {
            const f = this.freighters[i];
            if (!f.active || f.hp <= 0) continue;
            const d = Math.round(Math.hypot(f.x - this.x, f.z - this.z));
            if (d > TACTICAL_MAX_DIST_M) continue;
            const entry: Record<string, unknown> = {
                i: f.idx,
                x: Math.round(f.x),
                z: Math.round(f.z),
                d,
                hp: f.hp
            };
            if (isDeep) entry.ghgBlind = isInGhgBlindZone(this.headingRad, this.x, this.z, f.x, f.z);
            frt.push(entry);
        }
        frt.sort((a, b) => (a.d as number) - (b.d as number));
        if (frt.length > TACTICAL_MAX_ITEMS) frt.length = TACTICAL_MAX_ITEMS;

        const corv = [];
        for (let i = 0; i < this.corvettes.length; i++) {
            const c = this.corvettes[i];
            if (!c.active || c.hp <= 0) continue;
            const d = Math.round(Math.hypot(c.x - this.x, c.z - this.z));
            if (d > TACTICAL_MAX_DIST_M) continue;
            const entry: Record<string, unknown> = {
                i: c.idx,
                x: Math.round(c.x),
                z: Math.round(c.z),
                d,
                hp: c.hp
            };
            if (isDeep) entry.ghgBlind = isInGhgBlindZone(this.headingRad, this.x, this.z, c.x, c.z);
            corv.push(entry);
        }
        corv.sort((a, b) => (a.d as number) - (b.d as number));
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

        const maxEv = verbose ? TACTICAL_VERBOSE_EVENTS : TACTICAL_MAX_EVENTS;
        const evCount = Math.min(this.eventCount, maxEv);
        const ev: string[] = [];
        for (let i = 0; i < evCount; i++) {
            const idx = (this.eventHead - evCount + i + MAX_EVENTS) % MAX_EVENTS;
            const e = this.events[idx];
            ev.push(`${e.type}:${e.summary}`);
        }
        const spd = Math.round((THROTTLE_SPEED_MPS[this.throttleIdx] ?? 0) * 10) / 10;
        const depthKey = DEPTH_LABEL[this.depthState] ?? 'SURFACE';
        const throttleKey = THROTTLE_STAGES[this.throttleIdx] ?? 'KF';
        const batRate = Math.round(PROPULSION_MATRIX[depthKey][throttleKey].batteryRatePctPerSec * 100) / 100;
        const batDir = batRate > 0 ? 'charging' : batRate < 0 ? 'draining' : 'idle';
        const decodedFlags = decodeSubFlags(this.flags, this.depthState, this.hullPct);
        const prox = computeMinHullClearance(
            this.x,
            this.z,
            this.headingRad,
            this.depthState,
            this.slotId,
            this.remoteSubs,
            this.freighters,
            this.corvettes
        );

        const selfObj: Record<string, unknown> = {
            slot: this.slotId,
            x: Math.round(this.x),
            z: Math.round(this.z),
            hdg: Math.round(((this.headingRad * RAD_TO_DEG) % 360 + 360) % 360),
            spd,
            thr: this.throttleIdx,
            rud: this.rudderDeg,
            dep: DEPTH_LABEL[this.depthState] ?? 'SURFACE',
            hull: Math.round(this.hullPct),
            flood: Math.max(0, Math.round(100 - this.hullPct)),
            bat: Math.round(this.batteryPct),
            batRate,
            batDir,
            batEstimated: true,
            fuel: Math.round(this.fuelPct * 10) / 10,
            fuelEstimated: true,
            grt: this.grtTotal,
            ammo: { torp: this.ammoTorp, gun88: this.ammoGun88, flak: this.ammoFlak },
            flg: this.flags
        };
        if (verbose) {
            selfObj.flags = decodedFlags;
        } else {
            const activeFlags: string[] = [];
            if (decodedFlags.spawnProtection) activeFlags.push('spawnProtection');
            if (decodedFlags.periscope) activeFlags.push('periscope');
            if (decodedFlags.renegade) activeFlags.push('renegade');
            if (decodedFlags.hunted) activeFlags.push('hunted');
            if (decodedFlags.sinking) activeFlags.push('sinking');
            if (activeFlags.length > 0) selfObj.flags = activeFlags;
        }

        return {
            ok: this.connected,
            self: selfObj,
            prox: {
                d: prox.minHullDistM,
                kind: prox.nearestKind,
                idx: prox.nearestIdx,
                spawnWarn: prox.belowSpawnClearance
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
