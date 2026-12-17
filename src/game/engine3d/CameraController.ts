import Phaser from 'phaser';
import { ArcadeWorld3D } from './ArcadeWorld3D';
import { Submarine3D } from '../entities/Submarine3D';
import type { DepthState, GunnerCameraMode } from '../GameTypes';
import { CAMERA_CONFIG } from '../config/cameraConfig';
import type { CameraThreatKind } from '../config/cameraConfig';
import { OrbitCameraController } from '../systems/OrbitCameraController';

export class CameraController {
    public static readonly SEABED_Y = OrbitCameraController.SEABED_Y;

    public mode: GunnerCameraMode = 'ORBIT_3P';
    public gunnerBlend = 0;
    private gunnerOpticMode: Exclude<GunnerCameraMode, 'ORBIT_3P'> = 'GUNNER_88';

    private readonly world: ArcadeWorld3D;
    private readonly atmosphereController: OrbitCameraController;
    private readonly cameraEye = new Phaser.Math.Vector3();
    private readonly cameraTarget = new Phaser.Math.Vector3();
    private readonly gunnerEye = new Phaser.Math.Vector3();
    private readonly gunnerTarget = new Phaser.Math.Vector3();
    private readonly threatCooldownIds = new Array<string>(
        CAMERA_CONFIG.threatFocus.cooldownSlots
    ).fill('');
    private readonly threatCooldownUntilSec = new Array<number>(
        CAMERA_CONFIG.threatFocus.cooldownSlots
    ).fill(0);

    private transitionStartBlend = 0;
    private transitionTargetBlend = 0;
    private transitionElapsed: number = CAMERA_CONFIG.gunner88.transitionSec;
    private transitionDuration: number = CAMERA_CONFIG.gunner88.transitionSec;
    private gunnerFovDeg: number = CAMERA_CONFIG.gunner88.fovAtNearRangeDeg;
    private lastHeadingRad: number;
    private cameraYawRad: number;
    private turnLagRad = 0;
    private recenterElapsedSec = 0;

    private depthState: DepthState = 'SURFACE';
    private depthTransitionElapsed: number = CAMERA_CONFIG.depthTransitionSec;
    private fromDistanceM: number = CAMERA_CONFIG.depths.SURFACE.distanceM;
    private fromElevationRad: number = Phaser.Math.DegToRad(
        CAMERA_CONFIG.depths.SURFACE.elevationDeg
    );
    private fromTargetHeightM: number = CAMERA_CONFIG.depths.SURFACE.targetHeightM;
    private fromFovDeg: number = CAMERA_CONFIG.depths.SURFACE.fovDeg;
    private fromNearClipM: number = CAMERA_CONFIG.depths.SURFACE.nearClipM;
    private fromMaxTurnLagRad: number = Phaser.Math.DegToRad(
        CAMERA_CONFIG.depths.SURFACE.maxTurnLagDeg
    );
    private distanceM: number = CAMERA_CONFIG.depths.SURFACE.distanceM;
    private elevationRad: number = Phaser.Math.DegToRad(
        CAMERA_CONFIG.depths.SURFACE.elevationDeg
    );
    private targetHeightM: number = CAMERA_CONFIG.depths.SURFACE.targetHeightM;
    private fovDeg: number = CAMERA_CONFIG.depths.SURFACE.fovDeg;
    private nearClipM: number = CAMERA_CONFIG.depths.SURFACE.nearClipM;
    private maxTurnLagRad: number = Phaser.Math.DegToRad(
        CAMERA_CONFIG.depths.SURFACE.maxTurnLagDeg
    );

    private introActive = true;
    private introTransitioning = false;
    private introHoldElapsedSec = 0;
    private introTransitionElapsedSec = 0;
    private introBlend = 1;

    private requestedThreatId = '';
    private requestedThreatKind: CameraThreatKind = 'CORVETTE';
    private requestedThreatBearingRad = 0;
    private observedThreatId = '';
    private cancelledThreatId = '';
    private activeThreatId = '';
    private activeThreatKind: CameraThreatKind = 'CORVETTE';
    private activeThreatBearingRad = 0;
    private threatFocusActive = false;
    private threatFocusExiting = false;
    private threatFocusElapsedSec = 0;
    private threatFocusBlend = 0;
    private threatExitStartBlend = 0;
    private threatExitElapsedSec = 0;
    private threatExitDurationSec: number = CAMERA_CONFIG.threatFocus.exitSec;
    private cameraElapsedSec = 0;
    private globalThreatCooldownUntilSec = 0;

