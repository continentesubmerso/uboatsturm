import Phaser from 'phaser';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import { CONTROLS_CONFIG } from '../config/controlsConfig';
import type { GunnerCameraMode } from '../GameTypes';

export class GunCrankControl extends Phaser.GameObjects.Container {
    private readonly graphic: Phaser.GameObjects.Graphics;
    private readonly actualPointerGraphic: Phaser.GameObjects.Graphics;
    private readonly joystickHit: Phaser.GameObjects.Rectangle;
    private readonly desiredMarker: Phaser.GameObjects.Arc;
    private readonly actualMarker: Phaser.GameObjects.Arc;
    private readonly stickKnob: Phaser.GameObjects.Container;
    private readonly angleLabel: Phaser.GameObjects.Text;
    private readonly arcLabel: Phaser.GameObjects.Text;
    private readonly sceneInput: Phaser.Input.InputPlugin;
    private readonly onAimChange: (
        primaryDeg: number,
        secondaryValue: number,
        mode: GunnerCameraMode
    ) => void;

    private centerX = 0;
    private centerY = 0;
    private radius = 52;
    private stickX = 0;
    private stickY = 0;
    private joystickPointerId: number | null = null;
    private actualBearingDeg = 0;
    private desiredBearingDeg = 0;
    private secondaryValue = 210;
    private mode: GunnerCameraMode = 'GUNNER_88';
    private labelUpdateTimer = 0;
    private lastDisplayedBearing = Number.NaN;
    private lastDisplayedSecondary = Number.NaN;

    constructor(
        scene: Phaser.Scene,
        onAimChange: (
            primaryDeg: number,
            secondaryValue: number,
            mode: GunnerCameraMode
        ) => void
    ) {
        super(scene, 0, 0);
        scene.add.existing(this);
        this.setDepth(1900);
        this.onAimChange = onAimChange;
        this.sceneInput = scene.input;

        this.graphic = scene.add.graphics();
        this.actualPointerGraphic = scene.add.graphics();
        this.angleLabel = scene.add
            .text(0, 0, 'AZ +0°', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#7fe4ff'
            })
            .setOrigin(0.5);
        this.arcLabel = scene.add
            .text(0, 0, '±142°', {
                fontFamily: 'monospace',
                fontSize: '7px',
                fontStyle: 'bold',
                color: '#9ab0bd'
            })
            .setOrigin(0.5);
        this.desiredMarker = scene.add.circle(0, 0, 3.8, 0x7fe4ff, 1);
        this.actualMarker = scene.add
            .circle(0, 0, 4.6, 0xff9b26, 1)
            .setStrokeStyle(1.6, 0x050b10, 0.95);
        this.stickKnob = scene.add.container(0, 0);
        this.stickKnob.add([
            scene.add.circle(0, 0, 52 * 0.22, 0x152630, 1).setStrokeStyle(1.5, 0xb8c9d1, 0.9),
            scene.add.circle(-52 * 0.045, -52 * 0.055, 52 * 0.055, 0x7fe4ff, 0.96)
        ]);

