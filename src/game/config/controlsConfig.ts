interface ControlsConfiguration {
    rudder: {
        dragSensitivity: number;
        keyRateDegPerSec: number;
        autoCenterRateDegPerSec: number;
        autoCenterDeadbandDeg: number;
        dragDeadbandDeg: number;
        wheelStepDeg: number;
        wheelAutoCenterPauseSec: number;
    };
    deckGun88: {
        keyAimRateDegPerSec: number;
        keyRangeRateMps: number;
        joystick: {
            deadzone: number;
            maxAimRateDegPerSec: number;
            maxRangeRateMps: number;
            springReturnRate: number;
        };
    };
    flak20: {
        keyAimRateDegPerSec: number;
        keyElevationRateDegPerSec: number;
        joystick: {
            deadzone: number;
            maxAimRateDegPerSec: number;
            maxElevationRateDegPerSec: number;
            springReturnRate: number;
        };
    };
}

/** Tuning for direct player controls; angles are degrees unless stated otherwise. */
export const CONTROLS_CONFIG = {
    rudder: {
        dragSensitivity: 0.6,
        keyRateDegPerSec: 22.8,
        autoCenterRateDegPerSec: 8.8,
        autoCenterDeadbandDeg: 0.001,
        dragDeadbandDeg: 1.8,
        wheelStepDeg: 2.5,
        wheelAutoCenterPauseSec: 0.35
    },
    deckGun88: {
        keyAimRateDegPerSec: 10,
        keyRangeRateMps: 110,
        joystick: {
            deadzone: 0.12,
            maxAimRateDegPerSec: 2,
            maxRangeRateMps: 240,
            springReturnRate: 8
        }
    },
    flak20: {
        keyAimRateDegPerSec: 5,
        keyElevationRateDegPerSec: 5,
        joystick: {
            deadzone: 0.1,
            maxAimRateDegPerSec: 5,
            maxElevationRateDegPerSec: 5,
            springReturnRate: 8
        }
    }
} as const satisfies ControlsConfiguration;