    private shakeRemainingSec = 0;
    private shakeStrength = 0;
    private shakePhase = 0;

    constructor(scene: Phaser.Scene, world: ArcadeWorld3D, initialHeadingRad: number) {
        this.world = world;
        this.atmosphereController = new OrbitCameraController(
            scene,
            world,
            initialHeadingRad
        );
        this.atmosphereController.setOrbitInputEnabled(false);
        this.lastHeadingRad = initialHeadingRad;
        this.cameraYawRad =
            initialHeadingRad +
            Math.PI +
            Phaser.Math.DegToRad(CAMERA_CONFIG.intro.azimuthOffsetDeg);
    }

    public get isGunnerMode(): boolean {
        return this.mode !== 'ORBIT_3P';
    }

    public addShake(amount: number): void {
        this.shakeRemainingSec = Math.max(
            this.shakeRemainingSec,
            CAMERA_CONFIG.shake.durationSec
        );
        this.shakeStrength = Math.max(this.shakeStrength, amount);
    }

    public notifyPlayerInput(): void {
        if (CAMERA_CONFIG.intro.skipOnPlayerInput) {
            this.beginIntroTransition();
        }
    }

    public cancelThreatFocus(): void {
        if (this.threatFocusActive || (this.threatFocusBlend > 0 && !this.threatFocusExiting)) {
            this.cancelledThreatId = this.activeThreatId;
            this.threatFocusActive = false;
            this.threatFocusExiting = true;
            this.threatExitStartBlend = this.threatFocusBlend;
            this.threatExitElapsedSec = 0;
            this.threatExitDurationSec = CAMERA_CONFIG.threatFocus.exitSec;
        }
    }

    public setThreatCandidate(
        kind: CameraThreatKind | null,
        id: string,
        bearingDeg: number
    ): void {
        this.requestedThreatId = id;
        if (kind) {
            this.requestedThreatKind = kind;
            this.requestedThreatBearingRad = Phaser.Math.DegToRad(bearingDeg);
        }
    }

    public setMode(mode: GunnerCameraMode, emergencyExit = false): void {
        if (mode === this.mode) {
            return;
        }

        const previousMode = this.mode;
        if (mode !== 'ORBIT_3P') {
            this.notifyPlayerInput();
            this.cancelThreatFocus();
            this.gunnerOpticMode = mode;
        }
        this.mode = mode;
        this.transitionStartBlend = this.gunnerBlend;
        this.transitionTargetBlend = mode === 'ORBIT_3P' ? 0 : 1;
        const targetCameraConfig =
            mode === 'GUNNER_20' ? CAMERA_CONFIG.gunner20 : CAMERA_CONFIG.gunner88;
        const currentCameraConfig =
            previousMode === 'GUNNER_20' ? CAMERA_CONFIG.gunner20 : CAMERA_CONFIG.gunner88;
        this.transitionDuration = emergencyExit
            ? currentCameraConfig.emergencyExitSec
            : targetCameraConfig.transitionSec;
        this.transitionElapsed = 0;
    }

