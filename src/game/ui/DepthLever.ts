import Phaser from 'phaser';
import { Submarine3D } from '../entities/Submarine3D';

interface FixedStop {
    label: string;
    meters: 0 | 15 | 50;
    trackY: number;
    color: string;
}

const FIXED_STOPS: FixedStop[] = [
    { label: '0m', meters: 0, trackY: -38, color: '#f0c05a' },
    { label: '15m', meters: 15, trackY: 0, color: '#5ce1e6' },
    { label: '50m', meters: 50, trackY: 38, color: '#6ca6ff' }
];

/**
 * Seletor Minimalista de Profundidade com 3 níveis fixos:
 * - 0m (Superfície)
 * - 15m (Periscópio)
 * - 50m (Profundo)
 */
export class DepthLever extends Phaser.GameObjects.Container {
    private static readonly PANEL_W = 68;
    private static readonly PANEL_H = 132;
    private static readonly TRACK_X = 8;
    private static readonly TRACK_HALF = 38;

    private valueM: 0 | 15 | 50 = 0;
    private isDragging = false;
    private isLockedEmergency = false;
    private block50m = false;
    private block15m = false;
    private blockCrash = false;
    private onChange?: (meters: number) => void;
    private onCrashDive?: () => void;

    private handleGraphic: Phaser.GameObjects.Graphics;
    private actualDepthGraphic: Phaser.GameObjects.Graphics;
    private readoutText: Phaser.GameObjects.Text;
    private crashBtnBg: Phaser.GameObjects.Rectangle;
    private crashIconGraphic: Phaser.GameObjects.Graphics;
    private crashBtnText: Phaser.GameObjects.Text;
    private readonly stopLabels: Phaser.GameObjects.Text[] = [];

    private onPointerMove: (pointer: Phaser.Input.Pointer) => void;
    private onPointerUp: () => void;

    constructor(
        scene: Phaser.Scene,
        x: number,
        y: number,
        onChange?: (meters: number) => void,
        onCrashDive?: () => void
    ) {
        super(scene, x, y);
        this.onChange = onChange;
        this.onCrashDive = onCrashDive;

        scene.add.existing(this);

        const blocker = scene.add
            .rectangle(0, 0, DepthLever.PANEL_W, DepthLever.PANEL_H, 0x000000, 0)
            .setInteractive();

        const bg = scene.add.graphics();
        this.drawBackground(bg);

        this.actualDepthGraphic = scene.add.graphics();

        const title = scene.add
            .text(0, -DepthLever.PANEL_H / 2 + 11, 'DEPTH', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#9db4c6'
            })
            .setOrigin(0.5);

