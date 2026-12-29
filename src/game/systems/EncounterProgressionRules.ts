import { ATLANTIC_GEO } from '../entities/AtlanticGeography.js';
import {
    CATALINA_UNLOCK_CORVETTES_SUNK,
    CONVOY_COURSE_HEADING_RAD,
    CONVOY_EAST_EXIT_X,
    INITIAL_ENCOUNTER_COURSE_JITTER_RAD,
    INITIAL_ENCOUNTER_DIST_M,
    MIN_ENCOUNTER_SPAWN_DIST_M,
    RELIEF_WINDOW_MAX_SEC,
    RELIEF_WINDOW_MIN_SEC,
    computeConvoySizeForStage,
    computeEscortsForStage,
    computeExponentialSpawnInterval,
    computeMaxCatalinasForStage,
    computeMaxCorvettesForStage
} from '../net/sharedConstants.js';
import {
    isInsideTheaterHarborSafeZone,
    isPointOnTheaterLand,
    type TheaterConfig
} from '../world/TheaterConfig.js';

export type ProgressionPhase =
    | 'PHASE_0_OPENING'
    | 'PHASE_1_ESCORT'
    | 'PHASE_2_AERONAVAL'
    | 'PHASE_3_CLIMAX';

export type EncounterCycleState = 'PEAK' | 'RELIEF';

/** Visão leve e Zero-GC de uma âncora de jogador (0=SURFACE, 1=PERISCOPE, 2=DEEP). */
export interface AnchorLike {
    alive: boolean;
    x: number;
    z: number;
    depthState: number;
    flags: number;
}

export interface ThreatSpawnOut {
    x: number;
    z: number;
    headingRad: number;
    bearingFromTargetRad: number;
    distM: number;
}

export interface ProgressionMetricsOut {
    convoyIntervalSec: number;
    corvetteIntervalSec: number;
    convoySize: number;
    escortCount: number;
    maxCorvettes: number;
    maxCatalinas: number;
}

const TWO_PI = Math.PI * 2;

function wrapAngle(rad: number): number {
    let a = (rad + Math.PI) % TWO_PI;
    if (a < 0) a += TWO_PI;
    return a - Math.PI;
}

/**
 * Calcula a menor distância até qualquer âncora de jogador vivo (Zero-GC).
 */
export function getMinDistToAnyAnchor(
    anchors: readonly AnchorLike[],
    x: number,
    z: number
): number {
    let bestSq = Infinity;
    for (let i = 0; i < anchors.length; i++) {
        const a = anchors[i];
        if (!a.alive) continue;
        const dx = a.x - x;
        const dz = a.z - z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestSq) bestSq = dSq;
    }
    return bestSq === Infinity ? Infinity : Math.sqrt(bestSq);
}

/**
 * Valida se `(x, z)` é um ponto seguro de spawn de superfície: dentro dos limites do teatro,
 * fora de terra firme, fora da zona segura/exclusão de Lorient e além de `minDistM` (> 1300m)
 * de todos os jogadores ativos (Zero-GC).
 */
export function isSpawnPointClear(
    theater: TheaterConfig,
    anchors: readonly AnchorLike[],
    x: number,
    z: number,
    minDistM: number,
    lorientMarginM = 0
): boolean {
    if (
        x < theater.bounds.minX + 150 ||
        x > theater.bounds.maxX - 150 ||
        z < theater.bounds.minZ + 80 ||
        z > theater.bounds.maxZ - 80
    ) {
        return false;
    }
    if (
        isPointOnTheaterLand(theater, x, z, 80) ||
        isInsideTheaterHarborSafeZone(theater, x, z, lorientMarginM)
    ) {
        return false;
    }
    const ldx = x - ATLANTIC_GEO.LORIENT_DOCK_X;
    const ldz = z - ATLANTIC_GEO.LORIENT_DOCK_Z;
    const minLorientR = ATLANTIC_GEO.LORIENT_AI_SPAWN_EXCLUSION_M + lorientMarginM;
    if (ldx * ldx + ldz * ldz < minLorientR * minLorientR) {
        return false;
    }
    const reqDist = Math.max(MIN_ENCOUNTER_SPAWN_DIST_M, minDistM);
    return getMinDistToAnyAnchor(anchors, x, z) >= reqDist;
}

/**
 * Verifica se um cargueiro em rota Oeste → Leste atingiu a borda ou costa leste e deve ser reciclado.
 */
