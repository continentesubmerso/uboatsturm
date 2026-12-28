#!/usr/bin/env node
/**
 * Gera ou verifica a fixture de caracterização do mapa Atlântico Norte (`tests/fixtures/north-atlantic-map.json`).
 * Uso:
 *   node scripts/characterize-map.mjs          # gera/atualiza a fixture
 *   node scripts/characterize-map.mjs --check  # valida equivalência byte a byte
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(rootDir, 'tests/fixtures/north-atlantic-map.json');

const theaterMod = await import(path.join(rootDir, 'dist/server/game/world/NorthAtlanticTheater.js'));
const cfgMod = await import(path.join(rootDir, 'dist/server/game/world/TheaterConfig.js'));

const theater = theaterMod.NORTH_ATLANTIC_THEATER;
const {
    getTheaterZoneAt,
    isInsideTheaterHarborSafeZone,
    isInsideTheaterHarborDock,
    isPointOnTheaterLand,
    resolveTheaterCircleCollision
} = cfgMod;

const out = { collided: false, x: 0, z: 0, normalX: 0, normalZ: 0, penetration: 0 };
const samples = [];

for (let x = -1550; x <= 1550; x += 100) {
    for (let z = -1050; z <= 1050; z += 100) {
        const zone = getTheaterZoneAt(theater, x, z);
        const safe = isInsideTheaterHarborSafeZone(theater, x, z);
        const dock = isInsideTheaterHarborDock(theater, x, z);
        const land = isPointOnTheaterLand(theater, x, z, 0);
        resolveTheaterCircleCollision(theater, x, z, 2.6, out);
        samples.push({
            x,
            z,
            zone: zone.id,
            safe,
            dock,
            land,
            col: out.collided,
            cx: Math.round(out.x * 1000) / 1000,
            cz: Math.round(out.z * 1000) / 1000
        });
    }
}

const payload = JSON.stringify({
    schemaVersion: theater.schemaVersion,
    id: theater.id,
    sampleCount: samples.length,
    samples
}, null, 2) + '\n';

if (process.argv.includes('--check')) {
    if (!fs.existsSync(fixturePath)) {
        console.error(`[FAIL] Fixture ausente: ${fixturePath}`);
        process.exit(1);
    }
    const existing = fs.readFileSync(fixturePath, 'utf8');
    if (existing !== payload) {
        console.error('[FAIL] Fixture north-atlantic-map.json diverge do estado atual!');
        process.exit(1);
    }
    console.log(`[OK] Fixture north-atlantic-map.json idêntica (${samples.length} pontos).`);
} else {
    fs.mkdirSync(path.dirname(fixturePath), { recursive: true });
    fs.writeFileSync(fixturePath, payload, 'utf8');
    console.log(`[OK] Fixture gerada em ${fixturePath} (${samples.length} pontos).`);
}