    public update(
        dt: number,
        submarine: Submarine3D,
        immediate: boolean,
        gunnerElevationRad = 0,
        gunRangeM: number = CAMERA_CONFIG.gunner88.defaultRangeM,
        depthState: DepthState = 'SURFACE',
        rudderAngleDeg = 0
    ): void {
        const frameDt = Math.max(0, dt);
        // Keep the existing depth atmosphere/fog updates while the dynamic director owns the pose.
        this.atmosphereController.update(frameDt, submarine, immediate);
        this.cameraElapsedSec += frameDt;
        this.updateDepthFraming(depthState, frameDt, immediate);
        this.updateIntro(frameDt);
        this.updateTurnLag(frameDt, submarine.headingRad, rudderAngleDeg);
        this.processThreatCandidate();
        this.updateThreatFocus(frameDt);

        if (depthState === 'DEEP' || this.isGunnerMode) {
            this.cancelThreatFocus();
        }

        const rearYaw = submarine.headingRad + Math.PI + this.turnLagRad;
        const introOffsetRad =
            Phaser.Math.DegToRad(CAMERA_CONFIG.intro.azimuthOffsetDeg) * this.introBlend;
        let targetYaw = rearYaw + introOffsetRad;
        if (this.threatFocusBlend > 0) {
            const threatCameraYaw = this.activeThreatBearingRad + Math.PI;
            const threatYawDelta = wrapRadians(threatCameraYaw - rearYaw);
            targetYaw +=
                threatYawDelta *
                CAMERA_CONFIG.threatFocus.cameraYawFraction *
                this.threatFocusBlend;
        }
        targetYaw = wrapRadians(targetYaw);

        if (immediate) {
            this.cameraYawRad = targetYaw;
        } else {
            const yawBlend = 1 - Math.exp(-CAMERA_CONFIG.yawResponse * frameDt);
            this.cameraYawRad = wrapRadians(
                this.cameraYawRad + wrapRadians(targetYaw - this.cameraYawRad) * yawBlend
            );
        }

        const distanceM = Phaser.Math.Linear(
            this.distanceM,
            CAMERA_CONFIG.intro.distanceM,
            this.introBlend
        );
        const elevationRad = Phaser.Math.Linear(
            this.elevationRad,
            Phaser.Math.DegToRad(CAMERA_CONFIG.intro.elevationDeg),
            this.introBlend
        );
        const targetHeightM = Phaser.Math.Linear(
            this.targetHeightM,
            CAMERA_CONFIG.intro.targetHeightM,
            this.introBlend
        );
        const horizontalDistance = distanceM;
        const eyeX = submarine.x + Math.sin(this.cameraYawRad) * horizontalDistance;
        const eyeZ = submarine.z - Math.cos(this.cameraYawRad) * horizontalDistance;
        const eyeY = submarine.y + targetHeightM + Math.tan(elevationRad) * horizontalDistance;
        this.cameraEye.set(eyeX, eyeY, eyeZ);

        const threatBlend = this.threatFocusBlend;
        let targetX = submarine.x;
        let targetY = submarine.y + targetHeightM;
        let targetZ = submarine.z;
        if (threatBlend > 0) {
            const side = Math.sign(Math.sin(this.activeThreatBearingRad - rearYaw)) || 1;
            const lateralOffset =
                CAMERA_CONFIG.threatFocus.lateralOffsetM * threatBlend * side;
            this.cameraEye.x += Math.cos(this.cameraYawRad) * lateralOffset;
            this.cameraEye.z += Math.sin(this.cameraYawRad) * lateralOffset;

            targetX +=
                Math.sin(this.activeThreatBearingRad) *
                CAMERA_CONFIG.threatFocus.focusDistanceM *
                threatBlend;
            targetZ -=
                Math.cos(this.activeThreatBearingRad) *
                CAMERA_CONFIG.threatFocus.focusDistanceM *
                threatBlend;
            const targetHeightOffset =
                this.activeThreatKind === 'CATALINA'
                    ? CAMERA_CONFIG.threatFocus.catalinaTargetHeightM
                    : CAMERA_CONFIG.threatFocus.corvetteTargetHeightM;
            targetY += targetHeightOffset * threatBlend;
        }
        this.cameraTarget.set(targetX, targetY, targetZ);
        this.applyShake(frameDt);

        if (immediate) {
            this.gunnerBlend = this.transitionTargetBlend;
            this.transitionElapsed = this.transitionDuration;
        } else if (this.transitionElapsed < this.transitionDuration) {
            this.transitionElapsed = Math.min(
                this.transitionDuration,
                this.transitionElapsed + frameDt
            );
            const t = Phaser.Math.Clamp(this.transitionElapsed / this.transitionDuration, 0, 1);
            const eased = smoothstep(t);
            this.gunnerBlend = Phaser.Math.Linear(
                this.transitionStartBlend,
                this.transitionTargetBlend,
                eased
            );
        }

        let targetGunnerFov: number;
        let gunnerNearClip: number;
        let gunnerHideThreshold: number;
        const opticMode =
            this.mode === 'ORBIT_3P' ? this.gunnerOpticMode : this.mode;
        if (opticMode === 'GUNNER_20') {
            submarine.getFlakOpticPose(this.gunnerEye, this.gunnerTarget);
            this.gunnerEye.y += CAMERA_CONFIG.gunner20.eyeHeightOffsetM;
            this.gunnerTarget.y += CAMERA_CONFIG.gunner20.eyeHeightOffsetM;
            targetGunnerFov = CAMERA_CONFIG.gunner20.fovDeg;
            gunnerNearClip = CAMERA_CONFIG.gunner20.nearClipM;
            gunnerHideThreshold = CAMERA_CONFIG.gunner20.pointerHideBlendThreshold;
        } else {
            submarine.getDeckGunOpticPose(this.gunnerEye, this.gunnerTarget);
            this.gunnerEye.y += CAMERA_CONFIG.gunner88.eyeHeightOffsetM;
            const gunnerBearing = Math.atan2(
                this.gunnerTarget.x - this.gunnerEye.x,
                -(this.gunnerTarget.z - this.gunnerEye.z)
            );
            const pitch = Phaser.Math.Clamp(
                Phaser.Math.DegToRad(CAMERA_CONFIG.gunner88.basePitchDeg) +
                    gunnerElevationRad * CAMERA_CONFIG.gunner88.elevationPitchScale,
                Phaser.Math.DegToRad(CAMERA_CONFIG.gunner88.minPitchDeg),
                Phaser.Math.DegToRad(CAMERA_CONFIG.gunner88.maxPitchDeg)
            );
            const lookDistance = CAMERA_CONFIG.gunner88.lookDistanceM;
            const horizontalLookDistance = Math.cos(pitch) * lookDistance;
            this.gunnerTarget.set(
                this.gunnerEye.x + Math.sin(gunnerBearing) * horizontalLookDistance,
                this.gunnerEye.y + Math.sin(pitch) * lookDistance,
                this.gunnerEye.z - Math.cos(gunnerBearing) * horizontalLookDistance
            );

            const rangeBlend = Phaser.Math.Clamp(
                (gunRangeM - CAMERA_CONFIG.gunner88.fovNearRangeM) /
                    (CAMERA_CONFIG.gunner88.fovFarRangeM -
                        CAMERA_CONFIG.gunner88.fovNearRangeM),
                0,
                1
            );
            targetGunnerFov = Phaser.Math.Linear(
                CAMERA_CONFIG.gunner88.fovAtNearRangeDeg,
                CAMERA_CONFIG.gunner88.fovAtFarRangeDeg,
                rangeBlend
            );
            gunnerNearClip = CAMERA_CONFIG.gunner88.nearClipM;
            gunnerHideThreshold = CAMERA_CONFIG.gunner88.pointerHideBlendThreshold;
        }
        this.gunnerFovDeg = Phaser.Math.Linear(
            this.gunnerFovDeg,
            targetGunnerFov,
            1 -
                Math.exp(
                    -(opticMode === 'GUNNER_20'
                        ? CAMERA_CONFIG.gunner20.fovResponse
                        : CAMERA_CONFIG.gunner88.fovResponse) * frameDt
                )
        );

        const blend = this.gunnerBlend;
        this.world.cameraEye.set(
            Phaser.Math.Linear(this.cameraEye.x, this.gunnerEye.x, blend),
            Phaser.Math.Linear(this.cameraEye.y, this.gunnerEye.y, blend),
            Phaser.Math.Linear(this.cameraEye.z, this.gunnerEye.z, blend)
        );
        this.world.cameraTarget.set(
            Phaser.Math.Linear(this.cameraTarget.x, this.gunnerTarget.x, blend),
            Phaser.Math.Linear(this.cameraTarget.y, this.gunnerTarget.y, blend),
            Phaser.Math.Linear(this.cameraTarget.z, this.gunnerTarget.z, blend)
        );
        const introFov = Phaser.Math.Linear(this.fovDeg, CAMERA_CONFIG.intro.fovDeg, this.introBlend);
        this.world.fovDeg = Phaser.Math.Linear(introFov, this.gunnerFovDeg, blend);
        this.world.near = Phaser.Math.Linear(
            this.nearClipM,
            gunnerNearClip,
            blend
        );
        submarine.setGunnerPointerVisible(
            opticMode !== 'GUNNER_88' ||
                blend <= CAMERA_CONFIG.gunner88.pointerHideBlendThreshold
        );
        submarine.setFlakGunnerVisible(
            opticMode !== 'GUNNER_20' ||
                blend <= gunnerHideThreshold
        );
    }

