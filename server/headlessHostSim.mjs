/**
 * Simulação 30 Hz e resolução de dano/FF para o host dedicado (`server/headlessHost.mjs`).
 * Compartilha `EncounterProgressionRules` e `sharedConstants` para paridade total com SP e Player Host.
 */
import {
    HIT_KIND_FREIGHTER,
    HIT_KIND_CORVETTE,
    HIT_KIND_SUB,
    HIT_KIND_CATALINA,
    EVT_SHIP_SUNK,
    EVT_CORVETTE_SUNK,
    EVT_CATALINA_DOWN,
    EVT_FF_WARNING,
    EVT_RENEGADE_ON,
    EVT_HUNT_ON,
    EVT_SUB_DAMAGE,
    FIRE_WEAPON_CORVETTE_SHELL,
    FIRE_WEAPON_CATALINA_BOMB,
    FIRE_WEAPON_CATALINA_STRAFE,
    DMG_WEAPON_CORVETTE_SHELL,
    DMG_WEAPON_CATALINA_BOMB,
    DMG_WEAPON_CATALINA_STRAFE,
    SUB_FLAG_RENEGADE,
    SUB_FLAG_HUNTED,
    SUB_FLAG_SPAWN_PROTECTED,
    MULTIPLAYER_MAX_PLAYERS,
    MAX_FREIGHTERS,
    MAX_CORVETTES,
    MAX_CATALINAS,
    FREIGHTER_MAX_HP,
    CORVETTE_MAX_HP,
    CORVETTE_MAX_SPEED_MPS,
    CORVETTE_GUN_ENGAGE_RANGE_M,
    CORVETTE_ACCURACY_CLOSE_RANGE_M,
    CORVETTE_HIT_SCATTER_M,
    CORVETTE_MISS_MIN_OFFSET_M,
    CORVETTE_MISS_MAX_OFFSET_M,
    CORVETTE_PURSUIT_STANDOFF_M,
    CORVETTE_PURSUIT_TURN_RATE_RAD,
    CORVETTE_SALVO_COOLDOWN_MIN_SEC,
    CORVETTE_SALVO_COOLDOWN_MAX_SEC,
    CORVETTE_SHELL_HORIZ_SPEED,
    CORVETTE_LEAD_FACTOR,
    TORPEDO_DAMAGE,
    SHELL_88_DAMAGE,
    CATALINA_HITS_TO_SHOOT_DOWN,
    CATALINA_HITS_TO_SUPPRESS,
    CATALINA_ATTACK_ALTITUDE_Y,
    CATALINA_STRAFE_START_DIST_M,
    CATALINA_STRAFE_END_DIST_M,
    CATALINA_STRAFE_COOLDOWN_SEC,
    CATALINA_BOMB_OVERFLIGHT_RANGE_M,
    CATALINA_BOMB_INHERIT_SPEED_MULT,
    CATALINA_BOMB_INIT_VY,
    CATALINA_BOMB_GRAVITY,
    FF_SUB_HIT_RADIUS_M,
    FF_RENEGADE_THRESHOLD,
    FF_HUNTED_THRESHOLD,
    FF_RESET_INTERVAL_SEC,
    FREIGHTER_SINK_DURATION_SEC,
    CORVETTE_SINK_DURATION_SEC,
    FREIGHTER_DAMAGED_SPEED_MULT,
    CORVETTE_DAMAGED_SPEED_MULT,
    AI_PATROL_COAST_MARGIN_M,
    AI_HIT_VALIDATE_SHIP_RADIUS_M,
    AI_HIT_VALIDATE_CATALINA_RADIUS_M,
    AI_IMPACT_NOTIFY_CORVETTE_M,
    AI_IMPACT_NOTIFY_BOMB_M,
    AI_IMPACT_NOTIFY_STRAFE_M,
    CATALINA_UNLOCK_CORVETTES_SUNK,
    CATALINA_INITIAL_SPAWN_DELAY_SEC,
    CATALINA_RESPAWN_MIN_SEC,
    CATALINA_RESPAWN_MAX_SEC,
    MIN_ENCOUNTER_SPAWN_DIST_M,
    INITIAL_ENCOUNTER_DIST_M,
    CONVOY_LONG_SPACING_M,
    CONVOY_LAT_SPACING_M,
    PHASE_0_FALLBACK_SEC,
    INITIAL_ENCOUNTER_SPEED_MIN_MPS,
    INITIAL_ENCOUNTER_SPEED_MAX_MPS,
    INITIAL_ENCOUNTER_SHIP_COUNT,
    computeEscalationTier,
    computeCorvetteHitChance,
    getCorvetteReloadMult,
    getCorvetteChaseRangeM
} from '../dist/server/game/net/sharedConstants.js';
import { MULTIPLAYER_SPAWN_SLOTS, getCatalinaSlotForZone } from '../dist/server/game/net/MultiplayerRules.js';
import { ATLANTIC_GEO } from '../dist/server/game/entities/AtlanticGeography.js';
import {
    getTheaterZoneAt,
    isPointOnTheaterLand,
    isInsideTheaterHarborSafeZone
} from '../dist/server/game/world/TheaterConfig.js';
import {
    computeEncounterPhase,
    computePhaseSpawnProfile,
    getMinDistToAnyAnchor,
    sampleHunterThreatSpawn,
    sampleOpeningInterceptConvoy,
    sampleReliefWindowSec,
    sampleWestboundConvoySpawn,
    shouldRecycleEastboundShip
} from '../dist/server/game/systems/EncounterProgressionRules.js';
import { isDuplicateProj } from './headlessHostCodec.mjs';

const SURFACE_SPAWN_MAX_DIST_M = 2450;
const SURFACE_DESPAWN_DIST_M = 2850;
const RECHECK_COOLDOWN_SEC = 2.5;

