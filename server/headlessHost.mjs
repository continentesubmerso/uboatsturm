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
const MSG_HELLO = 0x01;
const MSG_CREATE_ROOM = 0x04;
const MSG_JOIN_ACK = 0x06;
const MSG_PLAYER_META = 0x07;
const MSG_SUB_STATE = 0x10;
const MSG_WORLD_SNAPSHOT = 0x11;
const MSG_WORLD_KEYFRAME = 0x12;
const MSG_FIRE = 0x20;
const MSG_HIT = 0x21;
const MSG_STATE_EVENT = 0x22;

const HIT_KIND_FREIGHTER = 0;
const HIT_KIND_CORVETTE = 1;
const HIT_KIND_SUB = 2;
const HIT_KIND_CATALINA = 3;

const EVT_SHIP_SUNK = 1;
const EVT_CORVETTE_SUNK = 2;
const EVT_CATALINA_DOWN = 3;
const EVT_FF_WARNING = 4;
const EVT_RENEGADE_ON = 5;
const EVT_HUNT_ON = 7;
const EVT_SUB_DAMAGE = 8;

const FIRE_WEAPON_CORVETTE_SHELL = 4;
const FIRE_WEAPON_CATALINA_BOMB = 5;

const DMG_WEAPON_CORVETTE_SHELL = 3;
const DMG_WEAPON_CATALINA_BOMB = 4;

const SUB_FLAG_RENEGADE = 1 << 0;
const SUB_FLAG_HUNTED = 1 << 1;
const SUB_FLAG_SPAWN_PROTECTED = 1 << 7;

const SLOT_DEDICATED = 0xff;
const PROTO_VERSION = 1;
const TWO_PI = Math.PI * 2;
const Q16_SCALE = 65535 / TWO_PI;

const MAX_PLAYERS = 5;
const MAX_FREIGHTERS = 8;
const MAX_CORVETTES = 4;
const MAX_CATALINAS = 3;

const FREIGHTER_MAX_HP = 6;
const CORVETTE_MAX_HP = 3;
const TORPEDO_DAMAGE = 3;
const SHELL_88_DAMAGE = 1;
const CATALINA_HITS_TO_SHOOT_DOWN = 6;
const FF_RENEGADE_THRESHOLD = 6;
const FF_HUNTED_THRESHOLD = 10;
const FF_DECAY_INTERVAL_SEC = 120;

function parseArg(name, fallback) {
    const idx = process.argv.indexOf(name);
    if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
    return fallback;
}

const relayUrl = parseArg('--relay', process.env.VITE_RELAY_URL ?? 'ws://localhost:8080/ws');
const roomName = parseArg('--room', 'Dedicated Atlantic');
const isPublic = !process.argv.includes('--private');
const token = parseArg('--token', process.env.RELAY_DEDICATED_TOKEN ?? '');

function writeAscii(u8, offset, len, str) {
    for (let i = 0; i < len; i++) {
        u8[offset + i] = i < str.length ? str.charCodeAt(i) & 0x7f : 0;
    }
}

function packAngle(rad) {
    let a = rad % TWO_PI;
    if (a < 0) a += TWO_PI;
    return Math.round(a * Q16_SCALE) & 0xffff;
}

// Buffers fixos pré-alocados (Zero-GC)
const txBuf = new ArrayBuffer(512);
const txDv = new DataView(txBuf);
const txU8 = new Uint8Array(txBuf);
const recentProjIds = new Uint16Array(16);
let recentProjHead = 0;

function isDuplicateProj(id) {
    if (id === 0) return false;
    for (let i = 0; i < recentProjIds.length; i++) {
        if (recentProjIds[i] === id) return true;
    }
    recentProjIds[recentProjHead] = id;
    recentProjHead = (recentProjHead + 1) & 15;
    return false;
}

function encodeHello() {
    txDv.setUint8(0, MSG_HELLO);
    txDv.setUint8(1, SLOT_DEDICATED);
    txDv.setUint16(2, 0, true);
    txDv.setUint8(4, PROTO_VERSION);
    txDv.setUint8(5, 1); // role = dedicated_host
    writeAscii(txU8, 6, 16, token);
    return txU8.subarray(0, 22);
}

