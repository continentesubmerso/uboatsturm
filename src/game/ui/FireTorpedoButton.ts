import Phaser from 'phaser';
import type { TorpedoTubeStatus } from '../GameTypes';

/**
 * Botão Minimalista de Torpedo [ESPAÇO] com 4 barras discretas dos tubos de proa.
 */
export class FireTorpedoButton extends Phaser.GameObjects.Container {
    private static readonly PANEL_W = 86;
    private static readonly PANEL_H = 48;

    private onFire?: () => void;
    private bgGraphic: Phaser.GameObjects.Graphics;
    private buttonLabel: Phaser.GameObjects.Text;
    private keyHint: Phaser.GameObjects.Text;
    private readonly hitArea: Phaser.GameObjects.Rectangle;
    private panelWidth = FireTorpedoButton.PANEL_W;
    private panelHeight = FireTorpedoButton.PANEL_H;

    private isHovered = false;
    private canFire = true;
    private allowedByDepth = true;
    private hasSolution = false;
    private tubes: number[] = [1, 1, 1, 1];
    private operationalTubes = 4;
    private totalRemaining = 14;
    private flashTimer = 0;

    constructor(scene: Phaser.Scene, x: number, y: number, onFire?: () => void) {
        super(scene, x, y);
        this.onFire = onFire;
        scene.add.existing(this);

        this.bgGraphic = scene.add.graphics();

        this.buttonLabel = scene.add
            .text(0, -this.panelHeight * 0.24, 'TORPEDO', {
                fontFamily: 'monospace',
                fontSize: '11.5px',
                fontStyle: 'bold',
                color: '#fff0e6'
            })
            .setOrigin(0.5);

        this.keyHint = scene.add
            .text(0, this.panelHeight * 0.04, '×14', {
                fontFamily: 'monospace',
                fontSize: '9px',
                color: '#9db4c6'
            })
            .setOrigin(0.5);

        this.hitArea = scene.add
            .rectangle(0, 0, this.panelWidth, this.panelHeight, 0xffffff, 0)
            .setInteractive({ useHandCursor: true });

        this.hitArea.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
            this.isHovered = true;
            this.redraw();
        });
        this.hitArea.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
            this.isHovered = false;
            this.redraw();
        });
        this.hitArea.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
            this.triggerFire();
            this.redraw();
        });

        this.add([this.bgGraphic, this.buttonLabel, this.keyHint, this.hitArea]);
        this.redraw();
    }

    public setPanelDimensions(width: number, height: number): void {
        if (width === this.panelWidth && height === this.panelHeight) return;
        this.panelWidth = width;
        this.panelHeight = height;
        this.hitArea.setSize(width, height);
        const inputHitArea = this.hitArea.input?.hitArea;
        if (inputHitArea instanceof Phaser.Geom.Rectangle) {
            inputHitArea.setSize(width, height);
        }
        this.buttonLabel.setPosition(0, -height * 0.24);
        this.keyHint.setPosition(0, height * 0.04);
        this.redraw();
    }

    public triggerFire(): void {
        if (!this.canFire || !this.allowedByDepth) return;
        this.flashTimer = 0.14;
        this.onFire?.();
    }

    public updateStatus(tubeStatus: TorpedoTubeStatus, hasSolution: boolean, dt: number): void {
        if (this.flashTimer > 0) {
            this.flashTimer = Math.max(0, this.flashTimer - dt);
        }
        this.canFire = tubeStatus.canFire;
        this.allowedByDepth = tubeStatus.allowedByDepth;
        this.hasSolution = hasSolution;
        this.tubes = tubeStatus.tubes;
        this.operationalTubes = tubeStatus.operationalTubes;
        this.totalRemaining = tubeStatus.totalRemaining;

        if (this.totalRemaining <= 0) {
            this.keyHint.setText('SEM TORP.');
            this.keyHint.setColor('#ff8a80');
        } else {
            this.keyHint.setText(`×${this.totalRemaining}`);
            this.keyHint.setColor(this.totalRemaining <= 3 ? '#ffd27a' : '#9db4c6');
        }

        this.buttonLabel.setAlpha(this.allowedByDepth && this.totalRemaining > 0 ? 1 : 0.4);
        this.buttonLabel.setColor(hasSolution && this.canFire ? '#7dff9f' : '#fff0e6');
        this.keyHint.setAlpha(this.allowedByDepth ? 0.85 : 0.35);
        this.redraw();
    }

    private redraw(): void {
        const g = this.bgGraphic;
        g.clear();
        const w = this.panelWidth;
        const h = this.panelHeight;
        const hw = w / 2;
        const hh = h / 2;

        let fill = 0x071018;
        let stroke = 0x3b5060;
        let fillAlpha = 0.56;
        if (this.flashTimer > 0) {
            fill = 0xe86c2c;
            stroke = 0xfff0c2;
            fillAlpha = 0.85;
        } else if (this.allowedByDepth && this.canFire) {
            fill = this.isHovered ? 0x451a18 : 0x2e1210;
            stroke = this.hasSolution ? 0x6dff9e : 0xd9604e;
            fillAlpha = 0.7;
        }

        g.fillStyle(fill, fillAlpha);
        g.lineStyle(this.hasSolution && this.canFire ? 1.5 : 1, stroke, this.allowedByDepth ? 0.78 : 0.35);
        g.fillRoundedRect(-hw, -hh, w, h, 6);
        g.strokeRoundedRect(-hw, -hh, w, h, 6);

        // 4 micro-barras de tubos na base
        const gap = 6;
        const segW = Math.min(38, (w - 32 - gap * 3) / 4);
        const totalW = segW * 4 + gap * 3;
        const startX = -totalW / 2;
        const y = hh - 8;

        for (let i = 0; i < 4; i++) {
            const jammed = i >= this.operationalTubes;
            const prog = jammed ? 1 : Phaser.Math.Clamp(this.tubes[i] ?? 0, 0, 1);
            const sx = startX + i * (segW + gap);
            g.fillStyle(0x0b151e, 0.85);
            g.fillRoundedRect(sx, y, segW, 4, 2);
            if (prog > 0.01) {
                const ready = prog >= 0.999;
                const col = jammed
                    ? 0xd84c42
                    : !this.allowedByDepth
                      ? 0x3b5366
                      : ready
                        ? 0x4bbf73
                        : 0xd99c3b;
                g.fillStyle(col, jammed ? 0.55 : 0.92);
                g.fillRoundedRect(sx, y, segW * prog, 4, 2);
            }
        }
    }
}