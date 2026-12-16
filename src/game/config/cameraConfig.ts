import type { DepthState } from '../GameTypes';

export type CameraThreatKind = 'CATALINA' | 'CORVETTE';

export interface DepthCameraSettings {
    /** Horizontal distance from the submarine to the camera. */
    distanceM: number;
    /** Camera elevation above the target point. */
    elevationDeg: number;
    /** Target height above the submarine origin. */
    targetHeightM: number;
    /** Third-person field of view. */
    fovDeg: number;
    /** Near clipping plane. */
    nearClipM: number;
    /** Maximum camera lag behind the submarine heading. */
    maxTurnLagDeg: number;
}

interface CameraConfiguration {
    /** Time used to interpolate camera framing between depth states. */
    depthTransitionSec: number;
    /** Exponential response rate for camera yaw. */
    yawResponse: number;
    depths: Record<DepthState, DepthCameraSettings>;
    intro: {
        /** Azimuth from the normal stern-facing camera position. */
        azimuthOffsetDeg: number;
        elevationDeg: number;
        distanceM: number;
        targetHeightM: number;
        fovDeg: number;
        holdSec: number;
        transitionSec: number;
        skipOnPlayerInput: boolean;
    };
    turnLag: {
        /** Rudder command below which a turn is considered neutral. */
        rudderNeutralDeg: number;
        /** Heading rate below which the turn is considered settled. */
        settledRateDegPerSec: number;
        recenterDelaySec: number;
        recenterSpeedDegPerSec: number;
    };
    threatFocus: {
        durationSec: number;
        enterSec: number;
        exitSec: number;
        globalCooldownSec: number;
        entityCooldownSec: number;
        /** Number of entity cooldowns retained without allocating during updates. */
        cooldownSlots: number;
        /** Fraction of the bearing to the threat used to move the camera around the hull. */
        cameraYawFraction: number;
        lateralOffsetM: number;
        focusDistanceM: number;
        catalinaTargetHeightM: number;
        corvetteTargetHeightM: number;
    };
    gunner88: {
        transitionSec: number;
        emergencyExitSec: number;
        lookDistanceM: number;
        eyeHeightOffsetM: number;
        basePitchDeg: number;
        elevationPitchScale: number;
        minPitchDeg: number;
        maxPitchDeg: number;
        fovNearRangeM: number;
        fovFarRangeM: number;
        fovAtNearRangeDeg: number;
        fovAtFarRangeDeg: number;
        fovResponse: number;
        nearClipM: number;
        defaultRangeM: number;
        pointerHideBlendThreshold: number;
    };
    gunner20: {
        transitionSec: number;
        emergencyExitSec: number;
        lookDistanceM: number;
        eyeHeightOffsetM: number;
        fovDeg: number;
        fovResponse: number;
        nearClipM: number;
        pointerHideBlendThreshold: number;
    };
    shake: {
        durationSec: number;
        frequency: number;
        displacementM: number;
    };
}

/**
 * Camera tuning for the dynamic third-person director and 88 Cam.
 * Distances are world metres; angles are degrees unless a field says otherwise.
 */
export const CAMERA_CONFIG = {
    depthTransitionSec: 0.85,
    yawResponse: 8,
    depths: {
        SURFACE: {
            distanceM: 20,
            elevationDeg: 11,
            targetHeightM: 2.8,
            fovDeg: 58,
            nearClipM: 0.75,
            maxTurnLagDeg: 40
        },
        PERISCOPE: {
            distanceM: 24,
            elevationDeg: 13,
            targetHeightM: 3.2,
            fovDeg: 56,
            nearClipM: 0.75,
            maxTurnLagDeg: 13
        },
        DEEP: {
            distanceM: 72,
            elevationDeg: 19,
            targetHeightM: 3.4,
            fovDeg: 66,
            nearClipM: 0.5,
            maxTurnLagDeg: 22
        }
    },
    intro: {
        azimuthOffsetDeg: 135,
        elevationDeg: 17,
        distanceM: 24,
        targetHeightM: 2.8,
        fovDeg: 56,
        holdSec: 3.5,
        transitionSec: 1.8,
        skipOnPlayerInput: true
    },
    turnLag: {
        rudderNeutralDeg: 2.5,
        settledRateDegPerSec: 1.5,
        recenterDelaySec: 1.3,
        recenterSpeedDegPerSec: 52
    },
    threatFocus: {
        durationSec: 3,
        enterSec: 0.4,
        exitSec: 0.55,
        globalCooldownSec: 8,
        entityCooldownSec: 24,
        cooldownSlots: 4,
        cameraYawFraction: 0.34,
        lateralOffsetM: 7,
        focusDistanceM: 38,
        catalinaTargetHeightM: 18,
        corvetteTargetHeightM: 1.5
    },
    gunner88: {
        transitionSec: 0.5,
        emergencyExitSec: 0.25,
        lookDistanceM: 120,
        eyeHeightOffsetM: 0.5,
        basePitchDeg: -0.5,
        elevationPitchScale: 0.4,
        minPitchDeg: -1,
        maxPitchDeg: 4,
        fovNearRangeM: 400,
        fovFarRangeM: 720,
        fovAtNearRangeDeg: 36,
        fovAtFarRangeDeg: 26,
        fovResponse: 5,
        nearClipM: 0.25,
        defaultRangeM: 210,
        pointerHideBlendThreshold: 0.65
    },
    gunner20: {
        transitionSec: 0.45,
        emergencyExitSec: 0.22,
        lookDistanceM: 140,
        eyeHeightOffsetM: 1.0,
        fovDeg: 46,
        fovResponse: 5.5,
        nearClipM: 0.18,
        pointerHideBlendThreshold: 0.65
    },
    shake: {
        durationSec: 0.34,
        frequency: 19,
        displacementM: 0.32
    }
} as const satisfies CameraConfiguration;