const candShipX = new Float64Array(4);
const candShipZ = new Float64Array(4);
const candEscortX = new Float64Array(2);
const candEscortZ = new Float64Array(2);
const freeFreighterSlots = new Int32Array(MAX_FREIGHTERS);
const threatSpawnOut = {
    x: 0,
    z: 0,
    headingRad: 0,
    bearingFromTargetRad: 0,
    distM: 0
};
const metricsOut = {
    convoyIntervalSec: 38,
    corvetteIntervalSec: 65,
    convoySize: 2,
    escortCount: 1,
    maxCorvettes: 1,
    maxCatalinas: 1
};

function syncAnchorViews(world) {
    let anyConnected = false;
    for (let i = 0; i < MULTIPLAYER_MAX_PLAYERS; i++) {
        const p = world.players[i];
        const dst = world.anchorViews[i];
        dst.alive = p.connected;
        dst.x = p.x;
        dst.z = p.z;
        dst.depthState = p.depthState;
        dst.flags = p.flags;
        if (p.connected) anyConnected = true;
    }
    if (!anyConnected) {
        // Fallback antes do 1º jogador enviar SUB_STATE: garante spawn > 1300m do slot 0
        const slot0 = MULTIPLAYER_SPAWN_SLOTS[0];
        world.anchorViews[0].alive = true;
        world.anchorViews[0].x = slot0.x;
        world.anchorViews[0].z = slot0.z;
        world.anchorViews[0].depthState = 0;
        world.anchorViews[0].flags = 0;
    }
}

