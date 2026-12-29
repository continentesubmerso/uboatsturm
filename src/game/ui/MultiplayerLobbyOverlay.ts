import Phaser from 'phaser';
import { EMBLEM_REGISTRY, getEmblemDef } from '../config/emblemConfig';
import {
    loadSavedCallsign,
    loadSavedEmblemId,
    netSession,
    saveCallsign,
    saveEmblemId
} from '../net/NetSession';
import {
    HostType,
    isValidCallsign,
    JoinResult,
    RoomListItem,
    RoomStatus
} from '../net/protocol';
import { session } from '../net/SessionContext';
import { CallsignInput } from './CallsignInput';

export interface MultiplayerLobbyCallbacks {
    onJoined: (slotId: number, isHost: boolean) => void;
    onBack: () => void;
    onFallbackSingleplayer: () => void;
}

interface ActionBtn {
    bg: Phaser.GameObjects.Graphics;
    label: Phaser.GameObjects.Text;
    hit: Phaser.GameObjects.Rectangle;
    color: number;
    w: number;
    h: number;
}

/**
 * Lobby Multiplayer: Callsign `[A-Za-z0-9]{1,15}`, seletor de emblema,
 * lista `Open Rooms` (pool fixo de 6 linhas), ação "Hostear Sala", entrar por código
 * e fallback gracioso para Singleplayer se o relay estiver offline ou a sala cheia.
 */
export class MultiplayerLobbyOverlay extends Phaser.GameObjects.Container {
    private static readonly MAX_VISIBLE_ROWS = 6;

    private readonly blocker: Phaser.GameObjects.Rectangle;
    private readonly panelBg: Phaser.GameObjects.Graphics;
    private readonly titleText: Phaser.GameObjects.Text;
    private readonly callsignLabel: Phaser.GameObjects.Text;
    private readonly emblemLabel: Phaser.GameObjects.Text;
    private readonly emblemPrev: ActionBtn;
    private readonly emblemNext: ActionBtn;
    private readonly roomsHeader: Phaser.GameObjects.Text;
    private readonly statusText: Phaser.GameObjects.Text;
    private readonly rowTexts: Phaser.GameObjects.Text[] = [];
    private readonly rowHits: Phaser.GameObjects.Rectangle[] = [];

    private readonly btnRefresh: ActionBtn;
    private readonly btnHost: ActionBtn;
    private readonly btnBack: ActionBtn;
    private readonly btnFallbackSp: ActionBtn;

    private readonly callsignInput: CallsignInput;
    private callsign = 'U96';
    private emblemId = 1;
    private rooms: RoomListItem[] = [];
    private isOpen = false;

