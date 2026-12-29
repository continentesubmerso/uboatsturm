import * as Phaser from 'phaser';
import {
    PROPULSION_HUD_COLORS,
    THROTTLE_STAGES,
    THROTTLE_STAGE_META,
    type ThrottleStage
} from '../PropulsionMatrix';
import type { PropulsionMode } from '../GameTypes';

/**
 * Telégrafo de máquinas com 5 estágios fixos (de cima para baixo: AK, HF, KF, STOPP, ZURÜCK),
 * alternados por W (sobe) / S (desce) ou clique. O estágio ativo é destacado em âmbar (diesel, 0m)
 * ou ciano (elétrico, 15m e 50m).
 */
export class ThrottleLever extends Phaser.GameObjects.Container {
    private static readonly PANEL_W = 76;
    private static readonly ROW_H = 20;
    private static readonly PAD = 8;
    private static readonly TITLE_H = 16;

    /** Ordem visual: AK no topo, ZURÜCK embaixo */
    private static readonly DISPLAY_ORDER: ThrottleStage[] = [...THROTTLE_STAGES].reverse();

    private stage: ThrottleStage = 'KF';
    private mode: PropulsionMode = 'DIESEL';
    private blockedAK = false;
    private blockedHF = false;
    private onChange?: (stage: ThrottleStage) => void;

    private readonly bg: Phaser.GameObjects.Graphics;
    private readonly rowLabels = new Map<ThrottleStage, Phaser.GameObjects.Text>();
    private readonly rowFractions = new Map<ThrottleStage, Phaser.GameObjects.Text>();
    private readonly engineBar: Phaser.GameObjects.Graphics;