function pickActiveAnchor(world, requireVisibleAir, excludeLorient) {
    const n = world.anchorViews.length;
    for (let step = 0; step < n; step++) {
        const idx = (world.nextAnchorPickIdx + step) % n;
        const a = world.anchorViews[idx];
        if (!a.alive) continue;
        if (requireVisibleAir && (a.depthState === 2 || (a.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0)) {
            continue;
        }
        if (excludeLorient) {
            if (
                (a.flags & SUB_FLAG_RENEGADE) === 0 &&
                isInsideTheaterHarborSafeZone(world.theater, a.x, a.z)
            ) {
                continue;
            }
            if (
                Math.hypot(a.x - ATLANTIC_GEO.LORIENT_DOCK_X, a.z - ATLANTIC_GEO.LORIENT_DOCK_Z) <
                ATLANTIC_GEO.LORIENT_AI_SPAWN_EXCLUSION_M
            ) {
                continue;
            }
        }
        world.nextAnchorPickIdx = (idx + 1) % n;
        return a;
    }
    return null;
}

function spawnHeadlessWestboundConvoy(
    world,
    refAnchor,
    desiredShips,
    desiredEscorts,
    minDistM,
    maxDistM,
    isOpening
) {
    let freeCount = 0;
    for (let i = 0; i < MAX_FREIGHTERS && freeCount < desiredShips; i++) {
        if (world.freighters[i].stateIdx === 3) {
            freeFreighterSlots[freeCount++] = i;
        }
    }
    if (freeCount === 0) return false;

    let escortCount = 0;
    for (let c = 0; c < MAX_CORVETTES && escortCount < desiredEscorts; c++) {
        if (world.corvettes[c].stateIdx === 3) {
            escortCount++;
        }
    }

    const courseHeading = isOpening
        ? sampleOpeningInterceptConvoy(
              world.theater,
              world.anchorViews,
              refAnchor.x,
              refAnchor.z,
              freeCount,
              CONVOY_LONG_SPACING_M,
              CONVOY_LAT_SPACING_M,
              candShipX,
              candShipZ,
              candEscortX,
              candEscortZ
          )
        : sampleWestboundConvoySpawn(
              world.theater,
              world.anchorViews,
              refAnchor.x,
              refAnchor.z,
              freeCount,
              escortCount,
              CONVOY_LONG_SPACING_M,
              CONVOY_LAT_SPACING_M,
              minDistM,
              maxDistM,
              candShipX,
              candShipZ,
              candEscortX,
              candEscortZ
          );
    if (Number.isNaN(courseHeading)) return false;

    const groupId = world.nextConvoyGroupId++;
    const speed = isOpening
        ? INITIAL_ENCOUNTER_SPEED_MIN_MPS +
          Math.random() * (INITIAL_ENCOUNTER_SPEED_MAX_MPS - INITIAL_ENCOUNTER_SPEED_MIN_MPS)
        : 4.8 + Math.random() * 1.8;

    for (let i = 0; i < freeCount; i++) {
        const idx = freeFreighterSlots[i];
        const f = world.freighters[idx];
        f.stateIdx = 0;
        f.x = candShipX[i];
        f.z = candShipZ[i];
        f.headingRad = courseHeading;
        f.speed = speed;
        f.hp = FREIGHTER_MAX_HP;
        f.sinkTimer = 0;
        f.groupId = groupId;
        f.sunkInGroup = 0;
    }

    let ePlaced = 0;
    for (let c = 0; c < MAX_CORVETTES && ePlaced < escortCount; c++) {
        const cv = world.corvettes[c];
        if (cv.stateIdx === 3) {
            cv.stateIdx = 0;
            cv.navMode = 'escort';
            cv.escortHeadingRad = courseHeading;
            cv.x = candEscortX[ePlaced];
            cv.z = candEscortZ[ePlaced];
            cv.headingRad = courseHeading;
            cv.speed = Math.max(4.8, speed * 1.06);
            cv.hp = CORVETTE_MAX_HP;
            cv.sinkTimer = 0;
            cv.fireCooldown = 3.2;
            cv.countedSunk = false;
            world.corvettesSpawnedCount++;
            ePlaced++;
        }
    }

    return true;
}

function spawnHeadlessHunterCorvette(world, target) {
    let freeIdx = -1;
    for (let i = 0; i < MAX_CORVETTES; i++) {
        if (world.corvettes[i].stateIdx === 3) {
            freeIdx = i;
            break;
        }
    }
    if (freeIdx < 0) return false;

    if (
        !sampleHunterThreatSpawn(
            world.theater,
            world.anchorViews,
            target.x,
            target.z,
            MIN_ENCOUNTER_SPAWN_DIST_M,
            SURFACE_SPAWN_MAX_DIST_M,
            false,
            threatSpawnOut
        )
    ) {
        return false;
    }

    const c = world.corvettes[freeIdx];
    c.stateIdx = 0;
    c.navMode = 'hunter';
    c.x = threatSpawnOut.x;
    c.z = threatSpawnOut.z;
    c.headingRad = threatSpawnOut.headingRad;
    c.speed = CORVETTE_MAX_SPEED_MPS;
    c.hp = CORVETTE_MAX_HP;
    c.sinkTimer = 0;
    c.fireCooldown = 3.2;
    c.countedSunk = false;
    world.corvettesSpawnedCount++;
    return true;
}

export function createHeadlessWorld(theater) {
    const players = [];
    const anchorViews = [];
    for (let i = 0; i < MULTIPLAYER_MAX_PLAYERS; i++) {
        const slot = MULTIPLAYER_SPAWN_SLOTS[i] ?? MULTIPLAYER_SPAWN_SLOTS[0];
        players.push({
            connected: false,
            x: slot.x,
            y: 0,
            z: slot.z,
            prevX: slot.x,
            prevZ: slot.z,
            hasPrevPos: false,
            vx: 0,
            vz: 0,
            headingRad: (slot.headingDeg * Math.PI) / 180,
            depthState: 0,
            flags: 0,
            ffPoints: 0,
            ffResetTimerSec: 0
        });
        anchorViews.push({
            alive: false,
            x: 0,
            z: 0,
            depthState: 0,
            flags: 0
        });
    }

    const freighters = [];
    for (let i = 0; i < MAX_FREIGHTERS; i++) {
        freighters.push({
            stateIdx: 3, // 0=sailing, 1=damaged, 2=sinking, 3=sunk
            x: 0,
            z: 0,
            headingRad: Math.PI * 0.5,
            speed: 5.5,
            hp: 0,
            sinkTimer: 0,
            groupId: 0,
            sunkInGroup: 0
        });
    }

    const corvettes = [];
    for (let i = 0; i < MAX_CORVETTES; i++) {
        corvettes.push({
            stateIdx: 3,
            navMode: 'hunter',
            escortHeadingRad: Math.PI * 0.5,
            x: 0,
            z: 0,
            headingRad: Math.PI * 1.5,
            speed: CORVETTE_MAX_SPEED_MPS,
            hp: 0,
            sinkTimer: 0,
            fireCooldown: 3.5,
            countedSunk: false
        });
    }

    const catalinaSectors = theater.aiSpawnBands;
    const catalinas = [];
    for (let i = 0; i < MAX_CATALINAS; i++) {
        const sec = catalinaSectors[i];
        catalinas.push({
            active: false,
            x: sec.spawnX,
            y: 34,
            z: sec.z,
            headingRad: Math.PI * 0.5,
            speed: 42,
            flakHits: 0,
            attackRunFlakHits: 0,
            suppressed: false,
            targetSlot: -1,
            phase: 'inactive',
            strafeCooldown: 0,
            crewCasualtyCooldown: 0,
            bombsLeft: 0,
            bombRippleTimer: 0,
            outboundTimer: 0,
            respawnTimer: 0,
            crashTimer: 0,
            crashSpeed: 0,
            crashVy: 0,
            crashTurnDir: 1
        });
    }

    const pendingAiImpacts = [];
    for (let i = 0; i < 16; i++) {
        pendingAiImpacts.push({ active: false, timer: 0, x: 0, z: 0, weapon: 0 });
    }

    const world = {
        theater,
        players,
        anchorViews,
        freighters,
        corvettes,
        catalinas,
        catalinaSectors,
        patrolMinX: theater.bounds.minX + AI_PATROL_COAST_MARGIN_M,
        patrolMaxX: theater.bounds.maxX - AI_PATROL_COAST_MARGIN_M,
        patrolMinZ: theater.bounds.minZ + AI_PATROL_COAST_MARGIN_M,
        patrolMaxZ: theater.bounds.maxZ - AI_PATROL_COAST_MARGIN_M,
        pendingAiImpacts,
        simTimeSec: 0,
        convoysSunk: 0,
        merchantsSunk: 0,
        corvettesSpawnedCount: 0,
        corvettesSunk: 0,
        progressionPhase: 'PHASE_0_OPENING',
        cycleState: 'PEAK',
        openingConvoySpawned: false,
        phase0Completed: false,
        phase0ElapsedSec: 0,
        reliefTimerSec: 0,
        peakEncounterActive: false,
        nextConvoyGroupId: 1,
        nextAnchorPickIdx: 0,
        freighterSpawnTimer: 0,
        corvetteSpawnTimer: 65,
        catalinaSpawnTimer: CATALINA_INITIAL_SPAWN_DELAY_SEC,
        catalinaGlobalCooldownSec: 0
    };

    syncAnchorViews(world);
    return world;
}

function scheduleAiImpact(world, x, z, delaySec, weapon) {
    for (let i = 0; i < world.pendingAiImpacts.length; i++) {
        const p = world.pendingAiImpacts[i];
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

function findNearestSurfacePlayer(world, x, z, maxDist) {
    let best = null;
    let bestD = maxDist;
    for (let i = 0; i < MULTIPLAYER_MAX_PLAYERS; i++) {
        const p = world.players[i];
        if (!p.connected || p.depthState !== 0) continue; // apenas superfície (0m)
        if ((p.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0) continue;
        if (
            (p.flags & SUB_FLAG_RENEGADE) === 0 &&
            isInsideTheaterHarborSafeZone(world.theater, p.x, p.z)
        ) {
            continue;
        }
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < bestD) {
            bestD = d;
            best = p;
        }
    }
    return best;
}

function findNearestVisiblePlayer(world, x, z, maxDist) {
    let best = null;
    let bestD = maxDist;
    for (let i = 0; i < MULTIPLAYER_MAX_PLAYERS; i++) {
        const p = world.players[i];
        if (!p.connected || p.depthState === 2) continue; // ignora DEEP
        if ((p.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0) continue;
        if (
            (p.flags & SUB_FLAG_RENEGADE) === 0 &&
            isInsideTheaterHarborSafeZone(world.theater, p.x, p.z)
        ) {
            continue;
        }
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < bestD) {
            bestD = d;
            best = p;
        }
    }
    return best;
}

function syncConvoyGroups(world) {
    for (let i = 0; i < MAX_FREIGHTERS; i++) {
        const f = world.freighters[i];
        if (f.groupId <= 0 || f.sunkInGroup !== 0) continue;
        if (f.stateIdx === 2 || f.stateIdx === 3) {
            f.sunkInGroup = 1;
        }
    }
    for (let i = 0; i < MAX_FREIGHTERS; i++) {
        const gid = world.freighters[i].groupId;
        if (gid <= 0) continue;
        let allSunk = true;
        for (let j = 0; j < MAX_FREIGHTERS; j++) {
            if (world.freighters[j].groupId !== gid) continue;
            if (world.freighters[j].sunkInGroup === 0) {
                allSunk = false;
                break;
            }
        }
        if (allSunk) {
            for (let j = 0; j < MAX_FREIGHTERS; j++) {
                if (world.freighters[j].groupId === gid) {
                    world.freighters[j].groupId = 0;
                    world.freighters[j].sunkInGroup = 0;
                }
            }
            world.convoysSunk++;
        }
    }
}

export function stepHeadlessWorld(world, dt, onFire, onStateEvent) {
    world.simTimeSec += dt;
    syncAnchorViews(world);

    let hasConnectedPlayer = false;
    for (let i = 0; i < MULTIPLAYER_MAX_PLAYERS; i++) {
        const p = world.players[i];
        if (p.connected) {
            hasConnectedPlayer = true;
            if (!p.hasPrevPos) {
                p.prevX = p.x;
                p.prevZ = p.z;
                p.hasPrevPos = true;
                p.vx = 0;
                p.vz = 0;
            } else if (dt > 0) {
                p.vx = (p.x - p.prevX) / dt;
                p.vz = (p.z - p.prevZ) / dt;
                p.prevX = p.x;
                p.prevZ = p.z;
            }
        } else {
            const slot = MULTIPLAYER_SPAWN_SLOTS[i] ?? MULTIPLAYER_SPAWN_SLOTS[0];
            p.x = slot.x;
            p.z = slot.z;
            p.prevX = slot.x;
            p.prevZ = slot.z;
            p.hasPrevPos = false;
            p.vx = 0;
            p.vz = 0;
        }
    }
    if (!hasConnectedPlayer) return;

    if (world.catalinaGlobalCooldownSec > 0) {
        world.catalinaGlobalCooldownSec = Math.max(0, world.catalinaGlobalCooldownSec - dt);
    }
    for (let i = 0; i < MAX_CATALINAS; i++) {
        if (world.catalinas[i].respawnTimer > 0) {
            world.catalinas[i].respawnTimer = Math.max(0, world.catalinas[i].respawnTimer - dt);
        }
    }

    // Reset de friendly-fire por jogador após 180s sem cometer FF
    for (let i = 0; i < MULTIPLAYER_MAX_PLAYERS; i++) {
        const p = world.players[i];
        if (p.ffPoints > 0) {
            p.ffResetTimerSec += dt;
            if (p.ffResetTimerSec >= FF_RESET_INTERVAL_SEC) {
                p.ffPoints = 0;
                p.ffResetTimerSec = 0;
            }
        }
    }

    // Cargueiros: movimento Oeste -> Leste e reciclagem limpa na borda leste ou por distância
    let activeFreighters = 0;
    for (let i = 0; i < MAX_FREIGHTERS; i++) {
        const f = world.freighters[i];
        if (f.stateIdx === 2) {
            f.sinkTimer += dt;
            if (f.sinkTimer >= FREIGHTER_SINK_DURATION_SEC) {
                f.stateIdx = 3;
                f.hp = 0;
                f.groupId = 0;
                f.sunkInGroup = 0;
            }
            continue;
        }
        if (f.stateIdx === 3) {
            continue;
        }

        const mult = f.stateIdx === 1 ? FREIGHTER_DAMAGED_SPEED_MULT : 1.0;
        const nextX = f.x + Math.sin(f.headingRad) * f.speed * mult * dt;
        const nextZ = f.z - Math.cos(f.headingRad) * f.speed * mult * dt;
        if (
            shouldRecycleEastboundShip(world.theater, nextX, nextZ) ||
            getMinDistToAnyAnchor(world.anchorViews, nextX, nextZ) > SURFACE_DESPAWN_DIST_M
        ) {
            f.stateIdx = 3;
            f.hp = 0;
            f.groupId = 0;
            f.sunkInGroup = 0;
            continue;
        }

        if (
            nextZ > world.patrolMaxZ ||
            nextZ < world.patrolMinZ ||
            isPointOnTheaterLand(world.theater, nextX, nextZ, 40)
        ) {
            // Desvio suave mantendo componente Leste (+X)
            f.headingRad = Math.PI * 0.5;
        } else {
            f.x = nextX;
            f.z = nextZ;
        }
        activeFreighters++;
    }

    // Corvetas: rastreio/perseguição e combate
    const escalationTier = computeEscalationTier(world.convoysSunk);
    let activeCorvettes = 0;
    for (let i = 0; i < MAX_CORVETTES; i++) {
        const c = world.corvettes[i];
        if (c.stateIdx === 2) {
            c.sinkTimer += dt;
            if (c.sinkTimer >= CORVETTE_SINK_DURATION_SEC) {
                c.stateIdx = 3;
                c.hp = 0;
            }
            continue;
        }
        if (c.stateIdx === 3) {
            continue;
        }

        if (getMinDistToAnyAnchor(world.anchorViews, c.x, c.z) > SURFACE_DESPAWN_DIST_M) {
            c.stateIdx = 3;
            c.hp = 0;
            continue;
        }

        const hpRatio = c.hp / CORVETTE_MAX_HP;
        const mult = hpRatio < 0.35 ? 0.58 : hpRatio < 0.7 ? 0.8 : 1.0;
        const chaseRange = getCorvetteChaseRangeM(escalationTier);
        const reloadMult = getCorvetteReloadMult(escalationTier);
        const chaseTarget = findNearestSurfacePlayer(world, c.x, c.z, chaseRange);
        if (chaseTarget) {
            const dToTarget = Math.hypot(chaseTarget.x - c.x, chaseTarget.z - c.z);
            const bearing = Math.atan2(chaseTarget.x - c.x, -(chaseTarget.z - c.z));
            const desiredHeading =
                dToTarget > CORVETTE_PURSUIT_STANDOFF_M
                    ? bearing
                    : bearing + (i % 2 === 0 ? 0.95 : -0.95);
            let diff = desiredHeading - c.headingRad;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            const maxTurn = CORVETTE_PURSUIT_TURN_RATE_RAD * dt;
            c.headingRad += Math.max(-maxTurn, Math.min(maxTurn, diff));
        } else if (c.navMode === 'hunter') {
            const huntTarget = findNearestVisiblePlayer(world, c.x, c.z, Infinity);
            if (huntTarget) {
                const bearing = Math.atan2(huntTarget.x - c.x, -(huntTarget.z - c.z));
                let diff = bearing - c.headingRad;
                while (diff > Math.PI) diff -= Math.PI * 2;
                while (diff < -Math.PI) diff += Math.PI * 2;
                const maxTurn = CORVETTE_PURSUIT_TURN_RATE_RAD * 0.65 * dt;
                c.headingRad += Math.max(-maxTurn, Math.min(maxTurn, diff));
            }
        }

        const nextX = c.x + Math.sin(c.headingRad) * c.speed * mult * dt;
        const nextZ = c.z - Math.cos(c.headingRad) * c.speed * mult * dt;
        if (
            nextX > world.patrolMaxX ||
            nextX < world.patrolMinX ||
            nextZ > world.patrolMaxZ ||
            nextZ < world.patrolMinZ ||
            isPointOnTheaterLand(world.theater, nextX, nextZ, 40) ||
            isInsideTheaterHarborSafeZone(world.theater, nextX, nextZ, 15)
        ) {
            c.headingRad = c.headingRad < Math.PI ? Math.PI * 1.5 : Math.PI * 0.5;
        } else {
            c.x = nextX;
            c.z = nextZ;
        }

        c.fireCooldown -= dt;
        if (c.fireCooldown <= 0) {
            const target = findNearestSurfacePlayer(world, c.x, c.z, CORVETTE_GUN_ENGAGE_RANGE_M);
            if (target) {
                c.fireCooldown = Math.max(
                    1.8,
                    (CORVETTE_SALVO_COOLDOWN_MIN_SEC +
                        Math.random() * (CORVETTE_SALVO_COOLDOWN_MAX_SEC - CORVETTE_SALVO_COOLDOWN_MIN_SEC)) *
                        reloadMult
                );
                const dist = Math.hypot(target.x - c.x, target.z - c.z);
                const flightGuess = dist / CORVETTE_SHELL_HORIZ_SPEED;
                const aimX = target.x + (target.vx ?? 0) * flightGuess * CORVETTE_LEAD_FACTOR;
                const aimZ = target.z + (target.vz ?? 0) * flightGuess * CORVETTE_LEAD_FACTOR;
                const hitChance = computeCorvetteHitChance(dist);
                let impactX;
                let impactZ;
                if (Math.random() < hitChance) {
                    impactX = aimX + (Math.random() * 2 - 1) * CORVETTE_HIT_SCATTER_M;
                    impactZ = aimZ + (Math.random() * 2 - 1) * CORVETTE_HIT_SCATTER_M;
                } else {
                    const ang = Math.random() * Math.PI * 2;
                    const farT = Math.min(
                        1,
                        Math.max(
                            0,
                            (dist - CORVETTE_ACCURACY_CLOSE_RANGE_M) /
                                Math.max(1, CORVETTE_GUN_ENGAGE_RANGE_M - CORVETTE_ACCURACY_CLOSE_RANGE_M)
                        )
                    );
                    const r =
                        (CORVETTE_MISS_MIN_OFFSET_M +
                            Math.random() * (CORVETTE_MISS_MAX_OFFSET_M - CORVETTE_MISS_MIN_OFFSET_M)) *
                        (1 + 0.35 * farT);
                    impactX = aimX + Math.cos(ang) * r;
                    impactZ = aimZ + Math.sin(ang) * r;
                }
                const dx = impactX - c.x;
                const dz = impactZ - c.z;
                const flightDist = Math.hypot(dx, dz);
                const bearingRad = Math.atan2(dx, -dz);
                onFire(FIRE_WEAPON_CORVETTE_SHELL, i, c.x, 3.2, c.z, bearingRad, flightDist);
                scheduleAiImpact(
                    world,
                    impactX,
                    impactZ,
                    Math.max(0.45, flightDist / CORVETTE_SHELL_HORIZ_SPEED),
                    DMG_WEAPON_CORVETTE_SHELL
                );
            } else {
                c.fireCooldown = 1.5;
            }
        }
        activeCorvettes++;
    }

    // Diretor de progressão compartilhado em fases + ciclo Dente de Serra (PICO <-> ALÍVIO)
    const refAnchor = pickActiveAnchor(world, false, false) ?? world.anchorViews[0];
    let activeCatalinas = 0;
    for (let i = 0; i < MAX_CATALINAS; i++) {
        if (world.catalinas[i].active) activeCatalinas++;
    }
    let anyHunted = false;
    for (let s = 0; s < MULTIPLAYER_MAX_PLAYERS; s++) {
        if (world.players[s].connected && (world.players[s].flags & SUB_FLAG_HUNTED) !== 0) {
            anyHunted = true;
            break;
        }
    }

    if (!world.phase0Completed) {
        world.progressionPhase = 'PHASE_0_OPENING';
        if (!world.openingConvoySpawned) {
            world.freighterSpawnTimer -= dt;
            if (world.freighterSpawnTimer <= 0) {
                if (
                    spawnHeadlessWestboundConvoy(
                        world,
                        refAnchor,
                        INITIAL_ENCOUNTER_SHIP_COUNT,
                        0,
                        INITIAL_ENCOUNTER_DIST_M,
                        INITIAL_ENCOUNTER_DIST_M + 60,
                        true
                    )
                ) {
                    world.openingConvoySpawned = true;
                    world.phase0ElapsedSec = 0;
                } else {
                    world.freighterSpawnTimer = RECHECK_COOLDOWN_SEC;
                }
            }
        } else {
            world.phase0ElapsedSec += dt;
            if (
                world.convoysSunk >= 1 ||
                activeFreighters === 0 ||
                world.phase0ElapsedSec >= PHASE_0_FALLBACK_SEC
            ) {
                world.phase0Completed = true;
                world.progressionPhase = computeEncounterPhase(
                    world.convoysSunk,
                    world.corvettesSunk,
                    true
                );
                world.cycleState = 'RELIEF';
                world.reliefTimerSec = sampleReliefWindowSec();
                world.peakEncounterActive = false;
            }
        }
    } else {
        world.progressionPhase = computeEncounterPhase(
            world.convoysSunk,
            world.corvettesSunk,
            true
        );
        const stage = world.convoysSunk + Math.floor(world.corvettesSunk * 0.5);
        const metrics = computePhaseSpawnProfile(world.progressionPhase, stage, metricsOut);

        let allowPeakSpawns = false;
        if (world.cycleState === 'RELIEF') {
            world.reliefTimerSec -= dt;
            if (world.reliefTimerSec <= 0) {
                world.cycleState = 'PEAK';
                world.freighterSpawnTimer = 0;
                world.corvetteSpawnTimer = 0;
                world.peakEncounterActive = false;
            }
        } else if (
            world.peakEncounterActive &&
            activeFreighters === 0 &&
            activeCorvettes === 0 &&
            activeCatalinas === 0
        ) {
            world.cycleState = 'RELIEF';
            world.reliefTimerSec = sampleReliefWindowSec();
            world.peakEncounterActive = false;
        } else {
            allowPeakSpawns = true;
        }

        if (allowPeakSpawns) {
            const allowStacking = world.progressionPhase === 'PHASE_3_CLIMAX';
            if (
                activeFreighters < MAX_FREIGHTERS &&
                (allowStacking || (!world.peakEncounterActive && activeFreighters === 0 && activeCorvettes === 0))
            ) {
                world.freighterSpawnTimer -= dt;
                if (world.freighterSpawnTimer <= 0 || activeFreighters === 0) {
                    const spawned = spawnHeadlessWestboundConvoy(
                        world,
                        refAnchor,
                        metrics.convoySize,
                        metrics.escortCount,
                        MIN_ENCOUNTER_SPAWN_DIST_M,
                        SURFACE_SPAWN_MAX_DIST_M,
                        false
                    );
                    if (spawned) {
                        world.peakEncounterActive = true;
                        world.freighterSpawnTimer = metrics.convoyIntervalSec;
                    } else {
                        world.freighterSpawnTimer = RECHECK_COOLDOWN_SEC;
                    }
                }
            }

            if (allowStacking && activeCorvettes < metrics.maxCorvettes) {
                world.corvetteSpawnTimer -= dt;
                if (world.corvetteSpawnTimer <= 0) {
                    const target = pickActiveAnchor(world, false, true) ?? refAnchor;
                    const spawned = spawnHeadlessHunterCorvette(world, target);
                    world.corvetteSpawnTimer = spawned ? metrics.corvetteIntervalSec : RECHECK_COOLDOWN_SEC;
                }
            }
        }

        // Catalinas (desbloqueia após 2ª corveta afundada ou HUNTED; cooldown global pós-abate 5-9 min)
        const catalinaUnlocked =
            world.corvettesSunk >= CATALINA_UNLOCK_CORVETTES_SUNK || anyHunted;

        if (
            catalinaUnlocked &&
            (world.cycleState === 'PEAK' || anyHunted) &&
            world.catalinaGlobalCooldownSec <= 0 &&
            activeCatalinas < metrics.maxCatalinas
        ) {
            const catTarget = pickActiveAnchor(world, true, true);
            if (catTarget) {
                const targetZone = getTheaterZoneAt(world.theater, catTarget.x, catTarget.z).id;
                const zoneSlot = getCatalinaSlotForZone(targetZone);
                if (
                    zoneSlot >= 0 &&
                    zoneSlot < MAX_CATALINAS &&
                    !world.catalinas[zoneSlot].active &&
                    world.catalinas[zoneSlot].respawnTimer <= 0
                ) {
                    world.catalinaSpawnTimer -= dt;
                    if (world.catalinaSpawnTimer <= 0) {
                        if (
                            sampleHunterThreatSpawn(
                                world.theater,
                                world.anchorViews,
                                catTarget.x,
                                catTarget.z,
                                2150,
                                2400,
                                true,
                                threatSpawnOut
                            )
                        ) {
                            const a = world.catalinas[zoneSlot];
                            a.active = true;
                            a.flakHits = 0;
                            a.attackRunFlakHits = 0;
                            a.suppressed = false;
                            a.y = 34;
                            a.targetSlot = -1;
                            a.phase = 'approaching';
                            a.strafeCooldown = 0;
                            a.crewCasualtyCooldown = 0;
                            a.bombsLeft = 0;
                            a.bombRippleTimer = 0;
                            a.outboundTimer = 0;
                            a.crashTimer = 0;
                            a.crashSpeed = a.speed;
                            a.crashVy = 0;
                            a.crashTurnDir = 1;
                            a.x = threatSpawnOut.x;
                            a.z = threatSpawnOut.z;
                            a.headingRad = threatSpawnOut.headingRad;
                            world.catalinaSpawnTimer = 24 + Math.random() * 24;
                        } else {
                            world.catalinaSpawnTimer = RECHECK_COOLDOWN_SEC;
                        }
                    }
                }
            }
        }
    }

    for (let i = 0; i < MAX_CATALINAS; i++) {
        const a = world.catalinas[i];
        const sec = world.catalinaSectors[i];
        if (!a.active) continue;
        if (a.phase === 'crashing') {
            a.crashTimer += dt;
            a.crashSpeed *= Math.exp(-0.3 * dt);
            a.crashVy = Math.max(-24, a.crashVy - 9.2 * dt);
            a.headingRad = ((a.headingRad + a.crashTurnDir * 0.22 * dt) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
            a.x += Math.sin(a.headingRad) * a.crashSpeed * dt;
            a.z -= Math.cos(a.headingRad) * a.crashSpeed * dt;
            a.y += a.crashVy * dt;
            if (a.y <= 0.65 || a.crashTimer >= 8.0) {
                a.y = 0;
                a.active = false;
                a.phase = 'inactive';
            }
            continue;
        }
        if (a.crewCasualtyCooldown > 0) {
            a.crewCasualtyCooldown = Math.max(0, a.crewCasualtyCooldown - dt);
        }

        if (isInsideTheaterHarborSafeZone(world.theater, a.x, a.z)) {
            a.phase = 'departing';
            a.outboundTimer = 14.0;
        }

        let target = a.targetSlot >= 0 ? world.players[a.targetSlot] : null;
        if (
            target &&
            (!target.connected ||
                target.depthState === 2 ||
                (target.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0 ||
                ((target.flags & SUB_FLAG_RENEGADE) === 0 &&
                    isInsideTheaterHarborSafeZone(world.theater, target.x, target.z)))
        ) {
            target = null;
            a.targetSlot = -1;
        }
        if (!target) {
            target = findNearestVisiblePlayer(world, a.x, a.z, Infinity);
            if (target) {
                a.targetSlot = world.players.indexOf(target);
            } else if (a.phase !== 'departing') {
                a.phase = 'departing';
                a.outboundTimer = 12.0;
            }
        }

        const targetY = a.phase === 'attacking' || a.phase === 'approaching' ? CATALINA_ATTACK_ALTITUDE_Y : 34;
        a.y += (targetY - a.y) * Math.min(1, 1.8 * dt);

        if (a.phase === 'approaching' && target) {
            const desiredHeading = Math.atan2(target.x - a.x, -(target.z - a.z));
            let diff = desiredHeading - a.headingRad;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            a.headingRad += diff * Math.min(1, 2.0 * dt);
        }

        a.x += Math.sin(a.headingRad) * a.speed * dt;
        a.z -= Math.cos(a.headingRad) * a.speed * dt;
        if (a.x > sec.maxX) a.headingRad = Math.PI * 1.5;
        if (a.x < sec.minX) a.headingRad = Math.PI * 0.5;

        if (a.phase === 'approaching' && target) {
            const distToTarget = Math.hypot(target.x - a.x, target.z - a.z);
            a.strafeCooldown -= dt;
            if (
                target.depthState === 0 &&
                distToTarget <= CATALINA_STRAFE_START_DIST_M &&
                distToTarget >= CATALINA_STRAFE_END_DIST_M &&
                a.strafeCooldown <= 0
            ) {
                a.strafeCooldown = CATALINA_STRAFE_COOLDOWN_SEC;
                const yaw = Math.atan2(target.x - a.x, -(target.z - a.z));
                const pitch = Math.atan2(-a.y, Math.max(1, distToTarget));
                onFire(FIRE_WEAPON_CATALINA_STRAFE, i, a.x, a.y, a.z, yaw, pitch);
                if (a.crewCasualtyCooldown <= 0 && Math.random() < 0.32) {
                    a.crewCasualtyCooldown = 0.72;
                    scheduleAiImpact(world, target.x, target.z, distToTarget / 190, DMG_WEAPON_CATALINA_STRAFE);
                }
            }
            if (distToTarget <= CATALINA_BOMB_OVERFLIGHT_RANGE_M) {
                a.phase = 'attacking';
                a.bombsLeft = 3;
                a.bombRippleTimer = 0;
            }
        } else if (a.phase === 'attacking') {
            a.bombRippleTimer -= dt;
            if (a.bombsLeft > 0 && a.bombRippleTimer <= 0) {
                a.bombsLeft--;
                a.bombRippleTimer = 0.15;
                const inheritSpeed = a.speed * CATALINA_BOMB_INHERIT_SPEED_MULT;
                const fallTime =
                    (Math.sqrt(CATALINA_BOMB_INIT_VY * CATALINA_BOMB_INIT_VY - 2 * CATALINA_BOMB_GRAVITY * a.y) +
                        CATALINA_BOMB_INIT_VY) /
                    -CATALINA_BOMB_GRAVITY;
                const impactX = a.x + Math.sin(a.headingRad) * inheritSpeed * fallTime;
                const impactZ = a.z - Math.cos(a.headingRad) * inheritSpeed * fallTime;
                onFire(FIRE_WEAPON_CATALINA_BOMB, i, a.x, a.y, a.z, a.headingRad, inheritSpeed);
                scheduleAiImpact(world, impactX, impactZ, fallTime, DMG_WEAPON_CATALINA_BOMB);
            }
            if (a.bombsLeft <= 0) {
                a.phase = 'outbound';
                a.outboundTimer = 10.0;
            }
        } else if (a.phase === 'outbound') {
            a.outboundTimer -= dt;
            if (a.outboundTimer <= 0) {
                a.attackRunFlakHits = 0;
                a.phase = 'approaching';
            }
        } else if (a.phase === 'departing') {
            a.outboundTimer -= dt;
            if (a.outboundTimer <= 0) {
                a.active = false;
                a.phase = 'inactive';
                a.respawnTimer = 24 + Math.random() * 24;
            }
        }
    }

    // Resolução de impactos agendados da IA contra submarinos dos clientes
    for (let i = 0; i < world.pendingAiImpacts.length; i++) {
        const imp = world.pendingAiImpacts[i];
        if (!imp.active) continue;
        imp.timer -= dt;
        if (imp.timer <= 0) {
            imp.active = false;
            const isSurfaceOnly =
                imp.weapon === DMG_WEAPON_CORVETTE_SHELL || imp.weapon === DMG_WEAPON_CATALINA_STRAFE;
            const maxNotifyDist =
                imp.weapon === DMG_WEAPON_CORVETTE_SHELL
                    ? AI_IMPACT_NOTIFY_CORVETTE_M
                    : imp.weapon === DMG_WEAPON_CATALINA_STRAFE
                      ? AI_IMPACT_NOTIFY_STRAFE_M
                      : AI_IMPACT_NOTIFY_BOMB_M;
            for (let s = 0; s < MULTIPLAYER_MAX_PLAYERS; s++) {
                const p = world.players[s];
                if (!p.connected || p.depthState === 2 || (p.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0) continue;
                if (isSurfaceOnly && p.depthState !== 0) continue;
                if (Math.hypot(p.x - imp.x, p.z - imp.z) <= maxNotifyDist) {
                    onStateEvent(EVT_SUB_DAMAGE, s, 0xff, imp.weapon, imp.x, imp.z);
                }
            }
        }
    }
}

export function handleHeadlessHit(world, senderSlot, kind, targetIdx, weapon, projectileId, hitX, hitZ, onStateEvent) {
    if (isDuplicateProj(senderSlot, projectileId)) return;

    if (kind === HIT_KIND_FREIGHTER) {
        const f = world.freighters[targetIdx];
        if (!f || f.stateIdx >= 2 || Math.hypot(f.x - hitX, f.z - hitZ) > AI_HIT_VALIDATE_SHIP_RADIUS_M) return;
        const dmg = weapon === 0 ? TORPEDO_DAMAGE : SHELL_88_DAMAGE;
        f.hp = Math.max(0, f.hp - dmg);
        if (f.hp <= 0) {
            f.stateIdx = 2;
            f.sinkTimer = 0;
            world.merchantsSunk++;
            syncConvoyGroups(world);
            onStateEvent(EVT_SHIP_SUNK, senderSlot, targetIdx, weapon, hitX, hitZ);
        } else {
            f.stateIdx = 1;
        }
    } else if (kind === HIT_KIND_CORVETTE) {
        const c = world.corvettes[targetIdx];
        if (!c || c.stateIdx >= 2 || Math.hypot(c.x - hitX, c.z - hitZ) > AI_HIT_VALIDATE_SHIP_RADIUS_M) return;
        const dmg = weapon === 0 ? TORPEDO_DAMAGE : SHELL_88_DAMAGE;
        c.hp = Math.max(0, c.hp - dmg);
        if (c.hp <= 0) {
            c.stateIdx = 2;
            c.sinkTimer = 0;
            if (!c.countedSunk) {
                c.countedSunk = true;
                world.corvettesSunk++;
            }
            onStateEvent(EVT_CORVETTE_SUNK, senderSlot, targetIdx, weapon, hitX, hitZ);
        } else {
            c.stateIdx = 1;
        }
    } else if (kind === HIT_KIND_CATALINA) {
        const a = world.catalinas[targetIdx];
        if (!a || !a.active || a.phase === 'crashing' || Math.hypot(a.x - hitX, a.z - hitZ) > AI_HIT_VALIDATE_CATALINA_RADIUS_M) return;
        a.flakHits++;
        a.attackRunFlakHits++;
        if (a.attackRunFlakHits >= CATALINA_HITS_TO_SUPPRESS && a.phase !== 'departing') {
            a.suppressed = true;
            a.phase = 'departing';
            a.outboundTimer = 12.0;
            a.bombsLeft = 0;
        }
        if (a.flakHits >= CATALINA_HITS_TO_SHOOT_DOWN) {
            a.phase = 'crashing';
            a.crashTimer = 0;
            a.crashSpeed = a.speed;
            a.crashVy = -1.2;
            a.crashTurnDir = Math.random() < 0.5 ? -1 : 1;
            a.bombsLeft = 0;
            a.targetSlot = -1;
            const cd =
                CATALINA_RESPAWN_MIN_SEC +
                Math.random() * (CATALINA_RESPAWN_MAX_SEC - CATALINA_RESPAWN_MIN_SEC);
            a.respawnTimer = cd;
            world.catalinaGlobalCooldownSec = cd;
            onStateEvent(EVT_CATALINA_DOWN, senderSlot, targetIdx, weapon, hitX, hitZ);
        }
    } else if (kind === HIT_KIND_SUB) {
        const victim = world.players[targetIdx];
        const attacker = world.players[senderSlot];
        if (!victim || !attacker || senderSlot === targetIdx || !victim.connected) return;
        if ((victim.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0) return;
        if (Math.hypot(victim.x - hitX, victim.z - hitZ) > FF_SUB_HIT_RADIUS_M) return;
        onStateEvent(EVT_SUB_DAMAGE, targetIdx, senderSlot, weapon, hitX, hitZ);
        if ((victim.flags & SUB_FLAG_RENEGADE) !== 0) return;
        attacker.ffPoints = Math.min(255, attacker.ffPoints + 1);
        attacker.ffResetTimerSec = 0;
        onStateEvent(EVT_FF_WARNING, senderSlot, targetIdx, attacker.ffPoints, hitX, hitZ);
        if (attacker.ffPoints >= FF_RENEGADE_THRESHOLD && (attacker.flags & SUB_FLAG_RENEGADE) === 0) {
            attacker.flags |= SUB_FLAG_RENEGADE;
            onStateEvent(EVT_RENEGADE_ON, senderSlot, 0, attacker.ffPoints, hitX, hitZ);
        }
        if (attacker.ffPoints >= FF_HUNTED_THRESHOLD && (attacker.flags & SUB_FLAG_HUNTED) === 0) {
            attacker.flags |= SUB_FLAG_HUNTED;
            onStateEvent(EVT_HUNT_ON, senderSlot, 0, attacker.ffPoints, hitX, hitZ);
        }
    }
}