export function shouldRecycleEastboundShip(
    theater: TheaterConfig,
    x: number,
    z: number
): boolean {
    if (x >= CONVOY_EAST_EXIT_X || x > theater.bounds.maxX - 200) {
        return true;
    }
    if (x > 3400 && isPointOnTheaterLand(theater, x + 120, z, 60)) {
        return true;
    }
    return false;
}

/**
 * Amostra a formação de um comboio navegando obrigatoriamente Oeste → Leste (`+π/2`),
 * a `>= MIN_ENCOUNTER_SPAWN_DIST_M` de todos os jogadores ativos (Zero-GC).
 * Retorna o `courseHeadingRad` escolhido, ou `NaN` se não encontrar formação válida.
 */
export function sampleWestboundConvoySpawn(
    theater: TheaterConfig,
    anchors: readonly AnchorLike[],
    refX: number,
    refZ: number,
    shipCount: number,
    escortCount: number,
    longSpacingM: number,
    latSpacingM: number,
    minDistM: number,
    maxDistM: number,
    outShipX: Float64Array,
    outShipZ: Float64Array,
    outEscortX: Float64Array,
    outEscortZ: Float64Array
): number {
    const reqMinDist = Math.max(MIN_ENCOUNTER_SPAWN_DIST_M, minDistM);
    const effMaxDist = Math.max(reqMinDist + 150, maxDistM);
    const courseHeading = wrapAngle(
        CONVOY_COURSE_HEADING_RAD +
            (Math.random() * 2 - 1) * INITIAL_ENCOUNTER_COURSE_JITTER_RAD
    );
    const sinH = Math.sin(courseHeading);
    const cosH = Math.cos(courseHeading);

    // Amostra no quadrante Oeste/Noroeste/Sudoeste para que o comboio venha de Oeste → Leste
    for (let attempt = 0; attempt < 24; attempt++) {
        const brg =
            attempt < 18
                ? -Math.PI * 0.5 + (Math.random() * 2 - 1) * (Math.PI * 0.34)
                : (Math.random() * 2 - 1) * Math.PI;
        const dist = reqMinDist + Math.random() * (effMaxDist - reqMinDist);
        let sx = refX + Math.sin(brg) * dist;
        let sz = refZ - Math.cos(brg) * dist;

        let minHullDistSq = Infinity;
        for (let i = 0; i < shipCount; i++) {
            const col = shipCount >= 3 ? i % 2 : 0;
            const row = shipCount >= 3 ? Math.floor(i / 2) : i;
            const latOffset =
                shipCount >= 3 ? (col === 0 ? -latSpacingM * 0.5 : latSpacingM * 0.5) : 0;
            const px = sx - sinH * (row * longSpacingM) + cosH * latOffset;
            const pz = sz + cosH * (row * longSpacingM) + sinH * latOffset;
            outShipX[i] = px;
            outShipZ[i] = pz;
            const dSq = (px - refX) * (px - refX) + (pz - refZ) * (pz - refZ);
            if (dSq < minHullDistSq) minHullDistSq = dSq;
        }
        for (let e = 0; e < escortCount; e++) {
            const side = e === 0 ? -1 : 1;
            const ex = sx + sinH * 95 + cosH * (side * 110);
            const ez = sz - cosH * 95 + sinH * (side * 110);
            outEscortX[e] = ex;
            outEscortZ[e] = ez;
            const dSq = (ex - refX) * (ex - refX) + (ez - refZ) * (ez - refZ);
            if (dSq < minHullDistSq) minHullDistSq = dSq;
        }

        if (minHullDistSq < reqMinDist * reqMinDist) {
            const pushBack = reqMinDist - Math.sqrt(minHullDistSq) + 50;
            sx -= sinH * pushBack;
            sz += cosH * pushBack;
            for (let i = 0; i < shipCount; i++) {
                const col = shipCount >= 3 ? i % 2 : 0;
                const row = shipCount >= 3 ? Math.floor(i / 2) : i;
                const latOffset =
                    shipCount >= 3 ? (col === 0 ? -latSpacingM * 0.5 : latSpacingM * 0.5) : 0;
                outShipX[i] = sx - sinH * (row * longSpacingM) + cosH * latOffset;
                outShipZ[i] = sz + cosH * (row * longSpacingM) + sinH * latOffset;
            }
            for (let e = 0; e < escortCount; e++) {
                const side = e === 0 ? -1 : 1;
                outEscortX[e] = sx + sinH * 95 + cosH * (side * 110);
                outEscortZ[e] = sz - cosH * 95 + sinH * (side * 110);
            }
        }

        let allValid = true;
        for (let i = 0; i < shipCount; i++) {
            if (!isSpawnPointClear(theater, anchors, outShipX[i], outShipZ[i], reqMinDist)) {
                allValid = false;
                break;
            }
        }
        if (allValid) {
            for (let e = 0; e < escortCount; e++) {
                if (!isSpawnPointClear(theater, anchors, outEscortX[e], outEscortZ[e], reqMinDist)) {
                    allValid = false;
                    break;
                }
            }
        }
        if (allValid) {
            return courseHeading;
        }
    }

    return NaN;
}

