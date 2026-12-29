import Phaser from 'phaser';
import { Submarine3D } from '../entities/Submarine3D';
import type { PatrolScoreSnapshot, SubmarineTelemetry3D } from '../GameTypes';

const MESSAGE_OPACITY = [1, 0.78, 0.56, 0.36, 0.22] as const;

export class StatusPanels extends Phaser.GameObjects.Container {
    private static readonly PILL_W = 154;
    private static readonly PILL_H = 50;
    private static readonly MESSAGE_COUNT = 5;
    private static readonly TOAST_HOLD_SEC = 3.8;
    private static readonly TOAST_FADE_SEC = 1.2;
    private static readonly TOAST_TOTAL_SEC = StatusPanels.TOAST_HOLD_SEC + StatusPanels.TOAST_FADE_SEC;

    private readonly headerText: Phaser.GameObjects.Text;
    private readonly messageTexts: Phaser.GameObjects.Text[] = [];
    private readonly messageLines: string[] = new Array(StatusPanels.MESSAGE_COUNT).fill('');
    private readonly messageColors: string[] = new Array(StatusPanels.MESSAGE_COUNT).fill('#d8e8f4');
    private readonly messageAges: number[] = new Array(StatusPanels.MESSAGE_COUNT).fill(Infinity);

    private readonly rightGraphic: Phaser.GameObjects.Graphics;
    private readonly fuelText: Phaser.GameObjects.Text;
    private readonly propBatText: Phaser.GameObjects.Text;
    private pulseTimer = 0;
    private zoneHighlightTimer = 0;
    private lastHeader = '';
    private lastFuelPct = -1;
    private lastFuelAlert = false;
    private lastBatteryPct = Number.NaN;
    private lastBatteryMode = '';
    private lastBatteryFlow = '';