    constructor(scene: Phaser.Scene, callbacks: MultiplayerLobbyCallbacks) {
        const { width, height } = scene.scale;
        super(scene, width / 2, height / 2);
        scene.add.existing(this);
        this.setDepth(2005);
        this.setVisible(false);

        this.callsign = loadSavedCallsign();
        this.emblemId = loadSavedEmblemId();

        this.blocker = scene.add
            .rectangle(0, 0, width, height, 0x000000, 0.45)
            .setInteractive();
        this.panelBg = scene.add.graphics();
        this.titleText = scene.add
            .text(0, 0, 'MULTIPLAYER LOBBY', {
                fontFamily: 'monospace',
                fontSize: '26px',
                fontStyle: 'bold',
                color: '#f5d68a'
            })
            .setOrigin(0.5);

        this.callsignLabel = scene.add
            .text(0, 0, 'CALLSIGN:', {
                fontFamily: 'monospace',
                fontSize: '14px',
                fontStyle: 'bold',
                color: '#9ec0d4'
            })
            .setOrigin(0, 0.5);

        this.emblemLabel = scene.add
            .text(0, 0, '', {
                fontFamily: 'monospace',
                fontSize: '13px',
                color: '#e6f0f5'
            })
            .setOrigin(0.5);

        this.emblemPrev = this.makeBtn(scene, '◀', 0x2b4152, 34, 30, () => {
            this.emblemId = (this.emblemId + EMBLEM_REGISTRY.length - 1) % EMBLEM_REGISTRY.length;
            saveEmblemId(this.emblemId);
            this.refreshEmblemText();
        });
        this.emblemNext = this.makeBtn(scene, '▶', 0x2b4152, 34, 30, () => {
            this.emblemId = (this.emblemId + 1) % EMBLEM_REGISTRY.length;
            saveEmblemId(this.emblemId);
            this.refreshEmblemText();
        });

        this.roomsHeader = scene.add
            .text(0, 0, 'OPEN ROOMS  (code • name • players • host • status)', {
                fontFamily: 'monospace',
                fontSize: '12px',
                color: '#7da2b8'
            })
            .setOrigin(0, 0.5);

        this.statusText = scene.add
            .text(0, 0, '', {
                fontFamily: 'monospace',
                fontSize: '12px',
                color: '#ffd68a'
            })
            .setOrigin(0.5);

        for (let i = 0; i < MultiplayerLobbyOverlay.MAX_VISIBLE_ROWS; i++) {
            const t = scene.add
                .text(0, 0, '', {
                    fontFamily: 'monospace',
                    fontSize: '13px',
                    color: '#d8e9f2'
                })
                .setOrigin(0, 0.5);
            const h = scene.add
                .rectangle(0, 0, 500, 26, 0x3b6e8c, 0.001)
                .setInteractive({ useHandCursor: true });
            h.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, () => {
                const item = this.rooms[i];
                if (!item || item.status === RoomStatus.FULL) return;
                this.tryJoin(item.code);
            });
            this.rowTexts.push(t);
            this.rowHits.push(h);
        }

        this.btnRefresh = this.makeBtn(scene, 'REFRESH', 0x2b4152, 118, 32, () => {
            this.connectAndSubscribe();
        });
        this.btnHost = this.makeBtn(scene, 'HOST ROOM', 0x2d6b4f, 180, 44, () => {
            this.tryCreateRoom();
        });
        this.btnBack = this.makeBtn(scene, 'BACK', 0x3b4956, 120, 44, () => {
            this.close();
            netSession.disconnect();
            callbacks.onBack();
        });
        this.btnFallbackSp = this.makeBtn(scene, 'PLAY SINGLEPLAYER', 0x7a4f2b, 210, 44, () => {
            this.close();
            netSession.disconnect();
            callbacks.onFallbackSingleplayer();
        });
        this.btnFallbackSp.bg.setVisible(false);
        this.btnFallbackSp.label.setVisible(false);
        this.btnFallbackSp.hit.setVisible(false);

        this.callsignInput = new CallsignInput((clean) => {
            this.callsign = clean;
        });

        scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            this.callsignInput.destroy();
            netSession.onRoomList = undefined;
            netSession.onJoinAck = undefined;
        });

        netSession.onRoomList = (list) => {
            this.rooms = list;
            this.renderRooms();
        };
        netSession.onJoinAck = (evt) => {
            if (!this.isOpen) return;
            if (evt.result === JoinResult.OK) {
                saveCallsign(this.callsign);
                saveEmblemId(this.emblemId);
                session.mode = 'MULTI';
                session.mpMock = false;
                this.close();
                callbacks.onJoined(evt.slotId, session.isHost);
            } else {
                const msg =
                    evt.result === JoinResult.FULL
                        ? 'Room is full (5/5).'
                        : evt.result === JoinResult.CALLSIGN_TAKEN
                          ? 'Callsign is already in use in this room.'
                          : evt.result === JoinResult.BAD_CALLSIGN
                            ? 'Invalid callsign (A-Z, 0-9, up to 15 chars).'
                            : 'Room not found.';
                this.showError(msg, evt.result === JoinResult.FULL);
            }
        };

        this.add([
            this.blocker,
            this.panelBg,
            this.titleText,
            this.callsignLabel,
            this.emblemLabel,
            this.emblemPrev.bg,
            this.emblemPrev.label,
            this.emblemPrev.hit,
            this.emblemNext.bg,
            this.emblemNext.label,
            this.emblemNext.hit,
            this.roomsHeader,
            this.statusText,
            ...this.rowTexts,
            ...this.rowHits,
            this.btnRefresh.bg,
            this.btnRefresh.label,
            this.btnRefresh.hit,
            this.btnHost.bg,
            this.btnHost.label,
            this.btnHost.hit,
            this.btnBack.bg,
            this.btnBack.label,
            this.btnBack.hit,
            this.btnFallbackSp.bg,
            this.btnFallbackSp.label,
            this.btnFallbackSp.hit
        ]);

        this.refreshEmblemText();
        this.layout(width, height);
    }

    public open(): void {
        this.isOpen = true;
        this.setVisible(true);
        if (this.scene.input.keyboard) {
            this.scene.input.keyboard.enabled = false;
            this.scene.input.keyboard.disableGlobalCapture();
        }
        this.hideFallbackButton();
        this.statusText.setColor('#ffd68a').setText('Connecting to relay...');
        this.layout(this.scene.scale.width, this.scene.scale.height);
        this.connectAndSubscribe();
    }

    public close(): void {
        this.isOpen = false;
        this.setVisible(false);
        this.callsignInput.hide();
        if (this.scene.input.keyboard) {
            this.scene.input.keyboard.enabled = true;
            this.scene.input.keyboard.enableGlobalCapture();
        }
    }

    public layout(width: number, height: number): void {
        this.setPosition(width / 2, height / 2);
        this.blocker.setSize(width, height);
        const w = Phaser.Math.Clamp(width * 0.84, Math.min(540, width - 20), 760);
        const h = Phaser.Math.Clamp(height * 0.84, Math.min(360, height - 20), 490);

        this.panelBg.clear();
        this.panelBg.fillStyle(0x050c13, 0.94);
        this.panelBg.lineStyle(2, 0x3f6178, 0.95);
        this.panelBg.fillRoundedRect(-w / 2, -h / 2, w, h, 14);
        this.panelBg.strokeRoundedRect(-w / 2, -h / 2, w, h, 14);

        this.titleText.setPosition(0, -h / 2 + 32);

        const row1Y = -h / 2 + 78;
        this.callsignLabel.setPosition(-w / 2 + 28, row1Y);
        const inputX = width / 2 - w / 2 + 114;
        const inputY = height / 2 + row1Y - 17;
        if (this.isOpen) {
            this.callsignInput.show(this.callsign, inputX, inputY, 170, 34);
        }

        this.placeBtn(this.emblemPrev, w / 2 - 190, row1Y);
        this.emblemLabel.setPosition(w / 2 - 115, row1Y);
        this.placeBtn(this.emblemNext, w / 2 - 40, row1Y);

        const headerY = row1Y + 46;
        this.roomsHeader.setPosition(-w / 2 + 28, headerY);
        this.placeBtn(this.btnRefresh, w / 2 - 88, headerY);

        const listTop = headerY + 34;
        for (let i = 0; i < this.rowTexts.length; i++) {
            const ry = listTop + i * 32;
            this.rowTexts[i].setPosition(-w / 2 + 32, ry);
            this.rowHits[i].setPosition(0, ry).setSize(w - 56, 28);
        }

        const btnY = h / 2 - 44;
        this.statusText.setPosition(0, btnY - 40);
        this.placeBtn(this.btnHost, -w / 2 + 124, btnY);
        this.placeBtn(this.btnFallbackSp, 48, btnY);
        this.placeBtn(this.btnBack, w / 2 - 88, btnY);
    }

    private connectAndSubscribe(): void {
        this.hideFallbackButton();
        this.statusText.setColor('#ffd68a').setText('Connecting to relay...');
        netSession.connect(
            () => {
                if (!this.isOpen) return;
                this.statusText.setColor('#6dff9e').setText('Online • select or host a room.');
                netSession.subscribeRoomList();
            },
            (err) => {
                if (!this.isOpen) return;
                this.showError(err, true);
            }
        );
    }

    private tryCreateRoom(): void {
        const clean = this.callsignInput.getValue() || this.callsign;
        if (!isValidCallsign(clean)) {
            this.showError('Enter a valid callsign (A-Z, 0-9, up to 15 chars).', false);
            return;
        }
        this.callsign = clean;
        saveCallsign(clean);
        saveEmblemId(this.emblemId);
        if (!netSession.connected) {
            this.showError('Relay offline. Play Singleplayer or start relayServer.mjs.', true);
            return;
        }
        saveEmblemId(this.emblemId);
        netSession.createRoom(`${clean} Patrol`, true, clean, this.emblemId);
    }

    private tryJoin(code: string): void {
        const clean = this.callsignInput.getValue() || this.callsign;
        if (!isValidCallsign(clean)) {
            this.showError('Enter a valid callsign (A-Z, 0-9, up to 15 chars).', false);
            return;
        }
        this.callsign = clean;
        saveCallsign(clean);
        saveEmblemId(this.emblemId);
        saveEmblemId(this.emblemId);
        netSession.joinRoom(code, clean, this.emblemId);
    }

    private renderRooms(): void {
        for (let i = 0; i < this.rowTexts.length; i++) {
            const item = this.rooms[i];
            if (!item) {
                this.rowTexts[i].setText(i === 0 ? '(no open rooms — click HOST ROOM)' : '');
                this.rowTexts[i].setColor('#708a9a');
                continue;
            }
            const hostStr = item.hostType === HostType.DEDICATED ? 'DEDICATED' : 'PLAYER';
            const statusStr = item.status === RoomStatus.FULL ? 'FULL' : 'OPEN';
            this.rowTexts[i].setText(
                `${item.code}  ${item.name.padEnd(18, ' ')}  ${item.players}/${item.maxPlayers}  ${hostStr.padEnd(9, ' ')}  ${statusStr}`
            );
            this.rowTexts[i].setColor(item.status === RoomStatus.FULL ? '#ff8b8b' : '#d8e9f2');
        }
    }

    private refreshEmblemText(): void {
        this.emblemLabel.setText(getEmblemDef(this.emblemId).name);
    }

    private showError(msg: string, showFallback: boolean): void {
        this.statusText.setColor('#ff6b6b').setText(msg);
        if (showFallback) {
            this.btnFallbackSp.bg.setVisible(true);
            this.btnFallbackSp.label.setVisible(true);
            this.btnFallbackSp.hit.setVisible(true);
        }
    }

    private hideFallbackButton(): void {
        this.btnFallbackSp.bg.setVisible(false);
        this.btnFallbackSp.label.setVisible(false);
        this.btnFallbackSp.hit.setVisible(false);
    }

    private makeBtn(
        scene: Phaser.Scene,
        text: string,
        color: number,
        w: number,
        h: number,
        onClick: () => void
    ): ActionBtn {
        const bg = scene.add.graphics();
        const label = scene.add
            .text(0, 0, text, {
                fontFamily: 'monospace',
                fontSize: '13px',
                fontStyle: 'bold',
                color: '#f2f7fa'
            })
            .setOrigin(0.5);
        const hit = scene.add
            .rectangle(0, 0, w, h, 0xffffff, 0.001)
            .setInteractive({ useHandCursor: true });
        const btn: ActionBtn = { bg, label, hit, color, w, h };
        hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, onClick);
        bg.fillStyle(color, 0.85);
        bg.lineStyle(1, 0x7aa6c2, 0.9);
        bg.fillRoundedRect(-w / 2, -h / 2, w, h, 6);
        bg.strokeRoundedRect(-w / 2, -h / 2, w, h, 6);
        return btn;
    }

    private placeBtn(btn: ActionBtn, x: number, y: number): void {
        btn.bg.setPosition(x, y);
        btn.label.setPosition(x, y);
        btn.hit.setPosition(x, y);
    }
}