/**
 * Amostra um spawn de ameaça (corveta caçadora ou Catalina) a `> 1300 m` de todos os
 * jogadores ativos e já em trajetória de rastreio apontando para o jogador alvo (Zero-GC).
 */
export function sampleHunterThreatSpawn(
    theater: TheaterConfig,
    anchors: readonly AnchorLike[],
    targetX: number,
    targetZ: number,
    minDistM: number,
    maxDistM: number,
    isAir: boolean,
    out: ThreatSpawnOut
): boolean {
    const reqMinDist = Math.max(MIN_ENCOUNTER_SPAWN_DIST_M, minDistM);
    const effMaxDist = Math.max(reqMinDist + 150, maxDistM);

    for (let attempt = 0; attempt < 24; attempt++) {
        // Prioriza setor Oeste/mar aberto nas primeiras tentativas para evitar terra em Biscaia
        const brg =
            attempt < 14
                ? -Math.PI * 0.5 + (Math.random() * 2 - 1) * (Math.PI * 0.45)
                : (Math.random() * 2 - 1) * Math.PI;
        const dist = reqMinDist + Math.random() * (effMaxDist - reqMinDist);
        const cx = targetX + Math.sin(brg) * dist;
        const cz = targetZ - Math.cos(brg) * dist;

        let valid = false;
        if (isAir) {
            valid =
                cx >= theater.bounds.minX + 80 &&
                cx <= theater.bounds.maxX - 80 &&
                cz >= theater.bounds.minZ + 80 &&
                cz <= theater.bounds.maxZ - 80 &&
                getMinDistToAnyAnchor(anchors, cx, cz) >= reqMinDist;
        } else {
            valid = isSpawnPointClear(theater, anchors, cx, cz, reqMinDist, 60);
        }

        if (valid) {
            out.x = cx;
            out.z = cz;
            out.distM = dist;
            out.bearingFromTargetRad = brg;
            out.headingRad = Math.atan2(targetX - cx, -(targetZ - cz));
            return true;
        }
    }

    return false;
}

/**
 * Preenche métricas exponenciais de progressão a partir do estágio acumulado (Zero-GC).
 */
export function computeProgressionMetrics(
    stage: number,
    out: ProgressionMetricsOut
): ProgressionMetricsOut {
    out.convoyIntervalSec = computeExponentialSpawnInterval(38, 8, 0.84, stage);
    out.corvetteIntervalSec = computeExponentialSpawnInterval(65, 12, 0.82, stage);
    out.convoySize = computeConvoySizeForStage(stage);
    out.escortCount = computeEscortsForStage(stage);
    out.maxCorvettes = computeMaxCorvettesForStage(stage);
    out.maxCatalinas = computeMaxCatalinasForStage(stage);
    return out;
}

export function sampleReliefWindowSec(): number {
    return (
        RELIEF_WINDOW_MIN_SEC +
        Math.random() * (RELIEF_WINDOW_MAX_SEC - RELIEF_WINDOW_MIN_SEC)
    );
}

export function computeEncounterPhase(
    convoysSunk: number,
    corvettesSunk: number,
    phase0Completed: boolean
): ProgressionPhase {
    if (!phase0Completed) return 'PHASE_0_OPENING';
    if (corvettesSunk < CATALINA_UNLOCK_CORVETTES_SUNK) return 'PHASE_1_ESCORT';
    if (convoysSunk + Math.floor(corvettesSunk * 0.5) < 4) return 'PHASE_2_AERONAVAL';
    return 'PHASE_3_CLIMAX';
}