    constructor(scene: Phaser.Scene, screenWidth: number) {
        super(scene, 0, 0);
        scene.add.existing(this);
        this.setDepth(1901);

        const textShadow = {
            offsetX: 1,
            offsetY: 1,
            color: '#03080d',
            blur: 2,
            stroke: false,
            fill: true
        };

        this.headerText = scene.add
            .text(screenWidth * 0.5, 62, '', {
                fontFamily: 'monospace',
                fontSize: '8px',
                fontStyle: 'bold',
                color: '#bfd4e3',
                shadow: textShadow
            })
            .setOrigin(0.5, 0.5)
            .setAlpha(0.62);

        for (let i = 0; i < StatusPanels.MESSAGE_COUNT; i++) {
            this.messageTexts.push(
                scene.add
                    .text(14, 14 + i * 14, '', {
                        fontFamily: 'monospace',
                        fontSize: '8.5px',
                        fontStyle: 'bold',
                        color: '#d8e8f4',
                        shadow: textShadow
                    })
                    .setOrigin(0, 0.5)
                    .setVisible(false)
            );
        }

        const rx = screenWidth - StatusPanels.PILL_W - 10;
        this.rightGraphic = scene.add.graphics();
        this.fuelText = scene.add
            .text(rx + 8, 16, 'Diesel 100%', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#f5b84d'
            })
            .setOrigin(0, 0.5);
        this.propBatText = scene.add
            .text(rx + 8, 36, 'Battery 100%', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#88e8a8'
            })
            .setOrigin(0, 0.5);
        this.add([
            this.headerText,
            ...this.messageTexts,
            this.rightGraphic,
            this.fuelText,
            this.propBatText
        ]);
        this.layout(screenWidth);
    }

    public layout(screenWidth: number): void {
        const rx = screenWidth - StatusPanels.PILL_W - 10;
        this.headerText.setPosition(screenWidth * 0.5, 62);
        this.fuelText.setPosition(rx + 8, 16);
        this.propBatText.setPosition(rx + 8, 36);
    }

    public pushCrewMessage(line: string, color: string): void {
        for (let i = StatusPanels.MESSAGE_COUNT - 1; i > 0; i--) {
            this.messageLines[i] = this.messageLines[i - 1];
            this.messageColors[i] = this.messageColors[i - 1];
            this.messageAges[i] = this.messageAges[i - 1];
        }
        this.messageLines[0] = line;
        this.messageColors[0] = color;
        this.messageAges[0] = 0;

        for (let i = 0; i < StatusPanels.MESSAGE_COUNT; i++) {
            const text = this.messageTexts[i];
            text.setText(this.messageLines[i]);
            text.setColor(this.messageColors[i]);
            if (this.messageAges[i] >= StatusPanels.TOAST_TOTAL_SEC || this.messageLines[i].length === 0) {
                text.setAlpha(0);
                text.setVisible(false);
            } else {
                const fade = Phaser.Math.Clamp(
                    (StatusPanels.TOAST_TOTAL_SEC - this.messageAges[i]) / StatusPanels.TOAST_FADE_SEC,
                    0,
                    1
                );
                const alpha = MESSAGE_OPACITY[i] * fade;
                text.setAlpha(alpha);
                text.setVisible(alpha > 0.005);
            }
        }
    }

    public updateStatus(
        t: SubmarineTelemetry3D,
        _shipsSunk: number,
        _tonnage: number,
        screenWidth: number,
        dt: number,
        zoneLabel: string,
        _score?: PatrolScoreSnapshot
    ): void {
        this.pulseTimer += dt * 6;
        const pulse = 0.5 + 0.5 * Math.sin(this.pulseTimer);
        this.updateMessageAges(dt);
        this.updateHeader(zoneLabel, screenWidth, dt);

        const rx = screenWidth - StatusPanels.PILL_W - 10;
        this.fuelText.x = rx + 8;
        this.propBatText.x = rx + 8;
        const rg = this.rightGraphic;
        rg.clear();
        const fuelPct = t.damage.fuelPct;
        const fuelAlert = t.damage.hasFuelLeak || fuelPct <= 25;
        const isAlert = t.emergencySurfacing || t.batteryPct <= 20 || fuelPct <= 10 || fuelAlert;
        const batBorder =
            t.emergencySurfacing || t.batteryPct <= 20 || fuelPct <= 10 ? 0xff4d4d : 0x4b687c;
        rg.fillStyle(0x071018, 0.38);
        rg.lineStyle(0.85, batBorder, isAlert ? 0.65 : 0.34);
        rg.fillRoundedRect(rx, 8, StatusPanels.PILL_W, StatusPanels.PILL_H, 6);
        rg.strokeRoundedRect(rx, 8, StatusPanels.PILL_W, StatusPanels.PILL_H, 6);

        const barW = StatusPanels.PILL_W - 12;

        // Barra de Diesel (%) acima da bateria
        const fuelRatio = Phaser.Math.Clamp(fuelPct / 100, 0, 1);
        rg.fillStyle(0x0d1b26, 0.58);
        rg.fillRect(rx + 6, 24, barW, 3);
        let fuelCol = 0xf5b84d;
        if (fuelPct <= 10) {
            fuelCol = pulse > 0.5 ? 0xff4747 : 0xb82828;
        } else if (fuelAlert) {
            fuelCol = pulse > 0.5 ? 0xffad42 : 0xd97324;
        }
        if (fuelRatio > 0.005) {
            rg.fillStyle(fuelCol, fuelAlert ? 0.95 : 0.82);
            rg.fillRect(rx + 6, 24, barW * fuelRatio, 3);
        }

        const fuelIntPct = Math.round(Phaser.Math.Clamp(fuelPct, 0, 100));
        if (fuelIntPct !== this.lastFuelPct || fuelAlert !== this.lastFuelAlert) {
            this.fuelText.setText(`Diesel ${fuelIntPct}%`);
            this.fuelText.setColor(
                fuelPct <= 10 ? '#ff6b61' : fuelAlert ? '#ffad42' : '#f5b84d'
            );
            this.lastFuelPct = fuelIntPct;
            this.lastFuelAlert = fuelAlert;
        }

        // Barra de Bateria
        const batRatio = Phaser.Math.Clamp(t.batteryPct / 100, 0, 1);
        rg.fillStyle(0x0d1b26, 0.58);
        rg.fillRect(rx + 6, 44, barW, 3);

        let batCol = 0x48c774;
        if (t.batteryPct <= 20) {
            batCol = pulse > 0.5 ? 0xff4747 : 0xb82828;
        } else if (t.batteryNetRate < -0.9) {
            batCol = 0xf09b3e;
        } else if (t.batteryNetRate < -0.05) {
            batCol = 0x45c4e6;
        }
        if (batRatio > 0.005) {
            rg.fillStyle(batCol, t.batteryPct <= 20 ? 0.95 : 0.82);
            rg.fillRect(rx + 6, 44, barW * batRatio, 3);
        }
        const minX = rx + 6 + (barW * Submarine3D.MIN_EMERGENCY_RECHARGE_PCT) / 100;
        rg.fillStyle(0xff8a7a, 0.65);
        rg.fillRect(minX, 43, 1, 5);

        const propTag = t.propulsionMode === 'DIESEL' ? 'DSL' : 'ELC';
        const flowArrow = t.batteryNetRate > 0.05 ? '▲' : t.batteryNetRate < -0.05 ? '▼' : '';
        const batteryPct = Math.round(t.batteryPct);
        if (
            batteryPct !== this.lastBatteryPct ||
            propTag !== this.lastBatteryMode ||
            flowArrow !== this.lastBatteryFlow
        ) {
            const batteryLabel = `Battery ${batteryPct}%${flowArrow}`;
            this.propBatText.setText(batteryLabel);
            this.propBatText.setColor(
                t.batteryPct <= 20
                    ? '#ff7070'
                    : t.propulsionMode === 'DIESEL'
                      ? '#8ef0a8'
                      : '#7fe4ff'
            );
            this.lastBatteryPct = batteryPct;
            this.lastBatteryMode = propTag;
            this.lastBatteryFlow = flowArrow;
        }
    }

    private updateHeader(zoneLabel: string, screenWidth: number, dt: number): void {
        this.headerText.x = screenWidth * 0.5;
        if (zoneLabel !== this.lastHeader) {
            this.lastHeader = zoneLabel;
            this.headerText.setText(zoneLabel);
            this.zoneHighlightTimer = 3.5;
        }
        if (this.zoneHighlightTimer > 0) {
            this.zoneHighlightTimer = Math.max(0, this.zoneHighlightTimer - dt);
            const t = Phaser.Math.Clamp(this.zoneHighlightTimer / 1.2, 0, 1);
            this.headerText.setAlpha(0.62 + 0.3 * t);
        } else {
            this.headerText.setAlpha(0.62);
        }
    }

    private updateMessageAges(dt: number): void {
        for (let i = 0; i < StatusPanels.MESSAGE_COUNT; i++) {
            if (this.messageAges[i] === Infinity) continue;
            this.messageAges[i] += dt;
            if (this.messageAges[i] >= StatusPanels.TOAST_TOTAL_SEC) {
                this.messageAges[i] = Infinity;
                const text = this.messageTexts[i];
                text.setAlpha(0);
                text.setVisible(false);
                continue;
            }
            const fade = Phaser.Math.Clamp(
                (StatusPanels.TOAST_TOTAL_SEC - this.messageAges[i]) / StatusPanels.TOAST_FADE_SEC,
                0,
                1
            );
            const alpha = MESSAGE_OPACITY[i] * fade;
            const text = this.messageTexts[i];
            text.setAlpha(alpha);
            if (alpha <= 0.005) text.setVisible(false);
        }
    }
}
