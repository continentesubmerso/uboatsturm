import Phaser from 'phaser';
import { ArcadeWorld3D } from '../engine3d/ArcadeWorld3D';
import { Submarine3D } from '../entities/Submarine3D';

/**
 * Controlador de câmera 3D orbital em 3ª pessoa, zoom, camera shake,
 * transição atmosférica por profundidade e órbita manual.
 */
export class OrbitCameraController {
    public static readonly SEABED_Y = -56;

    private readonly scene: Phaser.Scene;
    private readonly world3d: ArcadeWorld3D;

    private chaseYawRad = 0;
    private orbitOffsetYaw = 0;
    private camPitchRad = 0.44;
    private camDistance = 124;
    private targetCamDistance = 124;
    private shakePower = 0;

    private isOrbitDragging = false;
    private lastDragX = 0;
    private lastDragY = 0;
    private lastClickTime = 0;
    private orbitInputEnabled = true;

    private readonly handlePointerDown = (pointer: Phaser.Input.Pointer): void => {
        if (!this.orbitInputEnabled) {
            return;
        }
        if (pointer.rightButtonDown()) {
            return;
        }

        const now = this.scene.time.now;
        if (now - this.lastClickTime < 280) {
            this.orbitOffsetYaw = 0;
            this.camPitchRad = 0.44;
        }
        this.lastClickTime = now;

        this.isOrbitDragging = true;
        this.lastDragX = pointer.x;
        this.lastDragY = pointer.y;
    };

    private readonly handlePointerMove = (pointer: Phaser.Input.Pointer): void => {
        if (!this.orbitInputEnabled) {
            this.isOrbitDragging = false;
            return;
        }
        if (this.isOrbitDragging && pointer.isDown) {
            const dx = pointer.x - this.lastDragX;
            const dy = pointer.y - this.lastDragY;
            this.lastDragX = pointer.x;
            this.lastDragY = pointer.y;

            this.orbitOffsetYaw = Phaser.Math.Angle.Wrap(this.orbitOffsetYaw + dx * 0.0065);
            this.camPitchRad = Phaser.Math.Clamp(this.camPitchRad + dy * 0.005, 0.08, 1.15);
        }
    };

    private readonly handlePointerUp = (_pointer: Phaser.Input.Pointer): void => {
        if (!this.orbitInputEnabled) {
            this.isOrbitDragging = false;
            return;
        }
        this.isOrbitDragging = false;
    };

    private readonly handlePointerWheel = (
        _pointer: Phaser.Input.Pointer,
        _over: Phaser.GameObjects.GameObject[],
        _dx: number,
        dy: number
    ): void => {
        if (!this.orbitInputEnabled) {
            return;
        }
        this.targetCamDistance = Phaser.Math.Clamp(this.targetCamDistance + dy * 0.085, 20, 460);
    };

    constructor(
        scene: Phaser.Scene,
        world3d: ArcadeWorld3D,
        initialHeadingRad: number
    ) {
        this.scene = scene;
        this.world3d = world3d;
        this.chaseYawRad = initialHeadingRad;

        this.setupCameraAndAimInput();
        scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
    }

    public destroy(): void {
        const input = this.scene.input;
        input.off(Phaser.Input.Events.POINTER_DOWN, this.handlePointerDown);
        input.off(Phaser.Input.Events.POINTER_MOVE, this.handlePointerMove);
        input.off(Phaser.Input.Events.POINTER_UP, this.handlePointerUp);
        input.off(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.handlePointerUp);
        input.off(Phaser.Input.Events.POINTER_WHEEL, this.handlePointerWheel);
        this.scene.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
    }

    public addShake(amount: number): void {
        this.shakePower = Math.min(3.0, Math.max(this.shakePower, amount));
    }

    public setOrbitInputEnabled(enabled: boolean): void {
        this.orbitInputEnabled = enabled;
        if (!enabled) {
            this.isOrbitDragging = false;
        }
    }

