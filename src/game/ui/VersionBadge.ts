import Phaser from 'phaser';

/** Versão exibida no canto inferior direito. Altere aqui para atualizar o HUD. */
export const GAME_VERSION = '0.4.17';

/**
 * Selo discreto de FPS + versão no canto inferior direito da tela.
 * Atualiza o texto de FPS em intervalos espaçados (~4 Hz) para zero overhead de textura WebGL.
 */
export class VersionBadge {
    private readonly versionText: Phaser.GameObjects.Text;
    private readonly fpsText: Phaser.GameObjects.Text;
    private sampleElapsedSec = 0;
    private lastDisplayedFps = -1;

    constructor(scene: Phaser.Scene) {
        const { width, height } = scene.scale;

        this.versionText = scene.add
            .text(width - 8, height - 6, GAME_VERSION, {
                fontFamily: 'monospace',
                fontSize: '10px',
                color: '#8fa6b8'
            })
            .setOrigin(1, 1)
            .setAlpha(0.6)
            .setDepth(1000);

        this.fpsText = scene.add
            .text(width - 8 - this.versionText.width - 10, height - 6, '60 FPS', {
                fontFamily: 'monospace',
                fontSize: '10px',
                color: '#8fa6b8'
            })
            .setOrigin(1, 1)
            .setAlpha(0.55)
            .setDepth(1000);
    }

    public layout(width: number, height: number): void {
        this.versionText.setPosition(width - 8, height - 6);
        this.fpsText.setPosition(width - 8 - this.versionText.width - 10, height - 6);
    }

    public updateFps(dtSec: number, actualFps: number): void {
        this.sampleElapsedSec += dtSec;
        if (this.sampleElapsedSec < 0.25 && this.lastDisplayedFps >= 0) {
            return;
        }
        this.sampleElapsedSec = 0;

        const rounded = Math.max(0, Math.round(actualFps));
        if (rounded !== this.lastDisplayedFps) {
            this.lastDisplayedFps = rounded;
            this.fpsText.setText(`${rounded} FPS`);
        }
    }
}
