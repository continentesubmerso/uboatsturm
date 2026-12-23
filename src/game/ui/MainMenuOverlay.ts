import Phaser from 'phaser';
import { proceduralAudio } from '../ProceduralAudio';

interface MenuButton {
    bg: Phaser.GameObjects.Graphics;
    label: Phaser.GameObjects.Text;
    hit: Phaser.GameObjects.Rectangle;
    accentColor: number;
    w: number;
    h: number;
}

export interface MainMenuCallbacks {
    onSingleplayer: () => void;
    onMultiplayer: () => void;
    onControls: () => void;
}

/**
 * Splash screen inicial (Singleplayer / Multiplayer / Controles) com o mesmo
 * estilo vetorial do `HelpOverlay`. Hit-areas confortáveis para toque em paisagem mobile.
 */
export class MainMenuOverlay extends Phaser.GameObjects.Container {
    private readonly blocker: Phaser.GameObjects.Rectangle;
    private readonly panelBg: Phaser.GameObjects.Graphics;
    private readonly title: Phaser.GameObjects.Text;
    private readonly subtitle: Phaser.GameObjects.Text;
    private readonly rule: Phaser.GameObjects.Graphics;
    private readonly btnSingle: MenuButton;
    private readonly btnMulti: MenuButton;
    private readonly btnControls: MenuButton;

    constructor(scene: Phaser.Scene, callbacks: MainMenuCallbacks) {
        const { width, height } = scene.scale;
        super(scene, width / 2, height / 2);
        scene.add.existing(this);
        this.setDepth(2000);

        this.blocker = scene.add
            .rectangle(0, 0, width, height, 0x000000, 0.35)
            .setInteractive();

        this.panelBg = scene.add.graphics();
        this.title = scene.add
            .text(0, 0, 'UBOAT Sturm', {
                fontFamily: 'monospace',
                fontSize: '44px',
                fontStyle: 'bold',
                color: '#f5d68a'
            })
            .setOrigin(0.5);

        this.subtitle = scene.add
            .text(0, 0, 'TYPE VIIC • BATTLE OF THE ATLANTIC', {
                fontFamily: 'monospace',
                fontSize: '13px',
                color: '#9ec0d4'
            })
            .setOrigin(0.5);

        this.rule = scene.add.graphics();

        this.btnSingle = this.createButton(scene, 'SINGLEPLAYER', 0x2d6b4f, () => {
            proceduralAudio.unlockFromUserGesture();
            callbacks.onSingleplayer();
        });
        this.btnMulti = this.createButton(scene, 'MULTIPLAYER', 0x2a5473, () => {
            proceduralAudio.unlockFromUserGesture();
            callbacks.onMultiplayer();
        });
        this.btnControls = this.createButton(scene, 'CONTROLS', 0x3b4956, () => {
            proceduralAudio.unlockFromUserGesture();
            callbacks.onControls();
        });

        this.add([
            this.blocker,
            this.panelBg,
            this.title,
            this.subtitle,
            this.rule,
            this.btnSingle.bg,
            this.btnSingle.label,
            this.btnSingle.hit,
            this.btnMulti.bg,
            this.btnMulti.label,
            this.btnMulti.hit,
            this.btnControls.bg,
            this.btnControls.label,
            this.btnControls.hit
        ]);

        this.layout(width, height);
    }

    public layout(width: number, height: number): void {
        this.setPosition(width / 2, height / 2);
        this.blocker.setSize(width, height);

        const compact = height < 420 || width < 620;
        const w = Phaser.Math.Clamp(width * 0.62, Math.min(360, width - 24), 560);
        const h = Phaser.Math.Clamp(height * 0.72, Math.min(300, height - 20), 440);

        this.panelBg.clear();
        this.panelBg.fillStyle(0x050c13, 0.92);
        this.panelBg.lineStyle(2, 0x3f6178, 0.92);
        this.panelBg.fillRoundedRect(-w / 2, -h / 2, w, h, 14);
        this.panelBg.strokeRoundedRect(-w / 2, -h / 2, w, h, 14);

        this.title.setFontSize(compact ? 32 : 44);
        this.title.setPosition(0, -h / 2 + (compact ? 36 : 52));
        this.subtitle.setFontSize(compact ? 10 : 12);
        this.subtitle.setPosition(0, -h / 2 + (compact ? 62 : 84));

        const ruleY = -h / 2 + (compact ? 78 : 106);
        this.rule.clear();
        this.rule.lineStyle(1, 0x3f6178, 0.8);
        this.rule.lineBetween(-w / 2 + 32, ruleY, w / 2 - 32, ruleY);

        const btnW = Math.min(w - 56, compact ? 260 : 320);
        const btnH = compact ? 48 : 56;
        const gap = compact ? 12 : 16;
        const firstY = ruleY + (compact ? 42 : 56);

        this.layoutButton(this.btnSingle, 0, firstY, btnW, btnH, compact);
        this.layoutButton(this.btnMulti, 0, firstY + btnH + gap, btnW, btnH, compact);
        this.layoutButton(
            this.btnControls,
            0,
            firstY + (btnH + gap) * 2,
            btnW,
            compact ? 42 : 48,
            compact
        );
    }

    private createButton(
        scene: Phaser.Scene,
        text: string,
        accentColor: number,
        onClick: () => void
    ): MenuButton {
        const bg = scene.add.graphics();
        const label = scene.add
            .text(0, 0, text, {
                fontFamily: 'monospace',
                fontSize: '18px',
                fontStyle: 'bold',
                color: '#f2f7fa'
            })
            .setOrigin(0.5);
        const hit = scene.add
            .rectangle(0, 0, 260, 56, 0xffffff, 0.001)
            .setInteractive({ useHandCursor: true });

        const btn: MenuButton = { bg, label, hit, accentColor, w: 260, h: 56 };
        hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () =>
            this.drawButton(btn, true)
        );
        hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () =>
            this.drawButton(btn, false)
        );
        hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, onClick);
        return btn;
    }

    private layoutButton(
        btn: MenuButton,
        x: number,
        y: number,
        w: number,
        h: number,
        compact: boolean
    ): void {
        btn.w = w;
        btn.h = h;
        btn.bg.setPosition(x, y);
        btn.label.setPosition(x, y);
        btn.label.setFontSize(compact ? 15 : 18);
        btn.hit.setPosition(x, y);
        btn.hit.setSize(w + 16, h + 12);
        this.drawButton(btn, false);
    }

    private drawButton(btn: MenuButton, hovered: boolean): void {
        const g = btn.bg;
        g.clear();
        g.fillStyle(btn.accentColor, hovered ? 0.95 : 0.78);
        g.lineStyle(2, hovered ? 0xf5d68a : 0x7aa6c2, 0.9);
        g.fillRoundedRect(-btn.w / 2, -btn.h / 2, btn.w, btn.h, 8);
        g.strokeRoundedRect(-btn.w / 2, -btn.h / 2, btn.w, btn.h, 8);
    }
}
