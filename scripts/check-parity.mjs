#!/usr/bin/env node
/**
 * Verificação de paridade entre cliente (TS compilado), relays (Node + Worker) e host dedicado.
 * Executar após `npm run build:server`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const distConstantsPath = path.join(rootDir, 'dist/server/game/net/sharedConstants.js');
const workerConstantsPath = path.join(rootDir, 'server/cloudflare/sharedConstants.mjs');
const distGeoPath = path.join(rootDir, 'dist/server/game/entities/AtlanticGeography.js');

if (!fs.existsSync(distConstantsPath) || !fs.existsSync(workerConstantsPath) || !fs.existsSync(distGeoPath)) {
    console.error('[FAIL] Artefatos de servidor ausentes. Rode `npm run build:server` primeiro.');
    process.exit(1);
}

const distConstants = await import(distConstantsPath);
const workerConstants = await import(workerConstantsPath);
const distGeo = await import(distGeoPath);

let failures = 0;

function fail(msg) {
    console.error(`[FAIL] ${msg}`);
    failures++;
}

function ok(msg) {
    console.log(`[OK]   ${msg}`);
}

// 1. Comparar sharedConstants.js (dist) vs server/cloudflare/sharedConstants.mjs (Worker)
const distKeys = Object.keys(distConstants)
    .filter((k) => k !== 'default' && k !== 'module.exports' && k !== '__esModule')
    .sort();
const workerKeys = Object.keys(workerConstants)
    .filter((k) => k !== 'default' && k !== 'module.exports' && k !== '__esModule')
    .sort();
if (JSON.stringify(distKeys) !== JSON.stringify(workerKeys)) {
    fail(`Chaves divergentes entre dist sharedConstants.js e server/cloudflare/sharedConstants.mjs`);
} else {
    let allMatch = true;
    for (const k of distKeys) {
        const a = distConstants[k];
        const b = workerConstants[k];
        const same =
            a instanceof RegExp && b instanceof RegExp
                ? a.source === b.source && a.flags === b.flags
                : Array.isArray(a) && Array.isArray(b)
                  ? JSON.stringify(a) === JSON.stringify(b)
                  : typeof a === 'function' && typeof b === 'function'
                    ? a.length === b.length
                    : a === b;
        if (!same) {
            fail(`Valor divergente em ${k}: dist=${String(a)} vs worker=${String(b)}`);
            allMatch = false;
        }
    }
    if (allMatch) ok(`sharedConstants (${distKeys.length} exports) idêntico entre dist/server e worker`);
}

// 2. Verificar imports e ausência de redeclarações nos arquivos .mjs
const relaySrc = fs.readFileSync(path.join(rootDir, 'server/relayServer.mjs'), 'utf8');
const workerSrc = fs.readFileSync(path.join(rootDir, 'server/cloudflare/worker.mjs'), 'utf8');
const headlessSrc = fs.readFileSync(path.join(rootDir, 'server/headlessHost.mjs'), 'utf8');

for (const [name, src, expectedImport] of [
    ['server/relayServer.mjs', relaySrc, "from '../dist/server/game/net/sharedConstants.js'"],
    ['server/cloudflare/worker.mjs', workerSrc, "from './sharedConstants.mjs'"],
    ['server/headlessHost.mjs', headlessSrc, "from '../dist/server/game/net/sharedConstants.js'"]
]) {
    if (!src.includes(expectedImport)) {
        fail(`${name} não importa ${expectedImport}`);
    } else {
        ok(`${name} importa fonte única`);
    }
}

// 3. Verificar limites de frame/rate no relay Node e ausência de literal 32 para MAX_OPEN_ROOMS
if (!relaySrc.includes('maxPayload: MAX_FRAME_BYTES') || !relaySrc.includes('RATE_LIMIT_MSG_PER_SEC') || !relaySrc.includes('MAX_CLIENT_FRAME_BYTES')) {
    fail('server/relayServer.mjs não aplica MAX_FRAME_BYTES / MAX_CLIENT_FRAME_BYTES / RATE_LIMIT_MSG_PER_SEC');
} else {
    ok('server/relayServer.mjs aplica limites de frame e rate limit');
}

if (/\blist\.length\s*>=\s*32\b/.test(relaySrc) || /\blist\.length\s*>=\s*32\b/.test(workerSrc)) {
    fail('Literal 32 encontrado para MAX_OPEN_ROOMS em relayServer.mjs ou worker.mjs');
} else {
    ok('MAX_OPEN_ROOMS sem literal 32 nos relays');
}

// 4. Verificar uso de AtlanticGeography
const mapSrc = fs.readFileSync(path.join(rootDir, 'src/game/entities/NorthAtlanticMap3D.ts'), 'utf8');
if (!mapSrc.includes("from './AtlanticGeography'") || !headlessSrc.includes("from '../dist/server/game/world/NorthAtlanticTheater.js'")) {
    fail('AtlanticGeography / NORTH_ATLANTIC_THEATER não está importado por NorthAtlanticMap3D.ts e headlessHost.mjs');
} else {
    const z1 = distGeo.getAtlanticZoneAt(distGeo.ATLANTIC_GEO.ZONE_WEST_X - 200, 0).id;
    const z2 = distGeo.getAtlanticZoneAt(0, 0).id;
    const z3 = distGeo.getAtlanticZoneAt(distGeo.ATLANTIC_GEO.LORIENT_DOCK_X, distGeo.ATLANTIC_GEO.LORIENT_DOCK_Z).id;
    if (z1 !== 'US_COAST' || z2 !== 'MID_ATLANTIC' || z3 !== 'LORIENT_HARBOR') {
        fail(`getAtlanticZoneAt retornou zonas inesperadas: ${z1}, ${z2}, ${z3}`);
    } else {
        ok('AtlanticGeography compartilhado e validado');
    }
}

// 5. Verificar paridade de CORVETTE_MAX_HP (CF-01 resolvido)
const corvetteSrc = fs.readFileSync(path.join(rootDir, 'src/game/entities/Corvette3D.ts'), 'utf8');
if (!corvetteSrc.includes('MAX_HP = CORVETTE_MAX_HP') || /\bconst CORVETTE_MAX_HP\s*=/.test(headlessSrc)) {
    fail('CF-01: Corvette3D.ts e headlessHost.mjs devem usar CORVETTE_MAX_HP de sharedConstants');
} else {
    ok(`CORVETTE_MAX_HP (${distConstants.CORVETTE_MAX_HP}) unificado entre cliente e dedicado`);
}

// 6. Verificar paridade de CATALINA_HITS_TO_SHOOT_DOWN e NetworkSyncSystem
const balanceSrc = fs.readFileSync(path.join(rootDir, 'src/game/config/balanceConfig.ts'), 'utf8');
const headlessSimSrc = fs.readFileSync(path.join(rootDir, 'server/headlessHostSim.mjs'), 'utf8');
const netSyncSrc = fs.readFileSync(path.join(rootDir, 'src/game/systems/NetworkSyncSystem.ts'), 'utf8');

if (
    distConstants.CATALINA_HITS_TO_SHOOT_DOWN !== 12 ||
    !balanceSrc.includes('hitsToShootDown: CATALINA_HITS_TO_SHOOT_DOWN') ||
    !headlessSimSrc.includes('CATALINA_HITS_TO_SHOOT_DOWN')
) {
    fail('CATALINA_HITS_TO_SHOOT_DOWN deve ser 12 e importado por balanceConfig.ts e headlessHostSim.mjs');
} else {
    ok(`CATALINA_HITS_TO_SHOOT_DOWN (${distConstants.CATALINA_HITS_TO_SHOOT_DOWN}) unificado entre cliente e dedicado`);
}

if (!netSyncSrc.includes('EVT_SUB_DAMAGE') || !netSyncSrc.includes('HIT_KIND_FREIGHTER') || /\bconst EVT_SUB_DAMAGE\s*=/.test(netSyncSrc)) {
    fail('NetworkSyncSystem.ts deve importar EVT_* e HIT_KIND_* de sharedConstants');
} else {
    ok('NetworkSyncSystem.ts usa constantes compartilhadas de protocol/sharedConstants');
}

// 7. Verificar paridade e fonte única de Friendly Fire (FF)
if (
    distConstants.FF_RENEGADE_THRESHOLD !== 2 ||
    distConstants.FF_RESET_INTERVAL_SEC !== 180 ||
    distConstants.FF_HUNTED_THRESHOLD <= distConstants.FF_RENEGADE_THRESHOLD ||
    distConstants.FF_REHABILITATED_POINTS >= distConstants.FF_RENEGADE_THRESHOLD
) {
    fail('Constantes FF_* em sharedConstants inválidas (esperado RENEGADE=2, RESET=180, HUNTED>RENEGADE, REHAB<RENEGADE)');
} else {
    ok(`FF_* em sharedConstants validado (RENEGADE=${distConstants.FF_RENEGADE_THRESHOLD}, HUNTED=${distConstants.FF_HUNTED_THRESHOLD}, RESET=${distConstants.FF_RESET_INTERVAL_SEC}s)`);
}

if (
    !balanceSrc.includes('FF_RENEGADE_THRESHOLD') ||
    !balanceSrc.includes('FF_HUNTED_THRESHOLD') ||
    !balanceSrc.includes('FF_RESET_INTERVAL_SEC') ||
    !balanceSrc.includes('FF_REHABILITATED_POINTS') ||
    !balanceSrc.includes('FF_PENALTY_GRT_PER_HIT')
) {
    fail('balanceConfig.ts deve consumir FF_* de sharedConstants');
} else {
    ok('balanceConfig.ts consome FF_* de sharedConstants');
}

if (
    !headlessSimSrc.includes('FF_RENEGADE_THRESHOLD') ||
    !headlessSimSrc.includes('FF_HUNTED_THRESHOLD') ||
    !headlessSimSrc.includes('FF_RESET_INTERVAL_SEC')
) {
    fail('headlessHostSim.mjs deve consumir FF_* de sharedConstants');
} else {
    ok('headlessHostSim.mjs consome FF_* de sharedConstants');
}

// 8. Verificar paridade de progressão, spawn > 1300m, Catalina 5-9 min e EncounterProgressionRules
const directorSrc = fs.readFileSync(path.join(rootDir, 'src/game/systems/AtlanticEncounterDirector.ts'), 'utf8');
if (
    !directorSrc.includes("from './EncounterProgressionRules'") ||
    !headlessSimSrc.includes("from '../dist/server/game/systems/EncounterProgressionRules.js'")
) {
    fail('AtlanticEncounterDirector.ts e headlessHostSim.mjs devem importar EncounterProgressionRules');
} else {
    ok('AtlanticEncounterDirector.ts e headlessHostSim.mjs compartilham EncounterProgressionRules');
}

if (
    distConstants.MIN_ENCOUNTER_SPAWN_DIST_M < 1300 ||
    distConstants.INITIAL_ENCOUNTER_DIST_M < 1300 ||
    distConstants.CATALINA_UNLOCK_CORVETTES_SUNK !== 2 ||
    distConstants.CATALINA_RESPAWN_MIN_SEC !== 300 ||
    distConstants.CATALINA_RESPAWN_MAX_SEC !== 540 ||
    distConstants.RELIEF_WINDOW_MIN_SEC !== 25 ||
    distConstants.RELIEF_WINDOW_MAX_SEC !== 50 ||
    distConstants.PHASE_0_FALLBACK_SEC !== 180 ||
    distConstants.HYDROPHONE_MAX_RANGE_M !== 5000 ||
    distConstants.DIESEL_CAPACITY_MULT !== 3
) {
    fail('Constantes de progressão/Catalina/Hidrofone/Diesel fora da especificação');
} else {
    ok(
        `Progressão/Catalina/Hidrofone/Diesel validados (MIN_DIST=${distConstants.MIN_ENCOUNTER_SPAWN_DIST_M}m, INIT=${distConstants.INITIAL_ENCOUNTER_DIST_M}m, CAT_SUNK=${distConstants.CATALINA_UNLOCK_CORVETTES_SUNK}, RELIEF=${distConstants.RELIEF_WINDOW_MIN_SEC}-${distConstants.RELIEF_WINDOW_MAX_SEC}s, HYDRO=${distConstants.HYDROPHONE_MAX_RANGE_M}m, DIESEL=${distConstants.DIESEL_CAPACITY_MULT}x)`
    );
}

// 9. Verificar paridade de constantes unificadas de abertura, espaçamento e supressão da Catalina
for (const sym of [
    'CATALINA_UNLOCK_CORVETTES_SUNK',
    'CATALINA_HITS_TO_SUPPRESS',
    'CONVOY_LONG_SPACING_M',
    'CONVOY_LAT_SPACING_M',
    'PHASE_0_FALLBACK_SEC',
    'sampleOpeningInterceptConvoy'
]) {
    if (!headlessSimSrc.includes(sym)) {
        fail(`headlessHostSim.mjs deve consumir ${sym}`);
    }
}
if (
    !directorSrc.includes('OPENING_CONVOY_DELAY_SEC') ||
    !directorSrc.includes('CONVOY_LONG_SPACING_M') ||
    !directorSrc.includes('CONVOY_LAT_SPACING_M') ||
    !directorSrc.includes('CATALINA_UNLOCK_CORVETTES_SUNK') ||
    !directorSrc.includes('sampleOpeningInterceptConvoy')
) {
    fail('AtlanticEncounterDirector.ts deve consumir OPENING_CONVOY_DELAY_SEC, CONVOY_LONG_SPACING_M, CONVOY_LAT_SPACING_M, CATALINA_UNLOCK_CORVETTES_SUNK e sampleOpeningInterceptConvoy');
}
if (!balanceSrc.includes('CATALINA_HITS_TO_SUPPRESS')) {
    fail('balanceConfig.ts deve consumir CATALINA_HITS_TO_SUPPRESS');
}
ok('OPENING_CONVOY_DELAY_SEC, CATALINA_HITS_TO_SUPPRESS e espaçamento de comboio unificados');

if (failures > 0) {
    console.error(`\nParidade falhou com ${failures} erro(s).`);
    process.exit(1);
}
console.log('\nParidade OK.');