    public update(dt: number, submarine: Submarine3D, immediate: boolean): void {
        if (immediate) {
            this.chaseYawRad = submarine.headingRad;
            this.camDistance = this.targetCamDistance;
        } else {
            const angleDiff = Phaser.Math.Angle.Wrap(submarine.headingRad - this.chaseYawRad);
            this.chaseYawRad = Phaser.Math.Angle.Wrap(
                this.chaseYawRad + angleDiff * (1 - Math.exp(-3.4 * dt))
            );
            this.camDistance = Phaser.Math.Linear(
                this.camDistance,
                this.targetCamDistance,
                1 - Math.exp(-8 * dt)
            );
        }

        if (this.shakePower > 0.001) {
            this.shakePower *= Math.exp(-5.5 * dt);
        } else {
            this.shakePower = 0;
        }

        const depthM = submarine.depthM;
        const targetPeriAtmo =
            depthM > Submarine3D.SURFACE_THRESHOLD_M && depthM <= Submarine3D.DEEP_THRESHOLD_M
                ? 1
                : 0;
        this.world3d.periscopeAtmosphere = Phaser.Math.Linear(
            this.world3d.periscopeAtmosphere,
            targetPeriAtmo,
            immediate ? 1 : 1 - Math.exp(-3.5 * dt)
        );

        const deepCameraBlend = Phaser.Math.Clamp(
            (depthM - 21.0) / (Submarine3D.DEEP_THRESHOLD_M - 21.0),
            0,
            1
        );

        const totalYaw = this.chaseYawRad + this.orbitOffsetYaw;
        const effectiveDist = Phaser.Math.Linear(
            this.camDistance,
            Math.min(this.camDistance, 68),
            deepCameraBlend
        );
        const horizDist = Math.cos(this.camPitchRad) * effectiveDist;
        const vertHeight = Math.sin(this.camPitchRad) * effectiveDist;

        const minEyeY = Phaser.Math.Linear(
            8.0,
            OrbitCameraController.SEABED_Y + 4.0,
            deepCameraBlend
        );
        const maxEyeY = Phaser.Math.Linear(380, -2.8, deepCameraBlend);
        const rawEyeY =
            submarine.y +
            Phaser.Math.Linear(3.5, 1.5, deepCameraBlend) +
            vertHeight * Phaser.Math.Linear(1.0, 0.55, deepCameraBlend);
        const eyeY = Phaser.Math.Clamp(
            rawEyeY,
            Math.min(minEyeY, maxEyeY),
            Math.max(minEyeY, maxEyeY)
        );

        const shakeX =
            this.shakePower > 0 ? Phaser.Math.FloatBetween(-1, 1) * this.shakePower : 0;
        const shakeY =
            this.shakePower > 0 ? Phaser.Math.FloatBetween(-1, 1) * this.shakePower : 0;

        const eyeX = submarine.x - Math.sin(totalYaw) * horizDist + shakeX;
        const eyeZ = submarine.z + Math.cos(totalYaw) * horizDist;

        const lookAhead = 14.0 * Math.cos(this.orbitOffsetYaw);
        const targetX = submarine.x + Math.sin(submarine.headingRad) * lookAhead;
        const targetY = submarine.y + 1.4;
        const targetZ = submarine.z - Math.cos(submarine.headingRad) * lookAhead;

        this.world3d.cameraEye.set(eyeX, eyeY + shakeY, eyeZ);
        this.world3d.cameraTarget.set(targetX, targetY, targetZ);
    }

    private setupCameraAndAimInput(): void {
        const input = this.scene.input;
        input.mouse?.disableContextMenu();
        input.on(Phaser.Input.Events.POINTER_DOWN, this.handlePointerDown);
        input.on(Phaser.Input.Events.POINTER_MOVE, this.handlePointerMove);
        input.on(Phaser.Input.Events.POINTER_UP, this.handlePointerUp);
        input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.handlePointerUp);
        input.on(Phaser.Input.Events.POINTER_WHEEL, this.handlePointerWheel);
    }
}