export function computePhaseSpawnProfile(
    phase: ProgressionPhase,
    stage: number,
    out: ProgressionMetricsOut
): ProgressionMetricsOut {
    if (phase === 'PHASE_0_OPENING') {
        out.convoyIntervalSec = 25;
        out.corvetteIntervalSec = 65;
        out.convoySize = 2;
        out.escortCount = 0;
        out.maxCorvettes = 0;
        out.maxCatalinas = 0;
        return out;
    }
    if (phase === 'PHASE_1_ESCORT') {
        out.convoyIntervalSec = 28;
        out.corvetteIntervalSec = 55;
        out.convoySize = Math.min(3, 2 + (stage % 2));
        out.escortCount = 1;
        out.maxCorvettes = 2;
        out.maxCatalinas = 0;
        return out;
    }
    if (phase === 'PHASE_2_AERONAVAL') {
        out.convoyIntervalSec = 30;
        out.corvetteIntervalSec = 45;
        out.convoySize = Math.min(4, 3 + (stage >= 3 ? 1 : 0));
        out.escortCount = Math.min(2, 1 + (stage >= 3 ? 1 : 0));
        out.maxCorvettes = Math.min(4, computeMaxCorvettesForStage(stage));
        out.maxCatalinas = Math.max(1, computeMaxCatalinasForStage(stage));
        return out;
    }
    return computeProgressionMetrics(stage, out);
}

/**
 * Amostra o comboio inicial (Fase 0) diretamente à frente do jogador em rota de
 * interceptação Oeste -> Leste (> 1300 m) para entrar no horizonte visual em ~10-15s.
 */
export function sampleOpeningInterceptConvoy(
    theater: TheaterConfig,
    anchors: readonly AnchorLike[],
    refX: number,
    refZ: number,
    shipCount: number,
    longSpacingM: number,
    latSpacingM: number,
    outShipX: Float64Array,
    outShipZ: Float64Array,
    outEscortX: Float64Array,
    outEscortZ: Float64Array
): number {
    const reqMinDist = Math.max(MIN_ENCOUNTER_SPAWN_DIST_M, INITIAL_ENCOUNTER_DIST_M);
    const courseHeading = wrapAngle(CONVOY_COURSE_HEADING_RAD + (Math.random() * 2 - 1) * 0.05);
    const sinH = Math.sin(courseHeading);
    const cosH = Math.cos(courseHeading);

    for (let attempt = 0; attempt < 8; attempt++) {
        const brg = -Math.PI * 0.5 + (Math.random() * 2 - 1) * 0.08;
        const dist = reqMinDist + Math.random() * 60;
        let sx = refX + Math.sin(brg) * dist;
        let sz = refZ - Math.cos(brg) * dist;

        let minHullDistSq = Infinity;
        for (let i = 0; i < shipCount; i++) {
            const col = shipCount >= 3 ? i % 2 : 0;
            const row = shipCount >= 3 ? Math.floor(i / 2) : i;
            const latOffset =
                shipCount >= 3 ? (col === 0 ? -latSpacingM * 0.5 : latSpacingM * 0.5) : 0;
            const px = sx - sinH * (row * longSpacingM) + cosH * latOffset;
            const pz = sz + cosH * (row * longSpacingM) + sinH * latOffset;
            outShipX[i] = px;
            outShipZ[i] = pz;
            const dSq = (px - refX) * (px - refX) + (pz - refZ) * (pz - refZ);
            if (dSq < minHullDistSq) minHullDistSq = dSq;
        }
        if (minHullDistSq < reqMinDist * reqMinDist) {
            const pushBack = reqMinDist - Math.sqrt(minHullDistSq) + 40;
            sx -= sinH * pushBack;
            sz += cosH * pushBack;
            for (let i = 0; i < shipCount; i++) {
                const col = shipCount >= 3 ? i % 2 : 0;
                const row = shipCount >= 3 ? Math.floor(i / 2) : i;
                const latOffset =
                    shipCount >= 3 ? (col === 0 ? -latSpacingM * 0.5 : latSpacingM * 0.5) : 0;
                outShipX[i] = sx - sinH * (row * longSpacingM) + cosH * latOffset;
                outShipZ[i] = sz + cosH * (row * longSpacingM) + sinH * latOffset;
            }
        }
        let allValid = true;
        for (let i = 0; i < shipCount; i++) {
            if (!isSpawnPointClear(theater, anchors, outShipX[i], outShipZ[i], reqMinDist)) {
                allValid = false;
                break;
            }
        }
        if (allValid) return courseHeading;
    }

    return sampleWestboundConvoySpawn(
        theater,
        anchors,
        refX,
        refZ,
        shipCount,
        0,
        longSpacingM,
        latSpacingM,
        reqMinDist,
        reqMinDist + 200,
        outShipX,
        outShipZ,
        outEscortX,
        outEscortZ
    );
}
