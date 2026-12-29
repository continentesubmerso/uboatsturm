import Phaser from 'phaser';

export class HelpButton extends Phaser.GameObjects.Container {
    private static readonly PILL_W = 34;
    private static readonly PILL_H = 22;

    private readonly bgGraphic: Phaser.GameObjects.Graphics;
    private readonly iconGraphic: Phaser.GameObjects.Graphics;
    private readonly hitArea: Phaser.GameObjects.Rectangle;
    private isHovered = false;
    private isPressed = false;
    private isOpen: boolean;

    constructor(scene: Phaser.Scene, x: number, y: number, isOpen: boolean, onToggle: () => void) {
        super(scene, x, y);
        scene.add.existing(this);
        this.setDepth(2100);
        this.isOpen = isOpen;

        this.bgGraphic = scene.add.graphics();
        this.iconGraphic = scene.add.graphics();

        this.hitArea = scene.add
            .rectangle(0, 0, HelpButton.PILL_W, HelpButton.PILL_H, 0xffffff, 0)
            .setInteractive({ useHandCursor: true });

        this.hitArea.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
            this.isHovered = true;
            this.redraw();
        });
        this.hitArea.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
            this.isHovered = false;
            this.isPressed = false;
            this.redraw();
        });
        this.hitArea.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN,
            (_pointer: Phaser.Input.Pointer, _lx: number, _ly: number, event: Phaser.Types.Input.EventData) => {
                event.stopPropagation();
                this.isPressed = true;
                this.redraw();
            }
        );
        this.hitArea.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_UP,
            (_pointer: Phaser.Input.Pointer, _lx: number, _ly: number, event: Phaser.Types.Input.EventData) => {
                event.stopPropagation();
                if (!this.isPressed) {
                    return;
                }
                this.isPressed = false;
                this.redraw();
                onToggle();
            }
        );

        this.add([this.bgGraphic, this.iconGraphic, this.hitArea]);
        scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
        this.redraw();
    }

    public override destroy(fromScene?: boolean): void {
        this.scene?.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
        super.destroy(fromScene);
    }

    public setOpen(isOpen: boolean): void {
        this.isOpen = isOpen;
        this.redraw();
    }

    private redraw(): void {
        const hw = HelpButton.PILL_W * 0.5;
        const hh = HelpButton.PILL_H * 0.5;
        const bg = this.bgGraphic;
        bg.clear();
        const active = this.isOpen || this.isHovered || this.isPressed;
        const fillCol = active ? 0x102230 : 0x071018;
        const strokeCol = active ? 0x62b6d9 : 0x4b687c;
        bg.fillStyle(fillCol, active ? 0.62 : 0.38);
        bg.lineStyle(0.85, strokeCol, active ? 0.72 : 0.34);
        bg.fillRoundedRect(-hw, -hh, HelpButton.PILL_W, HelpButton.PILL_H, 5);
        bg.strokeRoundedRect(-hw, -hh, HelpButton.PILL_W, HelpButton.PILL_H, 5);

        const icon = this.iconGraphic;
        icon.clear();
        const ix = 0;
        const color = this.isOpen ? 0x9bf0ff : 0x7fe4ff;
        const iconAlpha = active ? 0.95 : 0.78;
        icon.lineStyle(1.5, color, iconAlpha);
        icon.beginPath();
        icon.arc(ix, -2.2, 3.4, 3.55, 5.85, false);
        icon.strokePath();
        icon.lineBetween(ix + 2.7, -3.6, ix + 2.1, -2);
        icon.lineBetween(ix + 2.1, -2, ix, -0.5);
        icon.fillStyle(color, iconAlpha);
        icon.fillCircle(ix, 3.2, 0.9);
    }
}
