/**
 * Host dedicado headless em Node.js (sem navegador, Phaser, WebGL ou áudio).
 * Conecta-se ao relay como `role = 1 (dedicated_host)` (`senderSlot = 0xFF`,
 * não ocupa nenhuma das 5 vagas de jogadores), mantém paridade de pools,
 * snapshots (5 Hz), keyframes (0,5 Hz), combate autoritativo (IA e FF),
 * `MSG_FIRE` e `MSG_STATE_EVENT` com o Player Host em um loop fixo de 30 Hz.
 *
 * Uso:
 *   node server/headlessHost.mjs --relay ws://localhost:8080/ws --room "Biscay 24h" --public
 */
import {
    MSG_JOIN_ACK,
    MSG_PLAYER_META,
    MSG_SUB_STATE,
    MSG_HIT,
    MSG_STATE_EVENT,
    EVT_PLAYER_RESPAWN,
    FF_REHABILITATED_POINTS,
    SUB_FLAG_RENEGADE,
    SUB_FLAG_HUNTED,
    MULTIPLAYER_MAX_PLAYERS
} from '../dist/server/game/net/sharedConstants.js';
import { NORTH_ATLANTIC_THEATER } from '../dist/server/game/world/NorthAtlanticTheater.js';
import {
    encodeHello,
    encodeCreateRoom,
    sendStateEvent,
    sendFire,
    encodeWorldSnapshot
} from './headlessHostCodec.mjs';
import {
    createHeadlessWorld,
    stepHeadlessWorld,
    handleHeadlessHit
} from './headlessHostSim.mjs';

const TWO_PI = Math.PI * 2;
const MAX_PLAYERS = MULTIPLAYER_MAX_PLAYERS;

function parseArg(name, fallback) {
    const idx = process.argv.indexOf(name);
    if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
    return fallback;
}

const relayUrl = parseArg('--relay', process.env.VITE_RELAY_URL ?? 'ws://localhost:8080/ws');
const roomName = parseArg('--room', 'Dedicated Atlantic');
const isPublic = !process.argv.includes('--private');
const token = parseArg('--token', process.env.RELAY_DEDICATED_TOKEN ?? '');

async function main() {
    let WebSocket;
    try {
        ({ default: WebSocket } = await import('ws'));
    } catch {
        console.error('Package "ws" not found. Install with: npm i -D ws');
        process.exit(1);
    }

    const world = createHeadlessWorld(NORTH_ATLANTIC_THEATER);
    const ws = new WebSocket(relayUrl);
    ws.binaryType = 'arraybuffer';
    let seq = 2;
    let hostEpoch = 1;
    let snapAccum = 0;
    let keyAccum = 0;
    let tickTimer = null;

    const emitFire = (weapon, sourceIdx, x, y, z, azRad, elOrParam) => {
        sendFire(ws, seq++, weapon, sourceIdx, x, y, z, azRad, elOrParam);
    };
    const emitStateEvent = (eventCode, a, b, c, x, z) => {
        sendStateEvent(ws, seq++, eventCode, a, b, c, x, z);
    };

    ws.on('open', () => {
        console.log(`[headlessHost] Connected to ${relayUrl} — registering room "${roomName}"`);
        ws.send(encodeHello(token));
        ws.send(encodeCreateRoom(isPublic, roomName));

        const dt = 1 / 30;
        tickTimer = setInterval(() => {
            stepHeadlessWorld(world, dt, emitFire, emitStateEvent);

            snapAccum += dt;
            if (snapAccum >= 0.2 && ws.readyState === 1) {
                snapAccum = 0;
                ws.send(
                    encodeWorldSnapshot(
                        seq++,
                        hostEpoch,
                        false,
                        world.simTimeSec,
                        world.freighters,
                        world.corvettes,
                        world.catalinas,
                        world.convoysSunk
                    )
                );
            }
            keyAccum += dt;
            if (keyAccum >= 2.0 && ws.readyState === 1) {
                keyAccum = 0;
                ws.send(
                    encodeWorldSnapshot(
                        seq++,
                        hostEpoch,
                        true,
                        world.simTimeSec,
                        world.freighters,
                        world.corvettes,
                        world.catalinas,
                        world.convoysSunk
                    )
                );
            }
        }, Math.round(dt * 1000));
    });

    ws.on('message', (raw) => {
        const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
        if (bytes.byteLength < 4) return;
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const type = dv.getUint8(0);
        const senderSlot = dv.getUint8(1);

        if (type === MSG_JOIN_ACK && bytes.byteLength >= 8) {
            hostEpoch = dv.getUint8(7);
            console.log(`[headlessHost] Room active (epoch=${hostEpoch}, public=${isPublic})`);
            return;
        }
        if (type === MSG_PLAYER_META && bytes.byteLength >= 24) {
            const slotId = dv.getUint8(4);
            if (slotId >= 0 && slotId < MAX_PLAYERS) {
                const p = world.players[slotId];
                p.connected = dv.getUint8(5) !== 0;
                p.flags = dv.getUint8(22);
                p.ffPoints = dv.getUint8(23);
            }
            return;
        }
        if (type === MSG_SUB_STATE && bytes.byteLength >= 30) {
            if (senderSlot >= 0 && senderSlot < MAX_PLAYERS) {
                const p = world.players[senderSlot];
                p.connected = true;
                p.x = dv.getFloat32(4, true);
                p.z = dv.getFloat32(8, true);
                p.y = dv.getInt16(12, true) * 0.01;
                p.headingRad = (dv.getUint16(14, true) / 65535) * TWO_PI;
                p.depthState = dv.getUint8(20);
                const clientFlags = dv.getUint8(21);
                const hostAuthMask = SUB_FLAG_RENEGADE | SUB_FLAG_HUNTED;
                p.flags = (clientFlags & ~hostAuthMask) | (p.flags & hostAuthMask);
            }
            return;
        }
        if (type === MSG_STATE_EVENT && bytes.byteLength >= 16) {
            const eventCode = dv.getUint8(4);
            const a = dv.getUint8(5);
            if (eventCode === EVT_PLAYER_RESPAWN && a >= 0 && a < MAX_PLAYERS) {
                const p = world.players[a];
                p.flags &= ~(SUB_FLAG_RENEGADE | SUB_FLAG_HUNTED);
                p.ffPoints = Math.min(p.ffPoints, FF_REHABILITATED_POINTS);
            }
            return;
        }
        if (type === MSG_HIT && bytes.byteLength >= 18) {
            if (senderSlot < 0 || senderSlot >= MAX_PLAYERS) return;
            const kind = dv.getUint8(4);
            const targetIdx = dv.getUint8(5);
            const weapon = dv.getUint8(6);
            const projectileId = dv.getUint16(7, true);
            const hitX = dv.getFloat32(9, true);
            const hitZ = dv.getFloat32(13, true);
            handleHeadlessHit(world, senderSlot, kind, targetIdx, weapon, projectileId, hitX, hitZ, emitStateEvent);
        }
    });

    ws.on('error', (err) => {
        if (tickTimer) clearInterval(tickTimer);
        console.error(
            `[headlessHost] Could not connect to relay at ${relayUrl} (${err.code ?? err.message}). Start relayServer.mjs first.`
        );
        process.exit(1);
    });

    ws.on('close', () => {
        if (tickTimer) clearInterval(tickTimer);
        console.log('[headlessHost] Disconnected from relay.');
        process.exit(0);
    });
}

main();
