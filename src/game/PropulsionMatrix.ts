import type { DepthState, PropulsionMode } from './GameTypes';

/**
 * 5 estágios fixos do telégrafo de máquinas (Maschinentelegraph) alternados por W/S:
 * - ZURÜCK: Ré
 * - STOPP: Parado
 * - KF: 1/3 silencioso (Kleine Fahrt)
 * - HF: 2/3 cruzeiro (Halbe Fahrt)
 * - AK: 3/3 máxima (Äußerste Kraft)
 */
export type ThrottleStage = 'ZURUCK' | 'STOPP' | 'KF' | 'HF' | 'AK';

export const THROTTLE_STAGES: readonly ThrottleStage[] = [
    'ZURUCK',
    'STOPP',
    'KF',
    'HF',
    'AK'
] as const;

export interface ThrottleStageMeta {
    stage: ThrottleStage;
    /** Rótulo exibido na manete e no HUD */
    label: string;
    /** Subtítulo descritivo curto */
    fractionLabel: string;
}

export const THROTTLE_STAGE_META: Record<ThrottleStage, ThrottleStageMeta> = {
    ZURUCK: { stage: 'ZURUCK', label: 'ZURÜCK', fractionLabel: '' },
    STOPP: { stage: 'STOPP', label: 'STOPP', fractionLabel: '0' },
    KF: { stage: 'KF', label: 'KF', fractionLabel: '1/3' },
    HF: { stage: 'HF', label: 'HF', fractionLabel: '2/3' },
    AK: { stage: 'AK', label: 'AK', fractionLabel: '3/3' }
};

export interface StageDepthConfig {
    propulsion: PropulsionMode;
    /** Fração de Submarine3D.MAX_AHEAD_MPS (-1..+1). Em 0m vai até 1.0; em 15m até 0.50; em 50m até 0.42. */
    speedCeilingFactor: number;
    /** Taxa de bateria em %/s: positiva recarrega (0m diesel), negativa drena de forma não linear (15m/50m elétrico). */
    batteryRatePctPerSec: number;
    /** Densidade da fumaça diesel (0..1; estritamente 0 fora da superfície). */
    dieselSmoke: number;
    /** Intensidade da esteira/espuma na superfície em 0m (0..1). */
    surfaceWake: number;
    /** Gera esteira branca denunciadora do periscópio em 15m (apenas HF e AK). */
    periscopeWake: boolean;
    /** Intensidade de bolhas de cavitação nas hélices submersas (intensa em HF e AK em 50m). */
    cavitationBubbles: number;
    /** Multiplicador de raio de detecção visual pela IA (navios e Catalina). */
    aiDetectionMult: number;
    /** Largura angular do arco do Hidrofone GHG em graus (estreito em STOPP/KF, degradado em HF/AK). */
    hydrophoneArcDeg: number;
    /** Alcance acústico máximo do Hidrofone GHG em metros (máximo em STOPP/KF, curto em HF/AK). */
    hydrophoneRangeM: number;
}

/** Cores de destaque do estágio ativo no HUD conforme a propulsão */
export const PROPULSION_HUD_COLORS: Record<
    PropulsionMode,
    { hex: string; num: number; dimNum: number }
> = {
    DIESEL: { hex: '#f5b84d', num: 0xf5b84d, dimNum: 0x4a3412 },
    ELECTRIC: { hex: '#5ce1e6', num: 0x5ce1e6, dimNum: 0x103840 }
};

/**
 * Matriz centralizada de configuração por patamar de profundidade (SURFACE 0m, PERISCOPE 15m, DEEP 50m)
 * e estágio de potência (ZURÜCK, STOPP, KF, HF, AK).
 */