        this.readoutText = scene.add
            .text(0, DepthLever.PANEL_H / 2 - 11, 'SUP', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#f0c05a'
            })
            .setOrigin(0.5);

        // Pílula minimalista de CRASH DIVE afastada acima do painel DEPTH
        const crashX = 3;
        const crashY = -DepthLever.PANEL_H / 2 - 28;
        this.crashBtnBg = scene.add
            .rectangle(crashX, crashY, 78, 20, 0x3b1414, 0.62)
            .setStrokeStyle(1, 0xd84c42, 0.72)
            .setInteractive({ useHandCursor: true });

        this.crashIconGraphic = scene.add.graphics();
        this.drawCrashIcon(crashX - 29, crashY);

        this.crashBtnText = scene.add
            .text(crashX + 6, crashY, 'CRASH DIVE', {
                fontFamily: 'monospace',
                fontSize: '8.5px',
                fontStyle: 'bold',
                color: '#ffaba3'
            })
            .setOrigin(0.5);

        this.crashBtnBg.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
            if (!this.isLockedEmergency && !this.blockCrash) {
                this.setValue(50, false);
                this.onCrashDive?.();
            }
        });

        this.add([
            blocker,
            bg,
            this.actualDepthGraphic,
            title,
            this.readoutText,
            this.crashBtnBg,
            this.crashIconGraphic,
            this.crashBtnText
        ]);

        // Rótulos clicáveis dos 3 níveis fixos: 0m, 15m, 50m
        for (const stop of FIXED_STOPS) {
            const lbl = scene.add
                .text(-28, stop.trackY, stop.label, {
                    fontFamily: 'monospace',
                    fontSize: '9px',
                    fontStyle: 'bold',
                    color: stop.color
                })
                .setOrigin(0, 0.5)
                .setInteractive({ useHandCursor: true });

            lbl.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
                if (!this.isLockedEmergency) {
                    this.setValue(stop.meters, true);
                }
            });
            this.stopLabels.push(lbl);
            this.add(lbl);
        }

        this.handleGraphic = scene.add.graphics();
        this.drawHandle();
        this.add(this.handleGraphic);

        const hitZone = scene.add
            .rectangle(DepthLever.TRACK_X, 0, 34, DepthLever.PANEL_H - 22, 0xffffff, 0)
            .setInteractive({ useHandCursor: true });

        hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, (pointer: Phaser.Input.Pointer) => {
            if (this.isLockedEmergency) return;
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
                if (this.isLockedEmergency) return;
                this.stepLevel(dy > 0 ? 1 : -1);
            }
        );

        this.add(hitZone);

        this.onPointerMove = (pointer: Phaser.Input.Pointer) => {
            if (!this.isDragging || this.isLockedEmergency) return;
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
        this.updateActualDepth(0, false);
    }

    public getValue(): 0 | 15 | 50 {
        return this.valueM;
    }

    public stepLevel(deltaIndex: -1 | 1): void {
        if (this.isLockedEmergency) return;
        const curIdx = FIXED_STOPS.findIndex((s) => s.meters === this.valueM);
        const nextIdx = Phaser.Math.Clamp(curIdx + deltaIndex, 0, FIXED_STOPS.length - 1);
        this.setValue(FIXED_STOPS[nextIdx].meters, true);
    }

    public setValue(meters: number, emit = true): void {
        let snapped = Submarine3D.snapToFixedDepth(meters);
        if (this.block15m && snapped > 0) {
            snapped = 0;
        } else if (this.block50m && snapped >= 50) {
            snapped = 15;
        }
        if (snapped === this.valueM) {
            return;
        }
        this.valueM = snapped;
        this.refreshVisuals();
        if (emit && this.onChange) {
            this.onChange(this.valueM);
        }
    }

    public updateActualDepth(
        actualDepthM: number,
        emergencySurfacing = false,
        block50m = false,
        block15m = false,
        blockCrash = false
    ): void {
        this.block50m = block50m;
        this.block15m = block15m;
        this.blockCrash = blockCrash;
        if (this.isLockedEmergency !== emergencySurfacing) {
            this.isLockedEmergency = emergencySurfacing;
            if (emergencySurfacing) {
                this.isDragging = false;
                this.setValue(0, false);
                this.crashBtnText.setText('EMERG');
                this.crashBtnText.x = 3;
                this.crashIconGraphic.setVisible(false);
                this.crashBtnBg.setFillStyle(0x282e36, 0.55);
            } else {
                this.crashBtnText.setText('CRASH DIVE');
                this.crashBtnText.x = 9;
                this.crashIconGraphic.setVisible(true);
                this.crashBtnBg.setFillStyle(0x3b1414, 0.62);
            }
        }

        if (!emergencySurfacing) {
            this.crashBtnBg.setAlpha(blockCrash ? 0.35 : 1);
            this.crashBtnText.setAlpha(blockCrash ? 0.4 : 1);
            this.crashIconGraphic.setAlpha(blockCrash ? 0.4 : 1);
        }
        // stopLabels: 0=0m, 1=15m, 2=50m
        if (this.stopLabels[1]) {
            this.stopLabels[1].setColor(block15m ? '#ff5e54' : '#5ce1e6').setAlpha(block15m ? 0.45 : 1);
        }
        if (this.stopLabels[2]) {
            this.stopLabels[2].setColor(block50m ? '#ff5e54' : '#6ca6ff').setAlpha(block50m ? 0.45 : 1);
        }

        const g = this.actualDepthGraphic;
        g.clear();

        const barX = DepthLever.TRACK_X + 14;
        const endY = this.actualMetersToY(actualDepthM);
        const topY = -DepthLever.TRACK_HALF;
        const fillH = Math.max(0, endY - topY);

        if (fillH > 0.5) {
            const col =
                actualDepthM <= Submarine3D.SURFACE_THRESHOLD_M
                    ? 0xf0c05a
                    : actualDepthM <= Submarine3D.DEEP_THRESHOLD_M
                      ? 0x4ddbe6
                      : 0x5596ff;
            g.fillStyle(col, 0.9);
            g.fillRect(barX - 1.5, topY, 3, fillH);
        }
    }

    private actualMetersToY(meters: number): number {
        const m = Phaser.Math.Clamp(meters, 0, 50);
        if (m <= 15) {
            return Phaser.Math.Linear(-DepthLever.TRACK_HALF, 0, m / 15);
        }
        return Phaser.Math.Linear(0, DepthLever.TRACK_HALF, (m - 15) / 35);
    }

    private updateFromPointer(pointer: Phaser.Input.Pointer): void {
        const localY = pointer.y - this.y;
        let nearest: FixedStop = FIXED_STOPS[0];
        let bestDist = Infinity;
        for (const s of FIXED_STOPS) {
            const d = Math.abs(localY - s.trackY);
            if (d < bestDist) {
                bestDist = d;
                nearest = s;
            }
        }
        this.setValue(nearest.meters, true);
    }

    private refreshVisuals(): void {
        const stop = FIXED_STOPS.find((s) => s.meters === this.valueM) ?? FIXED_STOPS[0];
        this.handleGraphic.y = stop.trackY;

        if (this.valueM === 0) {
            this.readoutText.setText('SUP');
            this.readoutText.setColor('#f0c05a');
        } else if (this.valueM === 15) {
            this.readoutText.setText('PER');
            this.readoutText.setColor('#5ce1e6');
        } else {
            this.readoutText.setText('DEEP');
            this.readoutText.setColor('#7daeff');
        }
    }

    private drawHandle(): void {
        const g = this.handleGraphic;
        g.clear();
        g.fillStyle(0x45a3d9, 0.95);
        g.lineStyle(1, 0x0b2233, 0.9);
        g.fillRoundedRect(DepthLever.TRACK_X - 10, -4.5, 20, 9, 3);
        g.strokeRoundedRect(DepthLever.TRACK_X - 10, -4.5, 20, 9, 3);
    }

    private drawCrashIcon(cx: number, cy: number): void {
        const g = this.crashIconGraphic;
        g.clear();
        g.lineStyle(1.4, 0xff9b8e, 0.95);
        for (let i = 0; i < 2; i++) {
            const oy = cy - 2.2 + i * 4.4;
            g.beginPath();
            g.moveTo(cx - 3.2, oy - 1.5);
            g.lineTo(cx, oy + 1.5);
            g.lineTo(cx + 3.2, oy - 1.5);
            g.strokePath();
        }
    }

    private drawBackground(g: Phaser.GameObjects.Graphics): void {
        const hw = DepthLever.PANEL_W / 2;
        const hh = DepthLever.PANEL_H / 2;

        g.fillStyle(0x071018, 0.42);
        g.lineStyle(0.85, 0x4b687c, 0.38);
        g.fillRoundedRect(-hw, -hh, DepthLever.PANEL_W, DepthLever.PANEL_H, 7);
        g.strokeRoundedRect(-hw, -hh, DepthLever.PANEL_W, DepthLever.PANEL_H, 7);

        const tx = DepthLever.TRACK_X;
        const th = DepthLever.TRACK_HALF;
        g.fillStyle(0x0d1a24, 0.95);
        g.fillRoundedRect(tx - 2.5, -th, 5, th * 2, 2.5);

        for (const s of FIXED_STOPS) {
            const col = s.meters === 0 ? 0xf0c05a : s.meters === 15 ? 0x5ce1e6 : 0x6ca6ff;
            g.lineStyle(1.4, col, 0.85);
            g.lineBetween(tx - 7, s.trackY, tx + 7, s.trackY);
        }

        g.fillStyle(0x0b141c, 0.9);
        g.fillRect(tx + 12.5, -th, 3, th * 2);
    }
}