function encodeCreateRoom() {
    txDv.setUint8(0, MSG_CREATE_ROOM);
    txDv.setUint8(1, SLOT_DEDICATED);
    txDv.setUint16(2, 1, true);
    txDv.setUint8(4, isPublic ? 1 : 0);
    writeAscii(txU8, 5, 20, roomName);
    writeAscii(txU8, 25, 15, 'DEDICATED');
    txDv.setUint8(40, 0);
    return txU8.subarray(0, 41);
}

function sendStateEvent(ws, seq, eventCode, a, b, c, x, z) {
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

function sendFire(ws, seq, weapon, sourceIdx, x, y, z, azRad, elOrParam) {
    if (ws.readyState !== 1) return;
    txDv.setUint8(0, MSG_FIRE);
    txDv.setUint8(1, SLOT_DEDICATED);
    txDv.setUint16(2, seq & 0xffff, true);
    txDv.setUint8(4, weapon);
    txDv.setUint8(5, sourceIdx);
    txDv.setFloat32(6, x, true);
    txDv.setFloat32(10, y, true);
    txDv.setFloat32(14, z, true);
    txDv.setFloat32(18, azRad, true);
    txDv.setFloat32(22, elOrParam, true);
    ws.send(txU8.subarray(0, 26));
}

function encodeWorldSnapshot(seq, epoch, isKeyframe, simTimeSec, freighters, corvettes, catalinas, convoysSunk) {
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
        txDv.setUint8(pos++, Math.min(255, Math.floor(convoysSunk / 2)));
    }
    return txU8.subarray(0, pos);
}

