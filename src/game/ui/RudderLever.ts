import * as Phaser from 'phaser';
import { Submarine3D as Submarine } from '../entities/Submarine3D';
import { CONTROLS_CONFIG } from '../config/controlsConfig';

/**
 * Manete de Leme Minimalista (-35° BB a +35° BE) com retorno lento automático ao centro.
 */
export class RudderLever extends Phaser.GameObjects.Container {
    public static readonly PANEL_W = 210;
    public static readonly PANEL_H = 48;
    private static readonly TRACK_Y = 5;
    private static readonly TRACK_HALF_W = 86;
    private valueDeg = 0;
    private isDragging = false;
    private holdBeforeCenterSec = 0;
    private lastRoundedReadout = 999;
    private onChange?: (degrees: number) => void;

    private handleGraphic: Phaser.GameObjects.Graphics;
    private actualRudderGraphic: Phaser.GameObjects.Graphics;
    private readoutText: Phaser.GameObjects.Text;

    private onPointerMove: (pointer: Phaser.Input.Pointer) => void;
    private onPointerUp: () => void;

    constructor(
        scene: Phaser.Scene,
        x: number,
        y: number,
        onChange?: (degrees: number) => void
    ) {
        super(scene, x, y);
        this.onChange = onChange;
        scene.add.existing(this);

        const blocker = scene.add
            .rectangle(0, 0, RudderLever.PANEL_W, RudderLever.PANEL_H, 0x000000, 0)
            .setInteractive();

        const bg = scene.add.graphics();
        this.drawBackground(bg);

        this.actualRudderGraphic = scene.add.graphics();

        const title = scene.add
            .text(-RudderLever.PANEL_W / 2 + 10, -13, 'RUDDER', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#9db4c6'
            })
            .setOrigin(0, 0.5)
            .setInteractive({ useHandCursor: true });