export const PROPULSION_MATRIX: Record<DepthState, Record<ThrottleStage, StageDepthConfig>> = {
    SURFACE: {
        ZURUCK: {
            propulsion: 'DIESEL',
            speedCeilingFactor: -0.36,
            batteryRatePctPerSec: 3.1,
            dieselSmoke: 0.22,
            surfaceWake: 0.24,
            periscopeWake: false,
            cavitationBubbles: 0,
            aiDetectionMult: 0.82,
            hydrophoneArcDeg: 28,
            hydrophoneRangeM: 2350
        },
        STOPP: {
            propulsion: 'DIESEL',
            speedCeilingFactor: 0.0,
            batteryRatePctPerSec: 3.4,
            dieselSmoke: 0.1,
            surfaceWake: 0.0,
            periscopeWake: false,
            cavitationBubbles: 0,
            aiDetectionMult: 0.72,
            hydrophoneArcDeg: 14,
            hydrophoneRangeM: 3500
        },
        KF: {
            propulsion: 'DIESEL',
            speedCeilingFactor: 0.34,
            batteryRatePctPerSec: 3.8,
            dieselSmoke: 0.38,
            surfaceWake: 0.42,
            periscopeWake: false,
            cavitationBubbles: 0,
            aiDetectionMult: 0.92,
            hydrophoneArcDeg: 18,
            hydrophoneRangeM: 3100
        },
        HF: {
            propulsion: 'DIESEL',
            speedCeilingFactor: 0.68,
            batteryRatePctPerSec: 4.2,
            dieselSmoke: 0.76,
            surfaceWake: 0.78,
            periscopeWake: false,
            cavitationBubbles: 0,
            aiDetectionMult: 1.18,
            hydrophoneArcDeg: 38,
            hydrophoneRangeM: 2150
        },
        AK: {
            propulsion: 'DIESEL',
            speedCeilingFactor: 1.0,
            batteryRatePctPerSec: 3.9,
            dieselSmoke: 1.0,
            surfaceWake: 1.0,
            periscopeWake: false,
            cavitationBubbles: 0,
            aiDetectionMult: 1.38,
            hydrophoneArcDeg: 58,
            hydrophoneRangeM: 1550
        }
    },

    PERISCOPE: {
        ZURUCK: {
            propulsion: 'ELECTRIC',
            speedCeilingFactor: -0.2,
            batteryRatePctPerSec: -0.34,
            dieselSmoke: 0,
            surfaceWake: 0,
            periscopeWake: false,
            cavitationBubbles: 0.2,
            aiDetectionMult: 0.32,
            hydrophoneArcDeg: 22,
            hydrophoneRangeM: 3450
        },
        STOPP: {
            propulsion: 'ELECTRIC',
            speedCeilingFactor: 0.0,
            batteryRatePctPerSec: -0.1,
            dieselSmoke: 0,
            surfaceWake: 0,
            periscopeWake: false,
            cavitationBubbles: 0.0,
            aiDetectionMult: 0.22,
            hydrophoneArcDeg: 10,
            hydrophoneRangeM: 4700
        },
        KF: {
            propulsion: 'ELECTRIC',
            speedCeilingFactor: 0.17,
            batteryRatePctPerSec: -0.24,
            dieselSmoke: 0,
            surfaceWake: 0,
            periscopeWake: false,
            cavitationBubbles: 0.12,
            aiDetectionMult: 0.28,
            hydrophoneArcDeg: 12,
            hydrophoneRangeM: 4350
        },
        HF: {
            propulsion: 'ELECTRIC',
            speedCeilingFactor: 0.34,
            batteryRatePctPerSec: -0.88,
            dieselSmoke: 0,
            surfaceWake: 0,
            periscopeWake: true,
            cavitationBubbles: 0.55,
            aiDetectionMult: 0.95,
            hydrophoneArcDeg: 36,
            hydrophoneRangeM: 2650
        },
        AK: {
            propulsion: 'ELECTRIC',
            speedCeilingFactor: 0.5,
            batteryRatePctPerSec: -1.6,
            dieselSmoke: 0,
            surfaceWake: 0,
            periscopeWake: true,
            cavitationBubbles: 0.9,
            aiDetectionMult: 1.25,
            hydrophoneArcDeg: 58,
            hydrophoneRangeM: 1700
        }
    },

    DEEP: {
        ZURUCK: {
            propulsion: 'ELECTRIC',
            speedCeilingFactor: -0.17,
            batteryRatePctPerSec: -0.32,
            dieselSmoke: 0,
            surfaceWake: 0,
            periscopeWake: false,
            cavitationBubbles: 0.22,
            aiDetectionMult: 0,
            hydrophoneArcDeg: 24,
            hydrophoneRangeM: 3350
        },
        STOPP: {
            propulsion: 'ELECTRIC',
            speedCeilingFactor: 0.0,
            batteryRatePctPerSec: -0.1,
            dieselSmoke: 0,
            surfaceWake: 0,
            periscopeWake: false,
            cavitationBubbles: 0.0,
            aiDetectionMult: 0,
            hydrophoneArcDeg: 9,
            hydrophoneRangeM: 5000
        },
        KF: {
            propulsion: 'ELECTRIC',
            speedCeilingFactor: 0.14,
            batteryRatePctPerSec: -0.22,
            dieselSmoke: 0,
            surfaceWake: 0,
            periscopeWake: false,
            cavitationBubbles: 0.08,
            aiDetectionMult: 0,
            hydrophoneArcDeg: 12,
            hydrophoneRangeM: 4500
        },
        HF: {
            propulsion: 'ELECTRIC',
            speedCeilingFactor: 0.28,
            batteryRatePctPerSec: -0.85,
            dieselSmoke: 0,
            surfaceWake: 0,
            periscopeWake: false,
            cavitationBubbles: 0.72,
            aiDetectionMult: 0,
            hydrophoneArcDeg: 38,
            hydrophoneRangeM: 2600
        },
        AK: {
            propulsion: 'ELECTRIC',
            speedCeilingFactor: 0.42,
            batteryRatePctPerSec: -1.6,
            dieselSmoke: 0,
            surfaceWake: 0,
            periscopeWake: false,
            cavitationBubbles: 1.0,
            aiDetectionMult: 0,
            hydrophoneArcDeg: 60,
            hydrophoneRangeM: 1650
        }
    }
};

export function getStageDepthConfig(
    depthState: DepthState,
    stage: ThrottleStage
): StageDepthConfig {
    return PROPULSION_MATRIX[depthState][stage];
}