    private updateDepthFraming(
        depthState: DepthState,
        dt: number,
        immediate: boolean
    ): void {
        if (depthState !== this.depthState) {
            this.depthState = depthState;
            this.depthTransitionElapsed = 0;
            this.fromDistanceM = this.distanceM;
            this.fromElevationRad = this.elevationRad;
            this.fromTargetHeightM = this.targetHeightM;
            this.fromFovDeg = this.fovDeg;
            this.fromNearClipM = this.nearClipM;
            this.fromMaxTurnLagRad = this.maxTurnLagRad;
        }

        if (immediate) {
            this.depthTransitionElapsed = CAMERA_CONFIG.depthTransitionSec;
        } else {
            this.depthTransitionElapsed = Math.min(
                CAMERA_CONFIG.depthTransitionSec,
                this.depthTransitionElapsed + dt
            );
        }
        const target = CAMERA_CONFIG.depths[depthState];
        const t = Phaser.Math.Clamp(
            this.depthTransitionElapsed / CAMERA_CONFIG.depthTransitionSec,
            0,
            1
        );
        const eased = smoothstep(t);
        this.distanceM = Phaser.Math.Linear(this.fromDistanceM, target.distanceM, eased);
        this.elevationRad = Phaser.Math.Linear(
            this.fromElevationRad,
            Phaser.Math.DegToRad(target.elevationDeg),
            eased
        );
        this.targetHeightM = Phaser.Math.Linear(
            this.fromTargetHeightM,
            target.targetHeightM,
            eased
        );
        this.fovDeg = Phaser.Math.Linear(this.fromFovDeg, target.fovDeg, eased);
        this.nearClipM = Phaser.Math.Linear(this.fromNearClipM, target.nearClipM, eased);
        this.maxTurnLagRad = Phaser.Math.Linear(
            this.fromMaxTurnLagRad,
            Phaser.Math.DegToRad(target.maxTurnLagDeg),
            eased
        );
    }

