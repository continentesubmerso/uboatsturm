import { BotClient } from '../dist/server/server/mcp/BotClient.js';

function parseArg(name, fallback) {
    const idx = process.argv.indexOf(name);
    if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
    return fallback;
}

const relayUrl = parseArg('--relay', process.env.UBOAT_RELAY_URL || 'ws://localhost:8080/ws');
let roomCode = parseArg('--room', '');

if (!roomCode) {
    const probe = new BotClient(relayUrl);
    const rooms = await probe.listRooms();
    probe.leaveRoom();
    if (!rooms.length) {
        console.error('Nenhuma sala aberta encontrada no relay.');
        process.exit(1);
    }
    roomCode = rooms[0].code;
}

let running = true;
const bots = [];

function shutdown() {
    if (!running) return;
    running = false;
    for (const { callsign, bot } of bots) {
        bot.leaveRoom();
        console.log(`[${callsign}] desconectado`);
    }
    process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function runAggressive(bot, callsign) {
    while (running) {
        bot.setHelm({ throttleStage: 4, rudderDeg: 0, depthState: 0 });
        const res = await bot.runAutoPatrol({ durationSec: 30, mode: 'hunt_convoy' });
        if (!running) break;
        if ((res.shots ?? 0) > 0) console.log(`[${callsign}] disparou ${res.shots}x`);
        const state = bot.getTacticalState();
        if ((state.self?.hullPct ?? 100) <= 0) {
            console.log(`[${callsign}] afundado`);
        } else {
            const ships = Array.isArray(state.aiShips) ? state.aiShips : [];
            const corvettes = Array.isArray(state.corvettes) ? state.corvettes : [];
            if (ships.length > 0 && ships[0].idx !== undefined) {
                bot.fireWeapon({ weapon: 'TORPEDO', targetKind: 'AI_SHIP', targetIdx: ships[0].idx });
                console.log(`[${callsign}] disparo TORPEDO em AI_SHIP #${ships[0].idx}`);
            } else if (corvettes.length > 0 && corvettes[0].idx !== undefined) {
                bot.fireWeapon({ weapon: 'TORPEDO', targetKind: 'CORVETTE', targetIdx: corvettes[0].idx });
                console.log(`[${callsign}] disparo TORPEDO em CORVETTE #${corvettes[0].idx}`);
            }
        }
    }
}

async function runStealth(bot, callsign) {
    while (running) {
        bot.setHelm({ throttleStage: 2, rudderDeg: 0, depthState: 2 });
        const res = await bot.runAutoPatrol({ durationSec: 30, mode: 'patrol_lorient' });
        if (!running) break;
        if ((res.shots ?? 0) > 0) console.log(`[${callsign}] disparou ${res.shots}x`);
        const state = bot.getTacticalState();
        if ((state.self?.hullPct ?? 100) <= 0) console.log(`[${callsign}] afundado`);
    }
}

async function runFlanker(bot, callsign) {
    let dir = -15;
    while (running) {
        bot.setHelm({ throttleStage: 3, rudderDeg: dir, depthState: 1 });
        dir = -dir;
        const state = bot.getTacticalState();
        const ships = Array.isArray(state.aiShips) ? state.aiShips : [];
        const corvettes = Array.isArray(state.corvettes) ? state.corvettes : [];
        const closeContact = [...ships, ...corvettes].some((c) => typeof c.distM === 'number' && c.distM < 800);
        const mode = closeContact ? 'attack_corvette' : 'patrol_lorient';
        const res = await bot.runAutoPatrol({ durationSec: 30, mode });
        if (!running) break;
        if ((res.shots ?? 0) > 0) console.log(`[${callsign}] disparou ${res.shots}x (${mode})`);
        if ((bot.getTacticalState().self?.hullPct ?? 100) <= 0) console.log(`[${callsign}] afundado`);
    }
}

const configs = [
    { callsign: 'U96', emblemId: 1, runner: runAggressive },
    { callsign: 'U47', emblemId: 2, runner: runStealth },
    { callsign: 'U552', emblemId: 3, runner: runFlanker }
];

for (const cfg of configs) {
    const bot = new BotClient(relayUrl);
    await bot.joinRoom({ code: roomCode, callsign: cfg.callsign, emblemId: cfg.emblemId });
    bots.push({ callsign: cfg.callsign, bot });
    console.log(`[${cfg.callsign}] entrou na sala ${roomCode}`);
}

await Promise.all(configs.map((cfg, i) => cfg.runner(bots[i].bot, cfg.callsign)));
