import Phaser from 'phaser';

/**
 * Splash screen de Game Over (90% da tela) exibida quando o alagamento atinge 100% fora de Lorient.
 */
export class GameOverOverlay extends Phaser.GameObjects.Container {
    private readonly blocker: Phaser.GameObjects.Rectangle;
    private readonly bg: Phaser.GameObjects.Graphics;
    private readonly title: Phaser.GameObjects.Text;
    private readonly subtitle: Phaser.GameObjects.Text;
    private readonly statsText: Phaser.GameObjects.Text;
    private readonly rule: Phaser.GameObjects.Graphics;
    private readonly btnBg: Phaser.GameObjects.Rectangle;
    private readonly btnText: Phaser.GameObjects.Text;

    constructor(scene: Phaser.Scene, onRestart: () => void) {
        const { width, height } = scene.scale;
        super(scene, width / 2, height / 2);
        scene.add.existing(this);
        this.setDepth(2050);

        this.blocker = scene.add
            .rectangle(0, 0, width, height, 0x000000, 0.35)
            .setInteractive();

        this.bg = scene.add.graphics();
        this.rule = scene.add.graphics();

        this.title = scene.add
            .text(0, 0, 'GAME OVER', {
                fontFamily: 'monospace',
                fontSize: '46px',
                fontStyle: 'bold',
                color: '#ff6b61'
            })
            .setOrigin(0.5);

        this.subtitle = scene.add
            .text(0, 0, 'U-BOAT LOST TO FLOODING', {
                fontFamily: 'monospace',
                fontSize: '16px',
                fontStyle: 'bold',
                color: '#ffd68a'
            })
            .setOrigin(0.5);

        this.statsText = scene.add
            .text(0, 0, '', {
                fontFamily: 'monospace',
                fontSize: '15px',
                color: '#d7e4ee'
            })
            .setOrigin(0.5);

        this.btnBg = scene.add
            .rectangle(0, 0, 240, 46, 0x3b1414, 0.9)
            .setStrokeStyle(1.5, 0xff6b61, 0.95)
            .setInteractive({ useHandCursor: true });

        this.btnText = scene.add
            .text(0, 0, 'PLAY AGAIN', {
                fontFamily: 'monospace',
                fontSize: '16px',
                fontStyle: 'bold',
                color: '#fff0e6'
            })
            .setOrigin(0.5);

        this.btnBg.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, onRestart);
        this.blocker.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, onRestart);

        this.add([
            this.blocker,
            this.bg,
            this.title,
            this.subtitle,
            this.rule,
            this.statsText,
            this.btnBg,
            this.btnText
        ]);
        this.layout(width, height);
        this.setVisible(false);
    }

    public show(shipsSunk: number, tonnage: number): void {
        this.statsText.setText(
            `Ships sunk: ${shipsSunk}  •  Tonnage: ${tonnage.toLocaleString('en-US')} t`
        );
        this.setVisible(true);
    }

    public hide(): void {
        this.setVisible(false);
    }

    public layout(width: number, height: number): void {
        this.setPosition(width / 2, height / 2);
        this.blocker.setSize(width, height);

        const panelW = Math.min(820, width * 0.9);
        const panelH = Math.min(480, height * 0.9);
        const hw = panelW / 2;
        const hh = panelH / 2;

        this.bg.clear();
        this.bg.fillStyle(0x06101a, 0.88);
        this.bg.lineStyle(1.5, 0xff6b61, 0.65);
        this.bg.fillRoundedRect(-hw, -hh, panelW, panelH, 12);
        this.bg.strokeRoundedRect(-hw, -hh, panelW, panelH, 12);

        this.title.setPosition(0, -hh + 64);
        this.subtitle.setPosition(0, -hh + 106);

        this.rule.clear();
        this.rule.lineStyle(1, 0xff6b61, 0.35);
        this.rule.lineBetween(-hw + 48, -hh + 132, hw - 48, -hh + 132);

        this.statsText.setPosition(0, 10);
        this.btnBg.setPosition(0, hh - 74);
        this.btnText.setPosition(0, hh - 74);
    }
}