    constructor(
        scene: Phaser.Scene,
        x: number,
        y: number,
        onChange?: (stage: ThrottleStage) => void
    ) {
        super(scene, x, y);
        this.onChange = onChange;
        scene.add.existing(this);

        const rows = ThrottleLever.DISPLAY_ORDER.length;
        const h = ThrottleLever.TITLE_H + ThrottleLever.PAD * 2 + rows * ThrottleLever.ROW_H;

        const blocker = scene.add
            .rectangle(0, 0, ThrottleLever.PANEL_W, h, 0x000000, 0)
            .setInteractive();

        this.bg = scene.add.graphics();
        this.engineBar = scene.add.graphics();

        const title = scene.add
            .text(0, -h / 2 + 9, 'THROTTLE', {
                fontFamily: 'monospace',
                fontSize: '8px',
                fontStyle: 'bold',
                color: '#9db4c6'
            })
            .setOrigin(0.5);

        this.add([blocker, this.bg, this.engineBar, title]);

        ThrottleLever.DISPLAY_ORDER.forEach((stage, i) => {
            const ry = this.rowY(i);
            const meta = THROTTLE_STAGE_META[stage];

            const label = scene.add
                .text(-ThrottleLever.PANEL_W / 2 + 10, ry, meta.label, {
                    fontFamily: 'monospace',
                    fontSize: '10px',
                    fontStyle: 'bold',
                    color: '#7f95a6'
                })
                .setOrigin(0, 0.5);

            const frac = scene.add
                .text(ThrottleLever.PANEL_W / 2 - 14, ry, meta.fractionLabel, {
                    fontFamily: 'monospace',
                    fontSize: '8px',
                    color: '#5f7587'
                })
                .setOrigin(1, 0.5);

            const hit = scene.add
                .rectangle(0, ry, ThrottleLever.PANEL_W - 6, ThrottleLever.ROW_H - 1, 0xffffff, 0)
                .setInteractive({ useHandCursor: true });
            hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
                this.setStage(stage, true);
            });

            this.rowLabels.set(stage, label);
            this.rowFractions.set(stage, frac);
            this.add([label, frac, hit]);
        });

        this.refresh();
    }

    public get panelHeight(): number {
        return (
            ThrottleLever.TITLE_H +
            ThrottleLever.PAD * 2 +
            ThrottleLever.DISPLAY_ORDER.length * ThrottleLever.ROW_H
        );
    }

    public getStage(): ThrottleStage {
        return this.stage;
    }

    public setStage(stage: ThrottleStage, emit = true): void {
        if (stage === this.stage) {
            return;
        }
        this.stage = stage;
        this.refresh();
        if (emit) {
            this.onChange?.(stage);
        }
    }

    /** +1 = próximo estágio acima (rumo ao AK), -1 = abaixo (rumo ao ZURÜCK) */
    public step(delta: 1 | -1): void {
        const idx = THROTTLE_STAGES.indexOf(this.stage);
        const next = Phaser.Math.Clamp(idx + delta, 0, THROTTLE_STAGES.length - 1);
        this.setStage(THROTTLE_STAGES[next], true);
    }

    /** Atualiza a cor (âmbar = diesel, ciano = elétrico) e o indicador de potência real. */
    public updateStatus(
        mode: PropulsionMode,
        enginePower: number,
        blockedAK = false,
        blockedHF = false
    ): void {
        if (mode !== this.mode || blockedAK !== this.blockedAK || blockedHF !== this.blockedHF) {
            this.mode = mode;
            this.blockedAK = blockedAK;
            this.blockedHF = blockedHF;
            this.refresh();
        }

        const g = this.engineBar;
        g.clear();
        const h = this.panelHeight;
        const top = -h / 2 + ThrottleLever.TITLE_H + ThrottleLever.PAD;
        const span = ThrottleLever.DISPLAY_ORDER.length * ThrottleLever.ROW_H;
        const frac = Phaser.Math.Clamp((enginePower + 0.4) / 1.4, 0, 1);
        const barH = span * frac;
        g.fillStyle(PROPULSION_HUD_COLORS[this.mode].num, 0.85);
        g.fillRect(ThrottleLever.PANEL_W / 2 - 5, top + span - barH, 2.5, barH);
    }

    private rowY(displayIndex: number): number {
        const h = this.panelHeight;
        return (
            -h / 2 +
            ThrottleLever.TITLE_H +
            ThrottleLever.PAD +
            ThrottleLever.ROW_H * (displayIndex + 0.5)
        );
    }

    private refresh(): void {
        const col = PROPULSION_HUD_COLORS[this.mode];
        const g = this.bg;
        g.clear();

        const h = this.panelHeight;
        const hw = ThrottleLever.PANEL_W / 2;
        g.fillStyle(0x071018, 0.42);
        g.lineStyle(0.85, 0x4b687c, 0.38);
        g.fillRoundedRect(-hw, -h / 2, ThrottleLever.PANEL_W, h, 7);
        g.strokeRoundedRect(-hw, -h / 2, ThrottleLever.PANEL_W, h, 7);

        ThrottleLever.DISPLAY_ORDER.forEach((stage, i) => {
            const active = stage === this.stage;
            const blocked =
                (stage === 'AK' && this.blockedAK) || (stage === 'HF' && this.blockedHF);
            const ry = this.rowY(i);
            if (active) {
                g.fillStyle(col.dimNum, 0.85);
                g.lineStyle(1.2, col.num, 0.95);
                g.fillRoundedRect(-hw + 4, ry - ThrottleLever.ROW_H / 2 + 1, ThrottleLever.PANEL_W - 8, ThrottleLever.ROW_H - 2, 4);
                g.strokeRoundedRect(-hw + 4, ry - ThrottleLever.ROW_H / 2 + 1, ThrottleLever.PANEL_W - 8, ThrottleLever.ROW_H - 2, 4);
            }
            this.rowLabels
                .get(stage)
                ?.setColor(blocked ? '#ff5e54' : active ? col.hex : '#7f95a6')
                .setAlpha(blocked ? 0.55 : 1);
            this.rowFractions
                .get(stage)
                ?.setColor(blocked ? '#ff5e54' : active ? col.hex : '#5f7587')
                .setAlpha(blocked ? 0.55 : 1);
        });
    }
}