        this.joystickHit = scene.add
            .rectangle(0, 0, this.radius * 2, this.radius * 2, 0xffffff, 0)
            .setInteractive(
                new Phaser.Geom.Circle(this.radius, this.radius, this.radius),
                Phaser.Geom.Circle.Contains
            );
        this.joystickHit.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN,
            (
                pointer: Phaser.Input.Pointer,
                _x: number,
                _y: number,
                event: Phaser.Types.Input.EventData
            ) => {
                event.stopPropagation();
                if (this.joystickPointerId !== null) return;
                this.joystickPointerId = pointer.id;
                this.updateStickFromPointer(pointer);
            }
        );

        this.add([
            this.graphic,
            this.actualPointerGraphic,
            this.desiredMarker,
            this.actualMarker,
            this.stickKnob,
            this.angleLabel,
            this.arcLabel,
            this.joystickHit
        ]);
        this.sceneInput.on(Phaser.Input.Events.POINTER_MOVE, this.handlePointerMove, this);
        this.sceneInput.on(Phaser.Input.Events.POINTER_UP, this.handlePointerUp, this);
        this.sceneInput.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.handlePointerUp, this);
        scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
        this.setVisible(false);
    }

    public override destroy(fromScene?: boolean): void {
        this.sceneInput.off(Phaser.Input.Events.POINTER_MOVE, this.handlePointerMove, this);
        this.sceneInput.off(Phaser.Input.Events.POINTER_UP, this.handlePointerUp, this);
        this.sceneInput.off(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.handlePointerUp, this);
        this.scene?.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
        super.destroy(fromScene);
    }

    public layout(width: number, height: number): void {
        this.radius = Phaser.Math.Clamp(Math.min(width * 0.16, height * 0.18), 48, 94);
        this.centerX = width - this.radius - 18;
        this.centerY = height - this.radius - 18;
        this.joystickHit
            .setSize(this.radius * 2, this.radius * 2)
            .setPosition(this.centerX, this.centerY);
        this.joystickHit.setInteractive(
            new Phaser.Geom.Circle(this.radius, this.radius, this.radius),
            Phaser.Geom.Circle.Contains
        );
        this.angleLabel.setPosition(this.centerX, this.centerY - this.radius - 11);
        this.arcLabel
            .setPosition(this.centerX, this.centerY - this.radius * 0.62)
            .setText(this.mode === 'GUNNER_20' ? '360°' : '±142°');
        this.stickKnob.setScale(this.radius / 52);
        this.drawDial();
        this.updatePositions();
        this.refreshLabels();
    }

    public update(
        actualBearingDeg: number,
        desiredBearingDeg: number,
        desiredSecondaryValue: number,
        mode: GunnerCameraMode,
        dt: number,
        visible: boolean,
        keyboardAimAxis: number,
        keyboardSecondaryAxis: number
    ): void {
        this.setVisible(visible);
        if (!visible) {
            this.joystickPointerId = null;
        }

        if (this.mode !== mode) {
            this.mode = mode;
            this.lastDisplayedBearing = Number.NaN;
            this.lastDisplayedSecondary = Number.NaN;
            this.arcLabel.setText(mode === 'GUNNER_20' ? '360°' : '±142°');
            this.drawDial();
        }
        this.actualBearingDeg = actualBearingDeg;
        if (this.joystickPointerId === null) {
            this.desiredBearingDeg = desiredBearingDeg;
            this.secondaryValue = desiredSecondaryValue;
            const spring = 1 - Math.exp(-this.getSpringReturnRate() * dt);
            this.stickX += -this.stickX * spring;
            this.stickY += -this.stickY * spring;
            if (Math.abs(this.stickX) < 0.001) this.stickX = 0;
            if (Math.abs(this.stickY) < 0.001) this.stickY = 0;
        }
        this.labelUpdateTimer += dt;
        if (this.labelUpdateTimer >= 0.1) {
            this.labelUpdateTimer %= 0.1;
            this.refreshLabels();
        }

        if (visible && dt > 0) {
            const maxAimRate =
                mode === 'GUNNER_20'
                    ? CONTROLS_CONFIG.flak20.joystick.maxAimRateDegPerSec
                    : CONTROLS_CONFIG.deckGun88.joystick.maxAimRateDegPerSec;
            const maxSecondaryRate =
                mode === 'GUNNER_20'
                    ? CONTROLS_CONFIG.flak20.joystick.maxElevationRateDegPerSec
                    : CONTROLS_CONFIG.deckGun88.joystick.maxRangeRateMps;
            const aimRate =
                (this.joystickPointerId === null ? 0 : this.stickX) *
                    maxAimRate +
                keyboardAimAxis *
                    (mode === 'GUNNER_20'
                        ? CONTROLS_CONFIG.flak20.keyAimRateDegPerSec
                        : CONTROLS_CONFIG.deckGun88.keyAimRateDegPerSec);
            const secondaryRate =
                (this.joystickPointerId === null ? 0 : this.stickY) *
                    maxSecondaryRate +
                keyboardSecondaryAxis *
                    (mode === 'GUNNER_20'
                        ? CONTROLS_CONFIG.flak20.keyElevationRateDegPerSec
                        : CONTROLS_CONFIG.deckGun88.keyRangeRateMps);
            const nextBearing =
                mode === 'GUNNER_20'
                    ? Phaser.Math.Angle.WrapDegrees(this.desiredBearingDeg + aimRate * dt)
                    : Phaser.Math.Clamp(
                          this.desiredBearingDeg + aimRate * dt,
                          -BALANCE_CONFIG.submarine.deckGun88.maxArcDeg,
                          BALANCE_CONFIG.submarine.deckGun88.maxArcDeg
                      );
            const nextSecondary =
                mode === 'GUNNER_20'
                    ? Phaser.Math.Clamp(
                          this.secondaryValue + secondaryRate * dt,
                          BALANCE_CONFIG.submarine.flak20.minElevDeg,
                          BALANCE_CONFIG.submarine.flak20.maxElevDeg
                      )
                    : Phaser.Math.Clamp(
                          this.secondaryValue + secondaryRate * dt,
                          BALANCE_CONFIG.submarine.deckGun88.minRangeM,
                          BALANCE_CONFIG.submarine.deckGun88.maxRangeM
                      );
            if (nextBearing !== this.desiredBearingDeg || nextSecondary !== this.secondaryValue) {
                this.desiredBearingDeg = nextBearing;
                this.secondaryValue = nextSecondary;
                this.onAimChange(nextBearing, nextSecondary, mode);
            }
        }

        this.updatePositions();
    }

    private readonly handlePointerMove = (pointer: Phaser.Input.Pointer): void => {
        if (pointer.id === this.joystickPointerId && pointer.isDown) {
            this.updateStickFromPointer(pointer);
            this.updatePositions();
        }
    };

    private readonly handlePointerUp = (pointer: Phaser.Input.Pointer): void => {
        if (pointer.id === this.joystickPointerId) {
            this.joystickPointerId = null;
        }
    };

    private updateStickFromPointer(pointer: Phaser.Input.Pointer): void {
        const dx = (pointer.x - this.centerX) / this.radius;
        const dy = (this.centerY - pointer.y) / this.radius;
        const magnitude = Math.sqrt(dx * dx + dy * dy);
        const deadzone =
            this.mode === 'GUNNER_20'
                ? CONTROLS_CONFIG.flak20.joystick.deadzone
                : CONTROLS_CONFIG.deckGun88.joystick.deadzone;
        if (magnitude <= deadzone) {
            this.stickX = 0;
            this.stickY = 0;
            return;
        }
        const clampedMagnitude = Math.min(1, magnitude);
        const response = (clampedMagnitude - deadzone) / (1 - deadzone);
        const curvedResponse = response * response;
        const inverseMagnitude = 1 / magnitude;
        this.stickX = dx * inverseMagnitude * curvedResponse;
        this.stickY = dy * inverseMagnitude * curvedResponse;
    }

    private drawDial(): void {
        const g = this.graphic;
        const cx = this.centerX;
        const cy = this.centerY;
        const radius = this.radius;
        const travel = radius * 0.43;

        g.clear();
        g.fillStyle(0x071018, 0.68);
        g.fillCircle(cx, cy, radius);
        g.lineStyle(1.6, 0x314a59, 0.72);
        g.strokeCircle(cx, cy, radius);
        if (this.mode === 'GUNNER_20') {
            g.lineStyle(1.5, 0x6a8290, 0.78);
            g.strokeCircle(cx, cy, radius - 3);
            g.lineStyle(1, 0x718995, 0.48);
            g.strokeCircle(cx, cy, radius * 0.72);
        } else {
            g.lineStyle(1.5, 0x6a8290, 0.78);
            g.arc(
                cx,
                cy,
                radius - 3,
                Phaser.Math.DegToRad(218),
                Phaser.Math.DegToRad(142),
                false
            );
            g.strokePath();

            const limitA = Phaser.Math.DegToRad(218);
            const limitB = Phaser.Math.DegToRad(142);
            g.lineStyle(2, 0xb7c7cf, 0.9);
            g.lineBetween(
                cx + Math.cos(limitA) * (radius - 7),
                cy + Math.sin(limitA) * (radius - 7),
                cx + Math.cos(limitA) * (radius + 1),
                cy + Math.sin(limitA) * (radius + 1)
            );
            g.lineBetween(
                cx + Math.cos(limitB) * (radius - 7),
                cy + Math.sin(limitB) * (radius - 7),
                cx + Math.cos(limitB) * (radius + 1),
                cy + Math.sin(limitB) * (radius + 1)
            );
        }

        g.lineStyle(1, 0x47606e, 0.68);
        g.lineBetween(cx - travel, cy, cx + travel, cy);
        g.lineBetween(cx, cy - travel, cx, cy + travel);
        g.fillStyle(0x8197a3, 0.92);
        g.fillTriangle(cx + travel, cy, cx + travel - 5, cy - 3, cx + travel - 5, cy + 3);
        g.fillTriangle(cx - travel, cy, cx - travel + 5, cy - 3, cx - travel + 5, cy + 3);
        g.fillTriangle(cx, cy - travel, cx - 3, cy - travel + 5, cx + 3, cy - travel + 5);
        g.fillTriangle(cx, cy + travel, cx - 3, cy + travel - 5, cx + 3, cy + travel - 5);
    }

    private updatePositions(): void {
        const cx = this.centerX;
        const cy = this.centerY;
        const radius = this.radius;
        const travel = radius * 0.43;
        const desiredAngle = Phaser.Math.DegToRad(this.desiredBearingDeg);
        const actualAngle = Phaser.Math.DegToRad(this.actualBearingDeg);
        const markerRadius = radius - 9;
        const cosActual = Math.cos(actualAngle);
        const sinActual = Math.sin(actualAngle);
        const innerR = Math.max(8, radius - 17);
        const outerR = radius - 2;
        const pg = this.actualPointerGraphic;
        pg.clear();
        pg.lineStyle(3.2, 0x050b10, 0.85);
        pg.lineBetween(
            cx + cosActual * innerR,
            cy + sinActual * innerR,
            cx + cosActual * outerR,
            cy + sinActual * outerR
        );
        pg.lineStyle(1.8, 0xff9b26, 0.98);
        pg.lineBetween(
            cx + cosActual * innerR,
            cy + sinActual * innerR,
            cx + cosActual * outerR,
            cy + sinActual * outerR
        );
        this.desiredMarker.setPosition(
            cx + Math.cos(desiredAngle) * markerRadius,
            cy + Math.sin(desiredAngle) * markerRadius
        );
        this.actualMarker.setPosition(
            cx + cosActual * markerRadius,
            cy + sinActual * markerRadius
        );
        this.stickKnob.setPosition(cx + this.stickX * travel, cy - this.stickY * travel);
    }

    private refreshLabels(): void {
        const displayedBearing = Math.round(this.desiredBearingDeg);
        const displayedSecondary = Math.round(this.secondaryValue);
        if (
            displayedBearing !== this.lastDisplayedBearing ||
            displayedSecondary !== this.lastDisplayedSecondary
        ) {
            const sign = displayedBearing > 0 ? '+' : '';
            this.angleLabel.setText(
                this.mode === 'GUNNER_20'
                    ? `AZ ${sign}${displayedBearing}° · ELV ${displayedSecondary}°`
                    : `AZ ${sign}${displayedBearing}°`
            );
            this.lastDisplayedBearing = displayedBearing;
            this.lastDisplayedSecondary = displayedSecondary;
        }
    }

    private getSpringReturnRate(): number {
        return this.mode === 'GUNNER_20'
            ? CONTROLS_CONFIG.flak20.joystick.springReturnRate
            : CONTROLS_CONFIG.deckGun88.joystick.springReturnRate;
    }
}
