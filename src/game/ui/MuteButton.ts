import Phaser from 'phaser';
import { proceduralAudio } from '../ProceduralAudio';

/**
 * Controle discreto de Mute no HUD (canto superior direito, abaixo da pílula de propulsão/bateria).
 * Alterna o silenciamento instantâneo via masterGain com ramp suave de 0.05s (clique ou tecla M).
 */
export class MuteButton extends Phaser.GameObjects.Container {
    private static readonly PILL_W = 34;
    private static readonly PILL_H = 22;

    private readonly bgGraphic: Phaser.GameObjects.Graphics;
    private readonly iconGraphic: Phaser.GameObjects.Graphics;
    private isHovered = false;
    private unsubscribeMute?: () => void;

    constructor(scene: Phaser.Scene, x: number, y: number) {
        super(scene, x, y);
        scene.add.existing(this);
        // Acima do HelpOverlay (2000) para permitir silenciar/ativar também no splash screen
        this.setDepth(2100);

        this.bgGraphic = scene.add.graphics();
        this.iconGraphic = scene.add.graphics();

        const hit = scene.add
            .rectangle(0, 0, MuteButton.PILL_W, MuteButton.PILL_H, 0xffffff, 0)
            .setInteractive({ useHandCursor: true });

        hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
            this.isHovered = true;
            this.redraw();
        });
        hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
            this.isHovered = false;
            this.redraw();
        });
        hit.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN,
            (
                _pointer: Phaser.Input.Pointer,
                _lx: number,
                _ly: number,
                event: Phaser.Types.Input.EventData
            ) => {
                event.stopPropagation();
                proceduralAudio.unlockFromUserGesture();
                proceduralAudio.toggleMute();
            }
        );
        hit.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_UP,
            (
                _pointer: Phaser.Input.Pointer,
                _lx: number,
                _ly: number,
                event: Phaser.Types.Input.EventData
            ) => {
                event.stopPropagation();
            }
        );

        this.add([this.bgGraphic, this.iconGraphic, hit]);

        this.unsubscribeMute = proceduralAudio.onMuteChange(() => {
            this.redraw();
        });

        scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            this.unsubscribeMute?.();
            this.unsubscribeMute = undefined;
        });

        this.redraw();
    }

    private redraw(): void {
        const muted = proceduralAudio.isMuted();
        const hw = MuteButton.PILL_W * 0.5;
        const hh = MuteButton.PILL_H * 0.5;

        const bg = this.bgGraphic;
        bg.clear();
        const active = muted || this.isHovered;
        const fillCol = muted ? 0x2a1012 : this.isHovered ? 0x102230 : 0x071018;
        const strokeCol = muted ? 0xd8564c : this.isHovered ? 0x62b6d9 : 0x4b687c;
        bg.fillStyle(fillCol, active ? 0.62 : 0.38);
        bg.lineStyle(0.85, strokeCol, muted ? 0.74 : this.isHovered ? 0.72 : 0.34);
        bg.fillRoundedRect(-hw, -hh, MuteButton.PILL_W, MuteButton.PILL_H, 5);
        bg.strokeRoundedRect(-hw, -hh, MuteButton.PILL_W, MuteButton.PILL_H, 5);

        // Centered low-poly speaker vector icon
        const ic = this.iconGraphic;
        ic.clear();
        const ix = -2;
        const mainCol = muted ? 0xff786e : 0x7fe4ff;
        const iconAlpha = active ? 0.95 : 0.78;

        ic.fillStyle(mainCol, iconAlpha);
        ic.fillRect(ix - 5, -2.2, 3, 4.4);
        ic.beginPath();
        ic.moveTo(ix - 2, -2.2);
        ic.lineTo(ix + 2.2, -5.2);
        ic.lineTo(ix + 2.2, 5.2);
        ic.lineTo(ix - 2, 2.2);
        ic.closePath();
        ic.fillPath();

        if (muted) {
            ic.lineStyle(1.5, 0xff6259, 0.95);
            ic.lineBetween(ix + 4.2, -3.5, ix + 9.2, 3.5);
            ic.lineBetween(ix + 9.2, -3.5, ix + 4.2, 3.5);
        } else {
            ic.lineStyle(1.3, mainCol, iconAlpha);
            ic.beginPath();
            ic.arc(ix + 2.6, 0, 3.6, -0.68, 0.68, false);
            ic.strokePath();
            ic.lineStyle(1.2, mainCol, iconAlpha * 0.7);
            ic.beginPath();
            ic.arc(ix + 2.6, 0, 6.2, -0.75, 0.75, false);
            ic.strokePath();
        }
    }
}