        title.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
            this.setValue(0, true);
        });

        this.readoutText = scene.add
            .text(RudderLever.PANEL_W / 2 - 10, -13, '0°', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#f0c05a'
            })
            .setOrigin(1, 0.5);

        this.handleGraphic = scene.add.graphics();
        this.drawHandle();

        const hitZone = scene.add
            .rectangle(0, RudderLever.TRACK_Y, RudderLever.PANEL_W - 12, 28, 0xffffff, 0)
            .setInteractive({ useHandCursor: true });

        hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, (pointer: Phaser.Input.Pointer) => {
            this.isDragging = true;
            this.updateFromPointer(pointer);
        });

        hitZone.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_WHEEL,
            (
                _pointer: Phaser.Input.Pointer,
                _dx: number,
                dy: number,
                _dz: number,
                event: Phaser.Types.Input.EventData
            ) => {
                event.stopPropagation();
                this.holdBeforeCenterSec = CONTROLS_CONFIG.rudder.wheelAutoCenterPauseSec;
                this.setValue(
                    this.valueDeg +
                        (dy < 0
                            ? CONTROLS_CONFIG.rudder.wheelStepDeg
                            : -CONTROLS_CONFIG.rudder.wheelStepDeg),
                    true
                );
            }
        );

        this.add([
            blocker,
            bg,
            this.actualRudderGraphic,
            title,
            this.readoutText,
            this.handleGraphic,
            hitZone
        ]);

        this.onPointerMove = (pointer: Phaser.Input.Pointer) => {
            if (!this.isDragging) return;
            if (!pointer.isDown) {
                this.isDragging = false;
                return;
            }
            this.updateFromPointer(pointer);
        };
        this.onPointerUp = () => {
            this.isDragging = false;
        };

        scene.input.on(Phaser.Input.Events.POINTER_MOVE, this.onPointerMove);
        scene.input.on(Phaser.Input.Events.POINTER_UP, this.onPointerUp);
        scene.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onPointerUp);

        scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            scene.input.off(Phaser.Input.Events.POINTER_MOVE, this.onPointerMove);
            scene.input.off(Phaser.Input.Events.POINTER_UP, this.onPointerUp);
            scene.input.off(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onPointerUp);
        });

        this.refreshVisuals();
        this.updateActualRudderAngle(0);
    }

    public getValue(): number {
        return this.valueDeg;
    }

    public setValue(degrees: number, emit = true): void {
        const clamped = Phaser.Math.Clamp(
            degrees,
            -Submarine.MAX_RUDDER_DEG,
            Submarine.MAX_RUDDER_DEG
        );
        if (Math.abs(clamped - this.valueDeg) < 0.0001) {
            return;
        }
        this.valueDeg = clamped;
        this.refreshVisuals();
        if (emit && this.onChange) {
            this.onChange(this.valueDeg);
        }
    }

    public updateAutoCenter(dt: number, isKeyboardSteering: boolean): void {
        if (this.holdBeforeCenterSec > 0) {
            this.holdBeforeCenterSec = Math.max(0, this.holdBeforeCenterSec - dt);
        }
        if (this.isDragging || isKeyboardSteering || this.holdBeforeCenterSec > 0) {
            return;
        }
        if (Math.abs(this.valueDeg) <= CONTROLS_CONFIG.rudder.autoCenterDeadbandDeg) {
            return;
        }
        const step = CONTROLS_CONFIG.rudder.autoCenterRateDegPerSec * dt;
        if (Math.abs(this.valueDeg) <= step) {
            this.setValue(0, true);
        } else {
            this.setValue(this.valueDeg - Math.sign(this.valueDeg) * step, true);
        }
    }

    public updateActualRudderAngle(actualDeg: number): void {
        const g = this.actualRudderGraphic;
        g.clear();

        const barY = RudderLever.TRACK_Y + 12;
        const endX =
            (Phaser.Math.Clamp(actualDeg, -Submarine.MAX_RUDDER_DEG, Submarine.MAX_RUDDER_DEG) /
                Submarine.MAX_RUDDER_DEG) *
            RudderLever.TRACK_HALF_W;
        const w = Math.abs(endX);

        if (w > 0.5) {
            const color = actualDeg < 0 ? 0xd9534f : 0x4bbf73;
            g.fillStyle(color, 0.85);
            g.fillRect(Math.min(0, endX), barY - 1, w, 2.2);
        }
    }

    private updateFromPointer(pointer: Phaser.Input.Pointer): void {
        const localX = Phaser.Math.Clamp(
            pointer.x - this.x,
            -RudderLever.TRACK_HALF_W,
            RudderLever.TRACK_HALF_W
        );
        const normalizedX = localX / RudderLever.TRACK_HALF_W;
        const softenedX =
            normalizedX *
            (CONTROLS_CONFIG.rudder.dragSensitivity +
                (1 - CONTROLS_CONFIG.rudder.dragSensitivity) * Math.abs(normalizedX));
        let deg = softenedX * Submarine.MAX_RUDDER_DEG;
        if (Math.abs(deg) < CONTROLS_CONFIG.rudder.dragDeadbandDeg) {
            deg = 0;
        }
        this.setValue(deg, true);
    }

    private refreshVisuals(): void {
        this.handleGraphic.x = (this.valueDeg / Submarine.MAX_RUDDER_DEG) * RudderLever.TRACK_HALF_W;

        const rounded = Math.round(this.valueDeg);
        if (rounded === this.lastRoundedReadout) return;
        this.lastRoundedReadout = rounded;

        if (rounded === 0) {
            this.readoutText.setText('0°');
            this.readoutText.setColor('#f0c05a');
        } else if (rounded < 0) {
            this.readoutText.setText(`BB ${Math.abs(rounded)}°`);
            this.readoutText.setColor('#f07d75');
        } else {
            this.readoutText.setText(`BE ${rounded}°`);
            this.readoutText.setColor('#6ee096');
        }
    }

    private drawHandle(): void {
        const g = this.handleGraphic;
        g.clear();
        g.fillStyle(0xd8ad54, 0.95);
        g.lineStyle(1, 0x1c1508, 0.9);
        g.fillRoundedRect(-4.5, RudderLever.TRACK_Y - 9, 9, 18, 3);
        g.strokeRoundedRect(-4.5, RudderLever.TRACK_Y - 9, 9, 18, 3);
    }

    private drawBackground(g: Phaser.GameObjects.Graphics): void {
        const hw = RudderLever.PANEL_W / 2;
        const hh = RudderLever.PANEL_H / 2;

        g.fillStyle(0x071018, 0.42);
        g.lineStyle(0.85, 0x4b687c, 0.38);
        g.fillRoundedRect(-hw, -hh, RudderLever.PANEL_W, RudderLever.PANEL_H, 6);
        g.strokeRoundedRect(-hw, -hh, RudderLever.PANEL_W, RudderLever.PANEL_H, 6);

        const ty = RudderLever.TRACK_Y;
        const tw = RudderLever.TRACK_HALF_W;
        g.fillStyle(0x0d1a24, 0.95);
        g.fillRoundedRect(-tw, ty - 2.5, tw * 2, 5, 2.5);

        g.lineStyle(1.3, 0xf0c05a, 0.8);
        g.lineBetween(0, ty - 7, 0, ty + 7);
    }
}