    private updateIntro(dt: number): void {
        if (!this.introActive) {
            this.introBlend = 0;
            return;
        }
        if (!this.introTransitioning) {
            this.introHoldElapsedSec += dt;
            if (this.introHoldElapsedSec >= CAMERA_CONFIG.intro.holdSec) {
                this.beginIntroTransition();
            }
        }
        if (this.introTransitioning) {
            this.introTransitionElapsedSec = Math.min(
                CAMERA_CONFIG.intro.transitionSec,
                this.introTransitionElapsedSec + dt
            );
            const progress = Phaser.Math.Clamp(
                this.introTransitionElapsedSec / CAMERA_CONFIG.intro.transitionSec,
                0,
                1
            );
            this.introBlend = 1 - smoothstep(progress);
            if (progress >= 1) {
                this.introActive = false;
                this.introTransitioning = false;
                this.introBlend = 0;
            }
        }
    }

    private beginIntroTransition(): void {
        if (!this.introActive || this.introTransitioning) {
            return;
        }
        this.introTransitioning = true;
        this.introTransitionElapsedSec = 0;
    }

    private updateTurnLag(dt: number, headingRad: number, rudderAngleDeg: number): void {
        const headingDelta = wrapRadians(headingRad - this.lastHeadingRad);
        this.lastHeadingRad = headingRad;
        const turnRateDegPerSec =
            dt > 0 ? Math.abs(Phaser.Math.RadToDeg(headingDelta)) / dt : 0;
        const activelyTurning =
            Math.abs(rudderAngleDeg) > CAMERA_CONFIG.turnLag.rudderNeutralDeg ||
            turnRateDegPerSec > CAMERA_CONFIG.turnLag.settledRateDegPerSec;

        if (activelyTurning) {
            this.recenterElapsedSec = 0;
            this.turnLagRad = Phaser.Math.Clamp(
                this.turnLagRad - headingDelta,
                -this.maxTurnLagRad,
                this.maxTurnLagRad
            );
            return;
        }

        this.recenterElapsedSec += dt;
        if (this.recenterElapsedSec >= CAMERA_CONFIG.turnLag.recenterDelaySec) {
            const recenterStep =
                Phaser.Math.DegToRad(CAMERA_CONFIG.turnLag.recenterSpeedDegPerSec) * dt;
            this.turnLagRad = approachZero(this.turnLagRad, recenterStep);
        }
        if (Math.abs(this.turnLagRad) > this.maxTurnLagRad) {
            this.turnLagRad = approachZero(
                this.turnLagRad,
                Phaser.Math.DegToRad(CAMERA_CONFIG.turnLag.recenterSpeedDegPerSec) * dt
            );
        }
    }

