import Phaser from 'phaser';

const KEY_MAP: Array<[string, string]> = [
    ['Telegraph', 'Engine order: AK · HF · KF · STOPP · ZURÜCK'],
    ['Rudder', 'Drag to steer (slowly returns to center)'],
    ['Depth', 'Fixed depth: 0m · 15m (Periscope) · 50m'],
    ['Crash Dive', 'Urgently recalls deck crew before diving'],
    ['Periscope', 'Crew aims and locks TDC automatically at 15m'],
    ['88 Cam', 'Right joystick: bearing & range; tap FIRE (3.6s reload)'],
    ['20MM Cam', 'Right joystick: 360° traverse & -5° to +80° elevation'],
    ['20MM BURST', 'Hold for continuous fire; reload depends on crew'],
    ['Torpedoes', 'Tap torpedo button to launch (0m & 15m)'],
    ['Dynamic Cam', 'Auto framing; 88 CAM & 20MM buttons on the right']
];

/**
 * Splash screen translúcida (80% da tela) com o título do jogo e o mapa de teclas.
 * Abre no início do jogo e pode ser reaberta com H durante a partida.
 */
export class HelpOverlay extends Phaser.GameObjects.Container {
    private readonly blocker: Phaser.GameObjects.Rectangle;
    private readonly bg: Phaser.GameObjects.Graphics;
    private readonly title: Phaser.GameObjects.Text;
    private readonly rule: Phaser.GameObjects.Graphics;
    private readonly hint: Phaser.GameObjects.Text;
    private readonly keyRows: Array<{
        k: Phaser.GameObjects.Text;
        d: Phaser.GameObjects.Text;
    }> = [];

    constructor(scene: Phaser.Scene, onDismiss: () => void) {
        const { width, height } = scene.scale;
        super(scene, width / 2, height / 2);
        scene.add.existing(this);
        this.setDepth(2000);

        // Bloqueia cliques no mar enquanto aberto
        this.blocker = scene.add
            .rectangle(0, 0, width, height, 0x000000, 0.0)
            .setInteractive();
        this.blocker.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, onDismiss);

        this.bg = scene.add.graphics();

        this.title = scene.add
            .text(0, 0, 'UBOAT Sturm', {
                fontFamily: 'monospace',
                fontSize: '44px',
                fontStyle: 'bold',
                color: '#f5d68a'
            })
            .setOrigin(0.5);

        this.rule = scene.add.graphics();

        const panel = scene.add.container(0, 0);
        KEY_MAP.forEach(([keys, desc]) => {
            const k = scene.add
                .text(0, 0, keys, {
                    fontFamily: 'monospace',
                    fontSize: '15px',
                    fontStyle: 'bold',
                    color: '#7fe4ff'
                })
                .setOrigin(1, 0.5);
            const d = scene.add
                .text(0, 0, desc, {
                    fontFamily: 'monospace',
                    fontSize: '14px',
                    color: '#d7e4ee'
                })
                .setOrigin(0, 0.5);
            this.keyRows.push({ k, d });
            panel.add([k, d]);
        });

        this.hint = scene.add
            .text(0, 0, 'Tap anywhere to continue', {
                fontFamily: 'monospace',
                fontSize: '15px',
                fontStyle: 'bold',
                color: '#ffd68a'
            })
            .setOrigin(0.5);

        scene.tweens.add({
            targets: this.hint,
            alpha: 0.35,
            duration: 800,
            yoyo: true,
            repeat: -1
        });

        this.add([this.blocker, this.bg, this.title, this.rule, panel, this.hint]);
        this.layout(width, height);
    }

    public layout(width: number, height: number): void {
        this.setPosition(width / 2, height / 2);
        this.blocker.setSize(width, height);

        const w = Phaser.Math.Clamp(width * 0.8, Math.min(540, width - 24), Math.min(980, width - 24));
        const h = Phaser.Math.Clamp(height * 0.8, Math.min(400, height - 24), Math.min(680, height - 24));

        this.bg.clear();
        this.bg.fillStyle(0x050c13, 0.9);
        this.bg.lineStyle(2, 0x3f6178, 0.9);
        this.bg.fillRoundedRect(-w / 2, -h / 2, w, h, 14);
        this.bg.strokeRoundedRect(-w / 2, -h / 2, w, h, 14);

        const compact = h < 500 || w < 680;
        this.title.setFontSize(compact ? 32 : 44);
        this.title.setPosition(0, -h / 2 + (compact ? 38 : 52));

        const ruleY = -h / 2 + (compact ? 68 : 90);
        this.rule.clear();
        this.rule.lineStyle(1, 0x3f6178, 0.8);
        this.rule.lineBetween(-w / 2 + 40, ruleY, w / 2 - 40, ruleY);

        const availH = h - (compact ? 140 : 210);
        const rowH = Math.min(36, Math.max(22, availH / KEY_MAP.length));
        const startY = ruleY + (compact ? 24 : 34);
        const splitX = -w / 2 + w * 0.36;

        for (let i = 0; i < this.keyRows.length; i++) {
            const row = this.keyRows[i];
            const y = startY + i * rowH;
            row.k.setFontSize(compact ? 12.5 : 15);
            row.d.setFontSize(compact ? 12 : 14);
            row.k.setPosition(splitX, y);
            row.d.setPosition(splitX + (compact ? 16 : 24), y);
        }

        this.hint.setFontSize(compact ? 12.5 : 15);
        this.hint.setPosition(0, h / 2 - (compact ? 24 : 34));
    }
}
