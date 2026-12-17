import Phaser from 'phaser';
import { Submarine3D } from '../entities/Submarine3D';
import type { PatrolScoreSnapshot, SubmarineTelemetry3D } from '../GameTypes';

const MESSAGE_OPACITY = [1, 0.74, 0.52, 0.34, 0.2] as const;

export class StatusPanels extends Phaser.GameObjects.Container {
    private static readonly PILL_W = 154;
    private static readonly PILL_H = 48;
    private static readonly DIESEL_CAPACITY_LITERS = 114000;
    private static readonly HEADER_W = 236;
    private static readonly HEADER_H = 22;
    private static readonly MESSAGE_COUNT = 5;

    private readonly headerGraphic: Phaser.GameObjects.Graphics;
    private readonly headerText: Phaser.GameObjects.Text;
    private readonly messageGraphic: Phaser.GameObjects.Graphics;
    private readonly messageTexts: Phaser.GameObjects.Text[] = [];
    private readonly messageLines: string[] = new Array(StatusPanels.MESSAGE_COUNT).fill('');
    private readonly messageColors: string[] = new Array(StatusPanels.MESSAGE_COUNT).fill('#d8e8f4');
    private readonly messageAges: number[] = new Array(StatusPanels.MESSAGE_COUNT).fill(Infinity);

    private readonly rightGraphic: Phaser.GameObjects.Graphics;
    private readonly fuelText: Phaser.GameObjects.Text;
    private readonly propBatText: Phaser.GameObjects.Text;
    private pulseTimer = 0;
    private lastHeader = '';
    private lastFuelLiters = -1;
    private lastFuelAlert = false;
    private lastBatteryPct = Number.NaN;
    private lastBatteryMode = '';
    private lastBatteryFlow = '';