    private processThreatCandidate(): void {
        const id = this.requestedThreatId;
        if (!id) {
            this.observedThreatId = '';
            this.cancelledThreatId = '';
            return;
        }
        if (id === this.observedThreatId) {
            if (id === this.activeThreatId) {
                this.activeThreatBearingRad = this.requestedThreatBearingRad;
            }
            return;
        }
        this.observedThreatId = id;
        if (this.cancelledThreatId && id !== this.cancelledThreatId) {
            this.cancelledThreatId = '';
        }
        if (
            id === this.cancelledThreatId ||
            this.isGunnerMode ||
            this.depthState === 'DEEP' ||
            this.cameraElapsedSec < this.globalThreatCooldownUntilSec
        ) {
            return;
        }

        let cooldownSlot = -1;
        let emptySlot = -1;
        let oldestSlot = 0;
        let oldestCooldown = Number.POSITIVE_INFINITY;
        for (let i = 0; i < this.threatCooldownIds.length; i++) {
            const trackedId = this.threatCooldownIds[i];
            if (trackedId === id) {
                cooldownSlot = i;
                break;
            }
            if (!trackedId && emptySlot < 0) {
                emptySlot = i;
            }
            if (this.threatCooldownUntilSec[i] < oldestCooldown) {
                oldestCooldown = this.threatCooldownUntilSec[i];
                oldestSlot = i;
            }
        }
        if (
            cooldownSlot >= 0 &&
            this.cameraElapsedSec < this.threatCooldownUntilSec[cooldownSlot]
        ) {
            return;
        }

        cooldownSlot = cooldownSlot >= 0 ? cooldownSlot : emptySlot >= 0 ? emptySlot : oldestSlot;
        this.threatCooldownIds[cooldownSlot] = id;
        this.threatCooldownUntilSec[cooldownSlot] =
            this.cameraElapsedSec + CAMERA_CONFIG.threatFocus.entityCooldownSec;
        this.globalThreatCooldownUntilSec =
            this.cameraElapsedSec + CAMERA_CONFIG.threatFocus.globalCooldownSec;
        this.activeThreatId = id;
        this.activeThreatKind = this.requestedThreatKind;
        this.activeThreatBearingRad = this.requestedThreatBearingRad;
        this.threatFocusActive = true;
        this.threatFocusExiting = false;
        this.threatFocusElapsedSec = 0;
        this.threatFocusBlend = 0;
    }

    private updateThreatFocus(dt: number): void {
        if (this.threatFocusActive) {
            this.threatFocusElapsedSec += dt;
            const remaining =
                CAMERA_CONFIG.threatFocus.durationSec - this.threatFocusElapsedSec;
            if (this.threatFocusElapsedSec < CAMERA_CONFIG.threatFocus.enterSec) {
                this.threatFocusBlend = smoothstep(
                    this.threatFocusElapsedSec / CAMERA_CONFIG.threatFocus.enterSec
                );
            } else if (remaining < CAMERA_CONFIG.threatFocus.exitSec) {
                this.threatFocusBlend = smoothstep(
                    Phaser.Math.Clamp(
                        remaining / CAMERA_CONFIG.threatFocus.exitSec,
                        0,
                        1
                    )
                );
            } else {
                this.threatFocusBlend = 1;
            }
            if (this.threatFocusElapsedSec >= CAMERA_CONFIG.threatFocus.durationSec) {
                this.threatFocusActive = false;
                this.threatFocusExiting = false;
                this.threatFocusBlend = 0;
            }
        } else if (this.threatFocusExiting) {
            this.threatExitElapsedSec += dt;
            const progress = Phaser.Math.Clamp(
                this.threatExitElapsedSec / this.threatExitDurationSec,
                0,
                1
            );
            this.threatFocusBlend =
                this.threatExitStartBlend * (1 - smoothstep(progress));
            if (progress >= 1) {
                this.threatFocusExiting = false;
                this.threatFocusBlend = 0;
            }
        }
    }

    private applyShake(dt: number): void {
        if (this.shakeRemainingSec <= 0) {
            this.shakeStrength = 0;
            return;
        }
        this.shakeRemainingSec = Math.max(0, this.shakeRemainingSec - dt);
        const decay = this.shakeRemainingSec / CAMERA_CONFIG.shake.durationSec;
        const amplitude = this.shakeStrength * decay * CAMERA_CONFIG.shake.displacementM;
        this.shakePhase += dt * CAMERA_CONFIG.shake.frequency;
        this.cameraEye.x += Math.sin(this.shakePhase) * amplitude;
        this.cameraEye.y += Math.cos(this.shakePhase) * amplitude;
        if (this.shakeRemainingSec <= 0) {
            this.shakeStrength = 0;
        }
    }
}

function smoothstep(value: number): number {
    return value * value * (3 - 2 * value);
}

function wrapRadians(value: number): number {
    return Math.atan2(Math.sin(value), Math.cos(value));
}

function approachZero(value: number, amount: number): number {
    if (Math.abs(value) <= amount) {
        return 0;
    }
    return value - Math.sign(value) * amount;
}
