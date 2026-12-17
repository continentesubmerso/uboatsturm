import Phaser from 'phaser';
import type { PatrolLogEntry, PatrolScoreSnapshot } from '../GameTypes';
import { formatTonnage } from '../systems/PatrolLogbookSystem';

/**
 * Overlay vetorial do Diário de Bordo (Kriegstagebuch) — Tecla [L] ou botão no HUD.
 */
export class LogbookOverlay extends Phaser.GameObjects.Container {
    private static readonly MAX_DISPLAY_ROWS = 8;

    private readonly blocker: Phaser.GameObjects.Rectangle;
    private readonly bg: Phaser.GameObjects.Graphics;
    private readonly title: Phaser.GameObjects.Text;
    private readonly careerText: Phaser.GameObjects.Text;
    private readonly patrolText: Phaser.GameObjects.Text;
    private readonly tableHeader: Phaser.GameObjects.Text;
    private readonly emptyText: Phaser.GameObjects.Text;
    private readonly rowTexts: Phaser.GameObjects.Text[] = [];
    private readonly hint: Phaser.GameObjects.Text;

    constructor(scene: Phaser.Scene, onDismiss: () => void) {
        const { width, height } = scene.scale;
        super(scene, width / 2, height / 2);
        scene.add.existing(this);
        this.setDepth(2010);

        this.blocker = scene.add
            .rectangle(0, 0, width, height, 0x000000, 0.25)
            .setInteractive();
        this.blocker.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, onDismiss);

        this.bg = scene.add.graphics();

        this.title = scene.add
            .text(0, 0, 'KRIEGSTAGEBUCH • WAR DIARY', {
                fontFamily: 'monospace',
                fontSize: '20px',
                fontStyle: 'bold',
                color: '#f5d68a'
            })
            .setOrigin(0.5);

        this.careerText = scene.add
            .text(0, 0, '', {
                fontFamily: 'monospace',
                fontSize: '12px',
                color: '#d7e4ee',
                lineSpacing: 4
            })
            .setOrigin(0, 0);

        this.patrolText = scene.add
            .text(0, 0, '', {
                fontFamily: 'monospace',
                fontSize: '12px',
                color: '#7fe4ff',
                lineSpacing: 4
            })
            .setOrigin(0, 0);

        this.tableHeader = scene.add
            .text(0, 0, 'PAT  | SECTOR         | TARGET          | WEAPON   | TONNAGE', {
                fontFamily: 'monospace',
                fontSize: '11px',
                fontStyle: 'bold',
                color: '#9db4c6'
            })
            .setOrigin(0, 0);

        this.emptyText = scene.add
            .text(0, 0, 'No kills recorded on this patrol.', {
                fontFamily: 'monospace',
                fontSize: '12px',
                color: '#7f95a6'
            })
            .setOrigin(0.5);

        for (let i = 0; i < LogbookOverlay.MAX_DISPLAY_ROWS; i++) {
            this.rowTexts.push(
                scene.add
                    .text(0, 0, '', {
                        fontFamily: 'monospace',
                        fontSize: '11.5px',
                        color: '#e6f1f8'
                    })
                    .setOrigin(0, 0)
                    .setVisible(false)
            );
        }

        this.hint = scene.add
            .text(0, 0, 'Tap anywhere to close', {
                fontFamily: 'monospace',
                fontSize: '12px',
                fontStyle: 'bold',
                color: '#ffd68a'
            })
            .setOrigin(0.5);

        this.add([
            this.blocker,
            this.bg,
            this.title,
            this.careerText,
            this.patrolText,
            this.tableHeader,
            this.emptyText,
            ...this.rowTexts,
            this.hint
        ]);
        this.layout(width, height);
        this.setVisible(false);
    }

    public show(score: PatrolScoreSnapshot, entries: readonly PatrolLogEntry[]): void {
        this.careerText.setText(
            `CAREER & RANK\n` +
                `Rank: ${score.rankTitle}\n` +
                `Confirmed Tonnage: ${formatTonnage(score.careerTonnage)}\n` +
                `Best Patrol: ${formatTonnage(score.bestPatrolTonnage)}\n` +
                `Totals: ${score.careerShipsSunk} Merch. • ${score.careerCorvettesSunk} Corv. • ${score.careerCatalinasDowned} Cat.`
        );

        const torpAcc =
            score.patrolTorpedoesFired > 0
                ? `${Math.round((score.patrolTorpedoHits / score.patrolTorpedoesFired) * 100)}%`
                : '---';
        const gunAcc =
            score.patrolShells88Fired > 0
                ? `${Math.round((score.patrolShells88Hits / score.patrolShells88Fired) * 100)}%`
                : '---';

        this.patrolText.setText(
            `CURRENT PATROL #${score.patrolNumber}\n` +
                `At Risk: ${formatTonnage(score.patrolTonnage)}\n` +
                `Kills: ${score.patrolShipsSunk} Merch. • ${score.patrolCorvettesSunk} Corv. • ${score.patrolCatalinasDowned} Cat.\n` +
                `Accuracy: Torpedo ${torpAcc} • 88mm ${gunAcc}`
        );

        let shown = 0;
        const len = entries.length;
        for (let offset = 1; offset <= len && shown < LogbookOverlay.MAX_DISPLAY_ROWS; offset++) {
            const idx = (score.logWriteHead - offset + len) % len;
            const e = entries[idx];
            if (!e.used) continue;
            const pat = `#${e.patrolNumber}`.padEnd(4, ' ');
            const sec = e.sectorLabel.padEnd(14, ' ');
            const tgt = e.targetLabel.padEnd(15, ' ');
            const wpn = e.weapon.padEnd(8, ' ');
            const ton = formatTonnage(e.tonnage);
            this.rowTexts[shown]
                .setText(`${pat} | ${sec} | ${tgt} | ${wpn} | ${ton}`)
                .setVisible(true);
            shown++;
        }
        for (let i = shown; i < LogbookOverlay.MAX_DISPLAY_ROWS; i++) {
            this.rowTexts[i].setVisible(false);
        }
        this.emptyText.setVisible(shown === 0);
        this.setVisible(true);
    }

    public hide(): void {
        this.setVisible(false);
    }

    public layout(width: number, height: number): void {
        this.setPosition(width / 2, height / 2);
        this.blocker.setSize(width, height);

        const panelW = Math.min(760, width * 0.88);
        const panelH = Math.min(460, height * 0.86);
        const hw = panelW / 2;
        const hh = panelH / 2;

        this.bg.clear();
        this.bg.fillStyle(0x06101a, 0.88);
        this.bg.lineStyle(1.5, 0x62d0ff, 0.45);
        this.bg.fillRoundedRect(-hw, -hh, panelW, panelH, 10);
        this.bg.strokeRoundedRect(-hw, -hh, panelW, panelH, 10);

        this.title.setPosition(0, -hh + 28);
        this.careerText.setPosition(-hw + 26, -hh + 56);
        this.patrolText.setPosition(20, -hh + 56);
        this.tableHeader.setPosition(-hw + 26, -hh + 160);
        this.emptyText.setPosition(0, -hh + 240);

        for (let i = 0; i < LogbookOverlay.MAX_DISPLAY_ROWS; i++) {
            this.rowTexts[i].setPosition(-hw + 26, -hh + 184 + i * 22);
        }
        this.hint.setPosition(0, hh - 22);
    }
}