    constructor(scene: Phaser.Scene, screenWidth: number) {
        super(scene, 0, 0);
        scene.add.existing(this);
        this.setDepth(1901);

        this.headerGraphic = scene.add.graphics();
        this.headerText = scene.add
            .text(20, 23, '', {
                fontFamily: 'monospace',
                fontSize: '8px',
                fontStyle: 'bold',
                color: '#c8dbe8'
            })
            .setOrigin(0, 0.5);

        this.messageGraphic = scene.add.graphics();
        for (let i = 0; i < StatusPanels.MESSAGE_COUNT; i++) {
            this.messageTexts.push(
                scene.add
                    .text(20, 45 + i * 14, '', {
                        fontFamily: 'monospace',
                        fontSize: '8px',
                        fontStyle: 'bold',
                        color: '#d8e8f4'
                    })
                    .setOrigin(0, 0.5)
                    .setVisible(false)
            );
        }

        const rx = screenWidth - StatusPanels.PILL_W - 10;
        this.rightGraphic = scene.add.graphics();
        this.fuelText = scene.add
            .text(rx + 8, 16, 'Diesel 114.0kL', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#f5b84d'
            })
            .setOrigin(0, 0.5);
        this.propBatText = scene.add
            .text(rx + 8, 35, 'Bateria 100%', {
                fontFamily: 'monospace',
                fontSize: '9.5px',
                fontStyle: 'bold',
                color: '#88e8a8'
            })
            .setOrigin(0, 0.5);
        this.add([
            this.headerGraphic,
            this.headerText,
            this.messageGraphic,
            ...this.messageTexts,
            this.rightGraphic,
            this.fuelText,
            this.propBatText
        ]);
        this.drawStaticPanels();
        this.layout(screenWidth);
    }

    public layout(screenWidth: number): void {
        const rx = screenWidth - StatusPanels.PILL_W - 10;
        this.fuelText.setPosition(rx + 8, 16);
        this.propBatText.setPosition(rx + 8, 35);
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
            const fade = Phaser.Math.Clamp((120 - this.messageAges[i]) / 3, 0, 1);
            const alpha = MESSAGE_OPACITY[i] * fade;
            text.setAlpha(alpha);
            text.setVisible(this.messageLines[i].length > 0 && alpha > 0);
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
        this.updateHeader(zoneLabel, t);

        const rx = screenWidth - StatusPanels.PILL_W - 10;
        this.fuelText.x = rx + 8;
        this.propBatText.x = rx + 8;
        const rg = this.rightGraphic;
        rg.clear();
        const fuelPct = t.damage.fuelPct;
        const fuelAlert = t.damage.hasFuelLeak || fuelPct <= 25;
        const batBorder =
            t.emergencySurfacing || t.batteryPct <= 20 || fuelPct <= 10 ? 0xff4d4d : 0x3b5060;
        rg.fillStyle(0x071018, 0.56);
        rg.lineStyle(1, batBorder, 0.52);
        rg.fillRoundedRect(rx, 8, StatusPanels.PILL_W, StatusPanels.PILL_H, 6);
        rg.strokeRoundedRect(rx, 8, StatusPanels.PILL_W, StatusPanels.PILL_H, 6);

        const barW = StatusPanels.PILL_W - 12;

        // Barra de Diesel (em litros) acima da bateria
        const fuelRatio = Phaser.Math.Clamp(fuelPct / 100, 0, 1);
        rg.fillStyle(0x0d1b26, 0.85);
        rg.fillRect(rx + 6, 23, barW, 3);
        let fuelCol = 0xf5b84d;
        if (fuelPct <= 10) {
            fuelCol = pulse > 0.5 ? 0xff4747 : 0xb82828;
        } else if (fuelAlert) {
            fuelCol = pulse > 0.5 ? 0xffad42 : 0xd97324;
        }
        if (fuelRatio > 0.005) {
            rg.fillStyle(fuelCol, 0.95);
            rg.fillRect(rx + 6, 23, barW * fuelRatio, 3);
        }

        const fuelLiters = Math.round((fuelPct / 100) * StatusPanels.DIESEL_CAPACITY_LITERS);
        if (fuelLiters !== this.lastFuelLiters || fuelAlert !== this.lastFuelAlert) {
            const kL = (fuelLiters / 1000).toFixed(1);
            this.fuelText.setText(`Diesel ${kL}kL`);
            this.fuelText.setColor(
                fuelPct <= 10 ? '#ff6b61' : fuelAlert ? '#ffad42' : '#f5b84d'
            );
            this.lastFuelLiters = fuelLiters;
            this.lastFuelAlert = fuelAlert;
        }

        // Barra de Bateria
        const batRatio = Phaser.Math.Clamp(t.batteryPct / 100, 0, 1);
        rg.fillStyle(0x0d1b26, 0.85);
        rg.fillRect(rx + 6, 43, barW, 3);

        let batCol = 0x48c774;
        if (t.batteryPct <= 20) {
            batCol = pulse > 0.5 ? 0xff4747 : 0xb82828;
        } else if (t.batteryNetRate < -0.9) {
            batCol = 0xf09b3e;
        } else if (t.batteryNetRate < -0.05) {
            batCol = 0x45c4e6;
        }
        if (batRatio > 0.005) {
            rg.fillStyle(batCol, 0.95);
            rg.fillRect(rx + 6, 43, barW * batRatio, 3);
        }
        const minX = rx + 6 + (barW * Submarine3D.MIN_EMERGENCY_RECHARGE_PCT) / 100;
        rg.fillStyle(0xff8a7a, 0.75);
        rg.fillRect(minX, 42, 1, 5);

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

    private updateHeader(zoneLabel: string, _t: SubmarineTelemetry3D): void {
        if (zoneLabel !== this.lastHeader) {
            this.lastHeader = zoneLabel;
            this.headerText.setText(this.lastHeader);
            this.headerText.setColor('#c8dbe8');
        }
    }

    private updateMessageAges(dt: number): void {
        for (let i = 0; i < StatusPanels.MESSAGE_COUNT; i++) {
            if (this.messageAges[i] === Infinity) continue;
            this.messageAges[i] += dt;
            const fade = Phaser.Math.Clamp((120 - this.messageAges[i]) / 3, 0, 1);
            const alpha = MESSAGE_OPACITY[i] * fade;
            const text = this.messageTexts[i];
            text.setAlpha(alpha);
            if (alpha <= 0) text.setVisible(false);
        }
    }

    private drawStaticPanels(): void {
        this.headerGraphic.fillStyle(0x071018, 0.72);
        this.headerGraphic.lineStyle(1, 0x3b5060, 0.62);
        this.headerGraphic.fillRoundedRect(
            12,
            12,
            StatusPanels.HEADER_W,
            StatusPanels.HEADER_H,
            5
        );
        this.headerGraphic.strokeRoundedRect(
            12,
            12,
            StatusPanels.HEADER_W,
            StatusPanels.HEADER_H,
            5
        );

        this.messageGraphic.fillStyle(0x071018, 0.58);
        this.messageGraphic.lineStyle(1, 0x3b5060, 0.52);
        this.messageGraphic.fillRoundedRect(12, 38, StatusPanels.HEADER_W, 84, 5);
        this.messageGraphic.strokeRoundedRect(12, 38, StatusPanels.HEADER_W, 84, 5);
    }
}
