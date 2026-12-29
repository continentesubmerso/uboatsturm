#!/usr/bin/env node
/**
 * Harness de Smoke Tests (Fase 4: F4-01 a F4-04).
 * Sobe relay local + headlessHost + BotClient/WS e valida:
 *   - Cenário A (F4-02): paridade de host (dedicado vs player host), HOST_TRANSFER (<= 6s) e limites do relay
 *   - Cenário B (F4-03): colisão de casco 3x3 e geografia/Lorient vs fixture
 *   - Cenário C (F4-04): friendly fire (EVT_SUB_DAMAGE, EVT_FF_WARNING, EVT_RENEGADE_ON=6, EVT_HUNT_ON=10)
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const port = Number(process.env.SMOKE_PORT ?? '18080');
const relayUrl = `ws://127.0.0.1:${port}/ws`;
const roomsHttpUrl = `http://127.0.0.1:${port}/rooms`;

const { BotClient } = await import(path.join(rootDir, 'dist/server/server/mcp/BotClient.js'));
const { resolveSubHullSeparation } = await import(path.join(rootDir, 'dist/server/game/net/MultiplayerRules.js'));
const { NORTH_ATLANTIC_THEATER } = await import(path.join(rootDir, 'dist/server/game/world/NorthAtlanticTheater.js'));
const { ATLANTIC_GEO, getAtlanticZoneAt, isInsideLorientSafeZone, isInsideLorientDock } = await import(
    path.join(rootDir, 'dist/server/game/entities/AtlanticGeography.js')
);
const {
    MSG_HELLO,
    MSG_CREATE_ROOM,
    MSG_JOIN,
    MSG_JOIN_ACK,
    MSG_SUB_STATE,
    MSG_HIT,
    MSG_STATE_EVENT,
    MSG_HOST_TRANSFER,
    HIT_KIND_SUB,
    EVT_FF_WARNING,
    EVT_RENEGADE_ON,
    EVT_HUNT_ON,
    EVT_SUB_DAMAGE,
    PROTO_VERSION,
    MAX_FREIGHTERS,
    MAX_CORVETTES,
    MAX_CATALINAS,
    MAX_FRAME_BYTES,
    FF_RENEGADE_THRESHOLD,
    FF_HUNTED_THRESHOLD
} = await import(path.join(rootDir, 'dist/server/game/net/sharedConstants.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function writeAscii(u8, offset, len, str) {
    for (let i = 0; i < len; i++) {
        u8[offset + i] = i < str.length ? str.charCodeAt(i) & 0x7f : 0;
    }
}

async function waitForRelay(timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const res = await fetch(roomsHttpUrl);
            if (res.ok) return;
        } catch {
            // retry
        }
        await sleep(100);
    }
    throw new Error(`Relay did not become ready on ${roomsHttpUrl} within ${timeoutMs}ms`);
}

function connectRawWs() {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(relayUrl);
        ws.binaryType = 'arraybuffer';
        const timer = setTimeout(() => reject(new Error('Raw WS connect timeout')), 5000);
        ws.on('open', () => {
            clearTimeout(timer);
            resolve(ws);
        });
        ws.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });
}

function sendHello(ws, seq = 1) {
    const buf = new ArrayBuffer(22);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    dv.setUint8(0, MSG_HELLO);
    dv.setUint8(1, 0);
    dv.setUint16(2, seq, true);
    dv.setUint8(4, PROTO_VERSION);
    dv.setUint8(5, 0); // role = player
    ws.send(u8);
}

function sendCreateRoom(ws, name, seq = 2) {
    const buf = new ArrayBuffer(41);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    dv.setUint8(0, MSG_CREATE_ROOM);
    dv.setUint8(1, 0);
    dv.setUint16(2, seq, true);
    dv.setUint8(4, 1); // public
    writeAscii(u8, 5, 20, name);
    writeAscii(u8, 25, 15, 'RawHost');
    dv.setUint8(40, 0);
    ws.send(u8);
}

function sendJoinRoom(ws, code, callsign, seq = 2) {
    const buf = new ArrayBuffer(26);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    dv.setUint8(0, MSG_JOIN);
    dv.setUint8(1, 0);
    dv.setUint16(2, seq, true);
    writeAscii(u8, 4, 6, code);
    writeAscii(u8, 10, 15, callsign);
    dv.setUint8(25, 0);
    ws.send(u8);
}

function sendSubState(ws, slot, seq, x, z, flags = 0) {
    const buf = new ArrayBuffer(30);
    const dv = new DataView(buf);
    dv.setUint8(0, MSG_SUB_STATE);
    dv.setUint8(1, slot);
    dv.setUint16(2, seq & 0xffff, true);
    dv.setFloat32(4, x, true);
    dv.setFloat32(8, z, true);
    dv.setInt16(12, 0, true);
    dv.setUint16(14, 0, true);
    dv.setInt16(16, 0, true);
    dv.setInt8(18, 0);
    dv.setUint8(19, 2);
    dv.setUint8(20, 0);
    dv.setUint8(21, flags);
    dv.setUint8(22, 100);
    dv.setUint8(23, 0x3f);
    dv.setUint16(24, 0, true);
    dv.setInt8(26, 0);
    dv.setUint16(27, 0, true);
    dv.setUint8(29, 0);
    ws.send(new Uint8Array(buf));
}

function sendHitSub(ws, senderSlot, seq, targetSlot, projId, x, z) {
    const buf = new ArrayBuffer(18);
    const dv = new DataView(buf);
    dv.setUint8(0, MSG_HIT);
    dv.setUint8(1, senderSlot);
    dv.setUint16(2, seq & 0xffff, true);
    dv.setUint8(4, HIT_KIND_SUB);
    dv.setUint8(5, targetSlot);
    dv.setUint8(6, 0); // torpedo
    dv.setUint16(7, projId, true);
    dv.setFloat32(9, x, true);
    dv.setFloat32(13, z, true);
    dv.setUint8(17, 0);
    ws.send(new Uint8Array(buf));
}

async function runScenarioA(dedicatedCode) {
    // A1: Host dedicado + 2 bots
    const botA = new BotClient(relayUrl);
    const botB = new BotClient(relayUrl);
    try {
        const joinA = await botA.joinRoom({ code: dedicatedCode, callsign: 'SmokeA', emblemId: 0 });
        const joinB = await botB.joinRoom({ code: dedicatedCode, callsign: 'SmokeB', emblemId: 1 });
        assert.equal(joinA.result, 0, 'Bot A deve entrar na sala dedicada');
        assert.equal(joinB.result, 0, 'Bot B deve entrar na sala dedicada');

        await sleep(1200);
        const stA = botA.getTacticalState();
        const stB = botB.getTacticalState();
        assert.equal(stA.ok, true);
        assert.equal(stB.ok, true);
        assert.ok(Array.isArray(stA.frt) && stA.frt.length >= 1 && stA.frt.length <= MAX_FREIGHTERS, 'Pool freighters');
        assert.ok(Array.isArray(stA.corv) && stA.corv.length <= MAX_CORVETTES, 'Pool corvettes');
        assert.ok(Array.isArray(stA.cat) && stA.cat.length <= MAX_CATALINAS, 'Pool catalinas');
        assert.ok(Array.isArray(stA.subs) && stA.subs.length >= 1, 'Bot A vê Bot B');
        assert.equal(stA.corv.length, 0, 'Abertura didática sem corvetas antes da fase FIRST_CORVETTE');
        for (const f of stA.frt) {
            const dFromPlayer = Math.hypot(f.x - stA.self.x, f.z - stA.self.z);
            assert.ok(dFromPlayer > 1300, `Comboio inicial deve nascer > 1300m (atual=${Math.round(dFromPlayer)}m)`);
        }
        await sleep(1000);
        const stA2 = botA.getTacticalState();
        const f0 = stA.frt[0];
        const f1 = stA2.frt.find((e) => e.i === f0.i);
        assert.ok(f1 && f1.x > f0.x, `Comboio inicial deve navegar Oeste -> Leste (x0=${f0.x}, x1=${f1?.x})`);

        const fireRes = botA.fireWeapon({ weapon: 'GUN88', targetKind: 'AI_SHIP', targetIdx: 0, azDeg: 90, elevDeg: 10 });
        assert.equal(fireRes.fired, true, 'fireWeapon deve enviar MSG_FIRE');
    } finally {
        try {
            botA.leaveRoom();
        } catch {
            // noop
        }
        try {
            botB.leaveRoom();
        } catch {
            // noop
        }
    }

    // A2: Player Host + HOST_TRANSFER (5s sem SUB_STATE -> transfer <= 6.5s)
    const wsHost = await connectRawWs();
    const wsClient = await connectRawWs();
    try {
        sendHello(wsHost, 1);
        sendHello(wsClient, 1);

        let roomCode = '';
        let clientSlot = -1;
        let transferEvent = null;

        const hostAckP = new Promise((resolve) => {
            wsHost.on('message', (raw) => {
                const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
                if (u8.byteLength >= 18 && u8[0] === MSG_JOIN_ACK && u8[4] === 0) {
                    roomCode = String.fromCharCode(...u8.subarray(12, 18)).replace(/\0/g, '');
                    resolve();
                }
            });
        });

        sendCreateRoom(wsHost, 'TransferTest', 2);
        await hostAckP;
        if (roomCode.length !== 6) {
            const res = await fetch(roomsHttpUrl);
            const data = await res.json();
            const rooms = Array.isArray(data) ? data : data.rooms ?? [];
            const found = rooms.find((r) => r.name === 'TransferTest');
            if (found) roomCode = found.code;
        }
        assert.equal(roomCode.length, 6, 'Código da sala deve ter 6 chars');

        const clientAckP = new Promise((resolve) => {
            wsClient.on('message', (raw) => {
                const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
                if (u8.byteLength >= 8 && u8[0] === MSG_JOIN_ACK && u8[4] === 0) {
                    clientSlot = u8[5];
                    resolve();
                }
                if (u8.byteLength >= 7 && u8[0] === MSG_STATE_EVENT && false) {
                    // noop
                }
                if (u8.byteLength >= 7 && u8[0] === MSG_HOST_TRANSFER) {
                    transferEvent = { newHost: u8[4], epoch: u8[5], reason: u8[6] };
                }
            });
        });

        sendJoinRoom(wsClient, roomCode, 'Client2', 2);
        await clientAckP;
        assert.ok(clientSlot >= 0, 'Client2 recebeu slot');

        // Client2 envia SUB_STATE periodicamente enquanto Host fica silencioso (> 5s)
        const t0 = Date.now();
        let seq = 3;
        while (!transferEvent && Date.now() - t0 < 6800) {
            sendSubState(wsClient, clientSlot, seq++, 100, 100, 0);
            await sleep(400);
        }
        assert.ok(transferEvent, 'HOST_TRANSFER deve ocorrer após 5s de inatividade do host');
        assert.equal(transferEvent.reason, 1, 'HOST_TRANSFER reason deve ser 1 (stale host)');
        assert.equal(transferEvent.newHost, clientSlot, 'Novo host deve ser Client2');
    } finally {
        wsHost.close();
        wsClient.close();
    }

    // A3: Limite de frame do relay (> MAX_FRAME_BYTES -> close 1009)
    const wsBig = await connectRawWs();
    try {
        sendHello(wsBig, 1);
        const closeCode = await new Promise((resolve) => {
            wsBig.on('close', (code) => resolve(code));
            wsBig.send(new Uint8Array(MAX_FRAME_BYTES + 64));
        });
        assert.equal(closeCode, 1009, 'Relay deve fechar com 1009 para frame > MAX_FRAME_BYTES');
    } finally {
        wsBig.close();
    }
}

async function runScenarioB() {
    // B1: Colisão de casco 3x3
    const out = { dx: 0, dz: 0, collided: false };
    resolveSubHullSeparation(100, 100, 0, 101, 100, 0, out);
    assert.equal(out.collided, true, 'Submarinos sobrepostos devem colidir');
    assert.ok(Math.abs(out.dx) > 0 || Math.abs(out.dz) > 0, 'Separação deve ser não-nula');

    // B2: Geografia e Lorient contra fixture
    const fixturePath = path.join(rootDir, 'tests/fixtures/north-atlantic-map.json');
    assert.ok(fs.existsSync(fixturePath), 'Fixture north-atlantic-map.json deve existir');
    assert.ok(NORTH_ATLANTIC_THEATER.coast.length > 0, 'Theater deve ter polígonos de costa');
    assert.equal(getAtlanticZoneAt(ATLANTIC_GEO.LORIENT_DOCK_X, ATLANTIC_GEO.LORIENT_DOCK_Z).id, 'LORIENT_HARBOR', 'Lorient zone');
    assert.equal(isInsideLorientSafeZone(ATLANTIC_GEO.LORIENT_DOCK_X, ATLANTIC_GEO.LORIENT_DOCK_Z), true, 'Dentro da zona segura de Lorient');
    assert.equal(isInsideLorientDock(ATLANTIC_GEO.LORIENT_DOCK_X, ATLANTIC_GEO.LORIENT_DOCK_Z), true, 'Dentro da doca de Lorient');
    assert.equal(getAtlanticZoneAt(-3000, 0).id, 'US_COAST', 'US Coast zone');
    assert.equal(getAtlanticZoneAt(0, 0).id, 'MID_ATLANTIC', 'Mid-Atlantic zone');
    assert.equal(getAtlanticZoneAt(3000, 0).id, 'BISCAY_CHANNEL', 'Biscay/Channel zone');
}

async function runScenarioC(dedicatedCode) {
    const wsA = await connectRawWs();
    const wsB = await connectRawWs();
    try {
        sendHello(wsA, 1);
        sendHello(wsB, 1);

        let slotA = -1;
        let slotB = -1;
        const events = [];

        const ackA = new Promise((resolve, reject) => {
            wsA.on('message', (raw) => {
                const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
                if (u8.byteLength >= 5 && u8[0] === MSG_JOIN_ACK) {
                    if (u8[4] === 0 && u8.byteLength >= 8) {
                        slotA = u8[5];
                        resolve();
                    } else {
                        reject(new Error(`JOIN_ACK A falhou com result=${u8[4]}`));
                    }
                }
                if (u8.byteLength >= 8 && u8[0] === MSG_STATE_EVENT) {
                    events.push({ code: u8[4], a: u8[5], b: u8[6], c: u8[7] });
                }
            });
        });
        const ackB = new Promise((resolve, reject) => {
            wsB.on('message', (raw) => {
                const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
                if (u8.byteLength >= 5 && u8[0] === MSG_JOIN_ACK) {
                    if (u8[4] === 0 && u8.byteLength >= 8) {
                        slotB = u8[5];
                        resolve();
                    } else {
                        reject(new Error(`JOIN_ACK B falhou com result=${u8[4]}`));
                    }
                }
            });
        });

        await sleep(50);
        sendJoinRoom(wsA, dedicatedCode, 'FFAttacker', 2);
        sendJoinRoom(wsB, dedicatedCode, 'FFVictim', 2);
        await Promise.race([
            Promise.all([ackA, ackB]),
            sleep(5000).then(() => {
                throw new Error(`Timeout aguardando JOIN_ACK em C (slotA=${slotA}, slotB=${slotB})`);
            })
        ]);
        assert.ok(slotA >= 0 && slotB >= 0 && slotA !== slotB, 'Slots distintos para FF');

        // Atualiza posição dos dois sem spawn protection (flags = 0)
        sendSubState(wsA, slotA, 3, 200, 200, 0);
        sendSubState(wsB, slotB, 3, 210, 200, 0);
        await sleep(150);

        // 10 acertos de FF
        for (let i = 1; i <= FF_HUNTED_THRESHOLD; i++) {
            sendHitSub(wsA, slotA, 10 + i, slotB, 100 + i, 210, 200);
            await sleep(40);
        }
        await sleep(300);

        const ffWarnings = events.filter((e) => e.code === EVT_FF_WARNING && e.a === slotA);
        const renegadeOn = events.filter((e) => e.code === EVT_RENEGADE_ON && e.a === slotA);
        const huntOn = events.filter((e) => e.code === EVT_HUNT_ON && e.a === slotA);
        const subDmg = events.filter((e) => e.code === EVT_SUB_DAMAGE && e.a === slotB);

        assert.equal(ffWarnings.length, FF_HUNTED_THRESHOLD, '10 EVT_FF_WARNING emitidos');
        assert.equal(renegadeOn.length, 1, 'EVT_RENEGADE_ON emitido exatamente uma vez');
        assert.equal(renegadeOn[0].c, FF_RENEGADE_THRESHOLD, 'RENEGADE no 6º acerto');
        assert.equal(huntOn.length, 1, 'EVT_HUNT_ON emitido exatamente uma vez');
        assert.equal(huntOn[0].c, FF_HUNTED_THRESHOLD, 'HUNTED no 10º acerto');
        assert.equal(subDmg.length, FF_HUNTED_THRESHOLD, '10 EVT_SUB_DAMAGE emitidos na vítima');
    } finally {
        wsA.close();
        wsB.close();
    }
}

async function main() {
    const globalTimer = setTimeout(() => {
        console.error('[FAIL] Smoke test global timeout (60s)');
        process.exit(1);
    }, 60000);

    const relayProc = spawn(process.execPath, [path.join(rootDir, 'server/relayServer.mjs')], {
        env: { ...process.env, PORT: String(port) },
        stdio: 'ignore'
    });

    async function spawnDedicated(roomName) {
        const proc = spawn(
            process.execPath,
            [path.join(rootDir, 'server/headlessHost.mjs'), '--relay', relayUrl, '--room', roomName],
            { stdio: 'ignore' }
        );
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
            const res = await fetch(roomsHttpUrl);
            const data = await res.json();
            const rooms = Array.isArray(data) ? data : data.rooms ?? [];
            const found = rooms.find((r) => r.name === roomName);
            if (found) return { proc, code: found.code };
            await sleep(100);
        }
        proc.kill('SIGTERM');
        throw new Error(`Sala dedicada "${roomName}" não apareceu em /rooms`);
    }

    let failures = 0;

    try {
        await waitForRelay();

        const dedA = await spawnDedicated('Smoke Dedicated A');
        try {
            await runScenarioA(dedA.code);
            console.log('[PASS] Cenário A (Paridade Host / HOST_TRANSFER / Relay)');
        } catch (err) {
            failures++;
            console.error(`[FAIL] Cenário A (Paridade Host / HOST_TRANSFER / Relay): ${err instanceof Error ? err.stack : String(err)}`);
        } finally {
            dedA.proc.kill('SIGTERM');
        }

        try {
            await runScenarioB();
            console.log('[PASS] Cenário B (Colisão 3x3 / Geografia Lorient)');
        } catch (err) {
            failures++;
            console.error(`[FAIL] Cenário B (Colisão 3x3 / Geografia Lorient): ${err instanceof Error ? err.stack : String(err)}`);
        }

        const dedC = await spawnDedicated('Smoke Dedicated C');
        try {
            await runScenarioC(dedC.code);
            console.log('[PASS] Cenário C (Friendly Fire 6/10)');
        } catch (err) {
            failures++;
            console.error(`[FAIL] Cenário C (Friendly Fire 6/10): ${err instanceof Error ? err.stack : String(err)}`);
        } finally {
            dedC.proc.kill('SIGTERM');
        }
    } finally {
        clearTimeout(globalTimer);
        relayProc.kill('SIGTERM');
    }

    process.exit(failures > 0 ? 1 : 0);
}

main();