async function main() {
    let WebSocket;
    try {
        ({ default: WebSocket } = await import('ws'));
    } catch {
        console.error('Package "ws" not found. Install with: npm i -D ws');
        process.exit(1);
    }

    // Pools fixos pré-alocados (Zero-GC)
    const players = [];
    for (let i = 0; i < MAX_PLAYERS; i++) {
        players.push({
            connected: false,
            x: 0,
            y: 0,
            z: 0,
            headingRad: 0,
            depthState: 0,
            flags: 0,
            ffPoints: 0
        });
    }

    const freighters = [];
    for (let i = 0; i < MAX_FREIGHTERS; i++) {
        freighters.push({
            stateIdx: i < 3 ? 0 : 3, // 0=sailing, 1=damaged, 2=sinking, 3=sunk
            x: -350 + i * 280,
            z: -220 - (i % 3) * 140,
            headingRad: i % 2 === 0 ? Math.PI * 0.5 : Math.PI * 1.5,
            speed: 4.32,
            hp: i < 3 ? FREIGHTER_MAX_HP : 0,
            sinkTimer: 0
        });
    }

    const corvettes = [];
    for (let i = 0; i < MAX_CORVETTES; i++) {
        corvettes.push({
            stateIdx: i === 0 ? 0 : 3,
            x: 420 + i * 240,
            z: 220 - i * 180,
            headingRad: Math.PI * 1.5,
            speed: 5.2,
            hp: i === 0 ? CORVETTE_MAX_HP : 0,
            sinkTimer: 0,
            fireCooldown: 4.5 + i * 1.5
        });
    }

    // 3 setores geográficos fixos (no máximo 1 Catalina ativa por área; 0 no início da partida)
    const CATALINA_SECTORS = [
        { minX: -1450, maxX: -756, spawnX: -1350, z: -260 }, // US_COAST
        { minX: -756, maxX: 756, spawnX: -680, z: 0 },       // MID_ATLANTIC / fronteira
        { minX: 756, maxX: 1450, spawnX: 1320, z: 220 }      // BISCAY_CHANNEL
    ];
    const catalinas = [];
    for (let i = 0; i < MAX_CATALINAS; i++) {
        const sec = CATALINA_SECTORS[i];
        catalinas.push({
            active: false,
            x: sec.spawnX,
            y: 34,
            z: sec.z,
            headingRad: Math.PI * 0.5,
            speed: 42,
            flakHits: 0,
            bombCooldown: 8.0 + i * 4.0,
            respawnTimer: 0
        });
    }

    const pendingAiImpacts = [];
    for (let i = 0; i < 16; i++) {
        pendingAiImpacts.push({ active: false, timer: 0, x: 0, z: 0, weapon: 0 });
    }

    function scheduleAiImpact(x, z, delaySec, weapon) {
        for (let i = 0; i < pendingAiImpacts.length; i++) {
            const p = pendingAiImpacts[i];
            if (!p.active) {
                p.active = true;
                p.timer = delaySec;
                p.x = x;
                p.z = z;
                p.weapon = weapon;
                return;
            }
        }
    }

    function findNearestVisiblePlayer(x, z, maxDist) {
        let best = null;
        let bestD = maxDist;
        for (let i = 0; i < MAX_PLAYERS; i++) {
            const p = players[i];
            if (!p.connected || p.depthState === 2) continue; // ignora DEEP
            const d = Math.hypot(p.x - x, p.z - z);
            if (d < bestD) {
                bestD = d;
                best = p;
            }
        }
        return best;
    }

    const ws = new WebSocket(relayUrl);
    ws.binaryType = 'arraybuffer';
    let seq = 2;
    let hostEpoch = 1;
    let simTimeSec = 0;
    let snapAccum = 0;
    let keyAccum = 0;
    let ffDecayAccum = 0;
    let convoysSunk = 0;
    let merchantsSunk = 0;
    let tickTimer = null;

    ws.on('open', () => {
        console.log(`[headlessHost] Connected to ${relayUrl} — registering room "${roomName}"`);
        ws.send(encodeHello());
        ws.send(encodeCreateRoom());

        const dt = 1 / 30;
        tickTimer = setInterval(() => {
            simTimeSec += dt;

            // Decaimento de friendly-fire a cada 120s
            ffDecayAccum += dt;
            if (ffDecayAccum >= FF_DECAY_INTERVAL_SEC) {
                ffDecayAccum = 0;
                for (let i = 0; i < MAX_PLAYERS; i++) {
                    if (players[i].ffPoints > 0) players[i].ffPoints--;
                }
            }

            // Cargueiros
            for (let i = 0; i < MAX_FREIGHTERS; i++) {
                const f = freighters[i];
                if (f.stateIdx === 2) {
                    f.sinkTimer += dt;
                    if (f.sinkTimer >= 11.5) {
                        f.stateIdx = 3;
                        f.hp = 0;
                    }
                    continue;
                }
                if (f.stateIdx === 3) continue;
                const mult = f.stateIdx === 1 ? 0.55 : 1.0;
                f.x += Math.sin(f.headingRad) * f.speed * mult * dt;
                if (f.x > 1250) f.headingRad = Math.PI * 1.5;
                if (f.x < -1250) f.headingRad = Math.PI * 0.5;
            }

            // Corvetas
            for (let i = 0; i < MAX_CORVETTES; i++) {
                const c = corvettes[i];
                if (c.stateIdx === 2) {
                    c.sinkTimer += dt;
                    if (c.sinkTimer >= 10.0) {
                        c.stateIdx = 3;
                        c.hp = 0;
                    }
                    continue;
                }
                if (c.stateIdx === 3) continue;
                const mult = c.stateIdx === 1 ? 0.65 : 1.0;
                c.x += Math.sin(c.headingRad) * c.speed * mult * dt;
                if (c.x > 1250) c.headingRad = Math.PI * 1.5;
                if (c.x < -1250) c.headingRad = Math.PI * 0.5;

                c.fireCooldown -= dt;
                if (c.fireCooldown <= 0) {
                    const target = findNearestVisiblePlayer(c.x, c.z, 750);
                    if (target) {
                        c.fireCooldown = 4.8;
                        const dx = target.x - c.x;
                        const dz = target.z - c.z;
                        const dist = Math.hypot(dx, dz);
                        const bearingRad = Math.atan2(dx, -dz);
                        sendFire(ws, seq++, FIRE_WEAPON_CORVETTE_SHELL, i, c.x, 3.2, c.z, bearingRad, dist);
                        scheduleAiImpact(target.x, target.z, Math.max(0.6, dist / 145), DMG_WEAPON_CORVETTE_SHELL);
                    } else {
                        c.fireCooldown = 1.5;
                    }
                }
            }

            // Catalinas (máx. 1 por setor geográfico; respeita unlock e escalada)
            let activeCatalinas = 0;
            for (let i = 0; i < MAX_CATALINAS; i++) {
                if (catalinas[i].active) activeCatalinas++;
            }
            let anyHunted = false;
            for (let s = 0; s < MAX_PLAYERS; s++) {
                if (players[s].connected && (players[s].flags & SUB_FLAG_HUNTED) !== 0) {
                    anyHunted = true;
                    break;
                }
            }
            const escalationTier = Math.min(3, Math.floor(convoysSunk / 2));
            const maxCatalinasForTier = escalationTier === 0 ? 1 : escalationTier < 3 ? 2 : 3;
            const catalinaUnlocked = convoysSunk >= 1 || merchantsSunk >= 3 || anyHunted;

            for (let i = 0; i < MAX_CATALINAS; i++) {
                const a = catalinas[i];
                const sec = CATALINA_SECTORS[i];
                if (!a.active) {
                    if (a.respawnTimer > 0) {
                        a.respawnTimer -= dt;
                        continue;
                    }
                    if (!catalinaUnlocked || activeCatalinas >= maxCatalinasForTier) continue;
                    let playerInSector = false;
                    for (let s = 0; s < MAX_PLAYERS; s++) {
                        const p = players[s];
                        if (!p.connected || p.depthState === 2) continue;
                        if (p.x >= sec.minX && p.x <= sec.maxX) {
                            playerInSector = true;
                            break;
                        }
                    }
                    if (playerInSector) {
                        a.active = true;
                        a.flakHits = 0;
                        a.x = sec.spawnX;
                        a.z = sec.z;
                        a.headingRad = sec.spawnX < 0 ? Math.PI * 0.5 : Math.PI * 1.5;
                        activeCatalinas++;
                    }
                    continue;
                }
                a.x += Math.sin(a.headingRad) * a.speed * dt;
                if (a.x > sec.maxX) a.headingRad = Math.PI * 1.5;
                if (a.x < sec.minX) a.headingRad = Math.PI * 0.5;

                a.bombCooldown -= dt;
                if (a.bombCooldown <= 0) {
                    const target = findNearestVisiblePlayer(a.x, a.z, 450);
                    if (target) {
                        a.bombCooldown = 9.0;
                        sendFire(ws, seq++, FIRE_WEAPON_CATALINA_BOMB, i, a.x, a.y, a.z, a.headingRad, a.speed);
                        scheduleAiImpact(target.x, target.z, 2.4, DMG_WEAPON_CATALINA_BOMB);
                    } else {
                        a.bombCooldown = 1.5;
                    }
                }
            }

            // Resolução de impactos agendados da IA contra submarinos dos clientes
            for (let i = 0; i < pendingAiImpacts.length; i++) {
                const imp = pendingAiImpacts[i];
                if (!imp.active) continue;
                imp.timer -= dt;
                if (imp.timer <= 0) {
                    imp.active = false;
                    for (let s = 0; s < MAX_PLAYERS; s++) {
                        const p = players[s];
                        if (!p.connected || p.depthState === 2) continue;
                        if (Math.hypot(p.x - imp.x, p.z - imp.z) <= 42) {
                            sendStateEvent(ws, seq++, EVT_SUB_DAMAGE, s, 0xff, imp.weapon, imp.x, imp.z);
                        }
                    }
                }
            }

            snapAccum += dt;
            if (snapAccum >= 0.2 && ws.readyState === 1) {
                snapAccum = 0;
                ws.send(encodeWorldSnapshot(seq++, hostEpoch, false, simTimeSec, freighters, corvettes, catalinas, convoysSunk));
            }
            keyAccum += dt;
            if (keyAccum >= 2.0 && ws.readyState === 1) {
                keyAccum = 0;
                ws.send(encodeWorldSnapshot(seq++, hostEpoch, true, simTimeSec, freighters, corvettes, catalinas, convoysSunk));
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
                const p = players[slotId];
                p.connected = dv.getUint8(5) !== 0;
                p.flags = dv.getUint8(22);
                p.ffPoints = dv.getUint8(23);
            }
            return;
        }
        if (type === MSG_SUB_STATE && bytes.byteLength >= 28) {
            if (senderSlot >= 0 && senderSlot < MAX_PLAYERS) {
                const p = players[senderSlot];
                p.connected = true;
                p.x = dv.getFloat32(4, true);
                p.z = dv.getFloat32(8, true);
                p.y = dv.getInt16(12, true) * 0.01;
                p.headingRad = (dv.getUint16(14, true) / 65535) * TWO_PI;
                p.depthState = dv.getUint8(19);
                p.flags = dv.getUint8(20);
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
            if (isDuplicateProj(projectileId)) return;

            if (kind === HIT_KIND_FREIGHTER) {
                const f = freighters[targetIdx];
                if (!f || f.stateIdx >= 2 || Math.hypot(f.x - hitX, f.z - hitZ) > 120) return;
                const dmg = weapon === 0 ? TORPEDO_DAMAGE : SHELL_88_DAMAGE;
                f.hp = Math.max(0, f.hp - dmg);
                if (f.hp <= 0) {
                    f.stateIdx = 2;
                    f.sinkTimer = 0;
                    merchantsSunk++;
                    convoysSunk++;
                    sendStateEvent(ws, seq++, EVT_SHIP_SUNK, senderSlot, targetIdx, weapon, hitX, hitZ);
                } else {
                    f.stateIdx = 1;
                }
            } else if (kind === HIT_KIND_CORVETTE) {
                const c = corvettes[targetIdx];
                if (!c || c.stateIdx >= 2 || Math.hypot(c.x - hitX, c.z - hitZ) > 120) return;
                const dmg = weapon === 0 ? 3 : 1;
                c.hp = Math.max(0, c.hp - dmg);
                if (c.hp <= 0) {
                    c.stateIdx = 2;
                    c.sinkTimer = 0;
                    sendStateEvent(ws, seq++, EVT_CORVETTE_SUNK, senderSlot, targetIdx, weapon, hitX, hitZ);
                } else {
                    c.stateIdx = 1;
                }
            } else if (kind === HIT_KIND_CATALINA) {
                const a = catalinas[targetIdx];
                if (!a || !a.active || Math.hypot(a.x - hitX, a.z - hitZ) > 140) return;
                a.flakHits++;
                if (a.flakHits >= CATALINA_HITS_TO_SHOOT_DOWN) {
                    a.active = false;
                    a.respawnTimer = 240;
                    sendStateEvent(ws, seq++, EVT_CATALINA_DOWN, senderSlot, targetIdx, weapon, hitX, hitZ);
                }
            } else if (kind === HIT_KIND_SUB) {
                const victim = players[targetIdx];
                const attacker = players[senderSlot];
                if (!victim || !attacker || senderSlot === targetIdx || !victim.connected) return;
                if ((victim.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0) return;
                if (Math.hypot(victim.x - hitX, victim.z - hitZ) > 45) return;
                sendStateEvent(ws, seq++, EVT_SUB_DAMAGE, targetIdx, senderSlot, weapon, hitX, hitZ);
                if ((victim.flags & SUB_FLAG_RENEGADE) !== 0) return;
                attacker.ffPoints = Math.min(255, attacker.ffPoints + 1);
                sendStateEvent(ws, seq++, EVT_FF_WARNING, senderSlot, targetIdx, attacker.ffPoints, hitX, hitZ);
                if (attacker.ffPoints >= FF_RENEGADE_THRESHOLD && (attacker.flags & SUB_FLAG_RENEGADE) === 0) {
                    attacker.flags |= SUB_FLAG_RENEGADE;
                    sendStateEvent(ws, seq++, EVT_RENEGADE_ON, senderSlot, 0, attacker.ffPoints, hitX, hitZ);
                }
                if (attacker.ffPoints >= FF_HUNTED_THRESHOLD && (attacker.flags & SUB_FLAG_HUNTED) === 0) {
                    attacker.flags |= SUB_FLAG_HUNTED;
                    sendStateEvent(ws, seq++, EVT_HUNT_ON, senderSlot, 0, attacker.ffPoints, hitX, hitZ);
                }
            }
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
