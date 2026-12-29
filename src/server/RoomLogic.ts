import {
    HostType,
    isValidCallsign,
    JoinResult,
    MAX_OPEN_ROOMS,
    ROOM_CODE_LEN,
    RoomListItem,
    RoomStatus,
    sanitizeRoomName
} from '../game/net/protocol';

import { CODE_ALPHABET, MULTIPLAYER_MAX_PLAYERS } from '../game/net/sharedConstants';

export interface RoomMember {
    slotId: number;
    callsign: string;
    emblemId: number;
    flags: number;
    ffPoints: number;
    connected: boolean;
}

export interface RoomState {
    code: string;
    name: string;
    isPublic: boolean;
    hostSlot: number;
    hostType: HostType;
    hostEpoch: number;
    status: RoomStatus;
    members: Array<RoomMember | null>;
}

export const MAX_ROOM_PLAYERS = MULTIPLAYER_MAX_PLAYERS;

export function generateRoomCode(existing: Set<string>): string {
    for (let attempt = 0; attempt < 32; attempt++) {
        let code = '';
        for (let i = 0; i < ROOM_CODE_LEN; i++) {
            code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
        }
        if (!existing.has(code)) return code;
    }
    return 'UB0001';
}

/**
 * Lógica pura de gerenciamento de salas (sem dependências de Node ou Phaser).
 * Compartilhável entre `server/relayServer.mjs` e o futuro `RoomDO`/`LobbyDO` do Cloudflare.
 */
export class RelayHub {
    public readonly rooms = new Map<string, RoomState>();

    public createRoom(
        name: string,
        isPublic: boolean,
        callsign: string,
        emblemId: number
    ): { result: JoinResult; room?: RoomState; slotId?: number } {
        if (!isValidCallsign(callsign)) {
            return { result: JoinResult.BAD_CALLSIGN };
        }
        const existingCodes = new Set(this.rooms.keys());
        const code = generateRoomCode(existingCodes);
        const cleanName = sanitizeRoomName(name) || `${callsign} Room`;
        const member: RoomMember = {
            slotId: 0,
            callsign,
            emblemId: emblemId & 0xff,
            flags: 0,
            ffPoints: 0,
            connected: true
        };
        const room: RoomState = {
            code,
            name: cleanName,
            isPublic,
            hostSlot: 0,
            hostType: HostType.PLAYER,
            hostEpoch: 1,
            status: RoomStatus.OPEN,
            members: [member, null, null, null, null]
        };
        this.rooms.set(code, room);
        return { result: JoinResult.OK, room, slotId: 0 };
    }

    public joinRoom(
        code: string,
        callsign: string,
        emblemId: number
    ): { result: JoinResult; room?: RoomState; slotId?: number } {
        if (!isValidCallsign(callsign)) {
            return { result: JoinResult.BAD_CALLSIGN };
        }
        const room = this.rooms.get(code.toUpperCase());
        if (!room) {
            return { result: JoinResult.NOT_FOUND };
        }
        const lower = callsign.toLowerCase();
        let freeSlot = -1;
        for (let i = 0; i < MAX_ROOM_PLAYERS; i++) {
            const m = room.members[i];
            if (m && m.connected) {
                if (m.callsign.toLowerCase() === lower) {
                    return { result: JoinResult.CALLSIGN_TAKEN };
                }
            } else if (freeSlot === -1) {
                freeSlot = i;
            }
        }
        if (freeSlot === -1) {
            return { result: JoinResult.FULL };
        }
        room.members[freeSlot] = {
            slotId: freeSlot,
            callsign,
            emblemId: emblemId & 0xff,
            flags: 0,
            ffPoints: 0,
            connected: true
        };
        this.refreshRoomStatus(room);
        return { result: JoinResult.OK, room, slotId: freeSlot };
    }

    public leaveRoom(
        code: string,
        slotId: number
    ): { roomDeleted: boolean; newHostSlot: number; newEpoch: number; room?: RoomState } {
        const room = this.rooms.get(code);
        if (!room) return { roomDeleted: true, newHostSlot: -1, newEpoch: 0 };

        if (slotId >= 0 && slotId < MAX_ROOM_PLAYERS) {
            room.members[slotId] = null;
        }
        let aliveCount = 0;
        let nextHost = -1;
        for (let i = 0; i < MAX_ROOM_PLAYERS; i++) {
            const m = room.members[i];
            if (m && m.connected) {
                aliveCount++;
                if (nextHost === -1) nextHost = i;
            }
        }
        if (aliveCount === 0) {
            this.rooms.delete(code);
            return { roomDeleted: true, newHostSlot: -1, newEpoch: room.hostEpoch };
        }

        let newHostSlot = room.hostSlot;
        if (slotId === room.hostSlot && nextHost !== -1) {
            room.hostSlot = nextHost;
            room.hostEpoch = (room.hostEpoch + 1) & 0xff;
            newHostSlot = nextHost;
        }
        this.refreshRoomStatus(room);
        return {
            roomDeleted: false,
            newHostSlot,
            newEpoch: room.hostEpoch,
            room
        };
    }

    public getOpenRooms(): RoomListItem[] {
        const out: RoomListItem[] = [];
        for (const room of this.rooms.values()) {
            if (!room.isPublic) continue;
            let count = 0;
            for (let i = 0; i < MAX_ROOM_PLAYERS; i++) {
                if (room.members[i]?.connected) count++;
            }
            out.push({
                code: room.code,
                name: room.name,
                players: count,
                maxPlayers: MAX_ROOM_PLAYERS,
                hostType: room.hostType,
                status: room.status
            });
            if (out.length >= MAX_OPEN_ROOMS) break;
        }
        return out;
    }

    private refreshRoomStatus(room: RoomState): void {
        let count = 0;
        for (let i = 0; i < MAX_ROOM_PLAYERS; i++) {
            if (room.members[i]?.connected) count++;
        }
        room.status = count >= MAX_ROOM_PLAYERS ? RoomStatus.FULL : RoomStatus.OPEN;
    }
}
