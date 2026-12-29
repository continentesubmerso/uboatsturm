import Phaser from 'phaser';

type FullscreenDocument = Document & {
    webkitFullscreenEnabled?: boolean;
    webkitFullscreenElement?: Element | null;
    webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
};

export class FullscreenButton extends Phaser.GameObjects.Container {
    private static readonly PILL_W = 34;
    private static readonly PILL_H = 22;

    private readonly bgGraphic: Phaser.GameObjects.Graphics;
    private readonly iconGraphic: Phaser.GameObjects.Graphics;
    private readonly hitArea: Phaser.GameObjects.Rectangle;
    private readonly fullscreenDocument: FullscreenDocument;
    private isHovered = false;
    private isFullscreen = false;
    private readonly supported: boolean;

    constructor(scene: Phaser.Scene, x: number, y: number) {
        super(scene, x, y);
        scene.add.existing(this);
        this.setDepth(2100);

        this.fullscreenDocument = document as FullscreenDocument;
        const fullscreenElement = document.documentElement as FullscreenElement;
        const standardSupported =
            this.fullscreenDocument.fullscreenEnabled !== false &&
            typeof fullscreenElement.requestFullscreen === 'function';
        const webkitSupported =
            this.fullscreenDocument.webkitFullscreenEnabled !== false &&
            typeof fullscreenElement.webkitRequestFullscreen === 'function';
        this.supported = standardSupported || webkitSupported;

        this.bgGraphic = scene.add.graphics();
        this.iconGraphic = scene.add.graphics();

        this.hitArea = scene.add
            .rectangle(0, 0, FullscreenButton.PILL_W, FullscreenButton.PILL_H, 0xffffff, 0)
            .setInteractive({ useHandCursor: true });

        this.hitArea.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
            this.isHovered = true;
            this.redraw();
        });
        this.hitArea.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
            this.isHovered = false;
            this.redraw();
        });
        this.hitArea.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN,
            (_pointer: Phaser.Input.Pointer, _lx: number, _ly: number, event: Phaser.Types.Input.EventData) => {
                event.stopPropagation();
            }
        );
        this.hitArea.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_UP,
            (_pointer: Phaser.Input.Pointer, _lx: number, _ly: number, event: Phaser.Types.Input.EventData) => {
                event.stopPropagation();
                void this.toggleFullscreen();
            }
        );

        this.add([this.bgGraphic, this.iconGraphic, this.hitArea]);
        this.setVisible(this.supported);
        if (!this.supported) {
            this.hitArea.disableInteractive();
        }

        this.fullscreenDocument.addEventListener('fullscreenchange', this.onFullscreenChange);
        this.fullscreenDocument.addEventListener('webkitfullscreenchange', this.onFullscreenChange);
        scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
        this.syncState();
    }

    public override destroy(fromScene?: boolean): void {
        this.fullscreenDocument.removeEventListener('fullscreenchange', this.onFullscreenChange);
        this.fullscreenDocument.removeEventListener('webkitfullscreenchange', this.onFullscreenChange);
        this.scene?.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
        super.destroy(fromScene);
    }

    private readonly onFullscreenChange = (): void => {
        this.syncState();
    };

    private async toggleFullscreen(): Promise<void> {
        const fullscreenElement = document.documentElement as FullscreenElement;
        try {
            if (this.fullscreenDocument.fullscreenElement) {
                await this.fullscreenDocument.exitFullscreen?.();
            } else if (this.fullscreenDocument.webkitFullscreenElement) {
                await this.fullscreenDocument.webkitExitFullscreen?.();
            } else if (this.fullscreenDocument.fullscreenEnabled !== false && fullscreenElement.requestFullscreen) {
                await fullscreenElement.requestFullscreen();
            } else {
                await fullscreenElement.webkitRequestFullscreen?.();
            }
        } catch {
            this.syncState();
        }
    }

    private getActiveFullscreenElement(): Element | null {
        return this.fullscreenDocument.fullscreenElement ?? this.fullscreenDocument.webkitFullscreenElement ?? null;
    }

    private syncState(): void {
        this.isFullscreen = this.getActiveFullscreenElement() !== null;
        this.redraw();
    }

    private redraw(): void {
        const hw = FullscreenButton.PILL_W * 0.5;
        const hh = FullscreenButton.PILL_H * 0.5;
        const bg = this.bgGraphic;
        bg.clear();
        const active = this.isFullscreen || this.isHovered;
        const fillCol = this.isFullscreen ? 0x0b2028 : this.isHovered ? 0x102230 : 0x071018;
        const strokeCol = active ? 0x62b6d9 : 0x4b687c;
        bg.fillStyle(fillCol, active ? 0.62 : 0.38);
        bg.lineStyle(0.85, strokeCol, active ? 0.7 : 0.34);
        bg.fillRoundedRect(-hw, -hh, FullscreenButton.PILL_W, FullscreenButton.PILL_H, 5);
        bg.strokeRoundedRect(-hw, -hh, FullscreenButton.PILL_W, FullscreenButton.PILL_H, 5);

        const icon = this.iconGraphic;
        icon.clear();
        icon.lineStyle(1.5, 0x7fe4ff, active ? 0.95 : 0.78);
        for (const sx of [-1, 1]) {
            for (const sy of [-1, 1]) {
                const tipX = sx * (this.isFullscreen ? 2 : 7);
                const tipY = sy * (this.isFullscreen ? 2 : 7);
                const tailX = sx * (this.isFullscreen ? 7 : 2);
                const tailY = sy * (this.isFullscreen ? 7 : 2);
                const arm = 3;

                icon.lineBetween(tailX, tailY, tipX, tipY);
                icon.lineBetween(tipX, tipY, tipX, tipY - sy * arm);
                icon.lineBetween(tipX, tipY, tipX - sx * arm, tipY);
            }
        }
    }
}
