import Phaser from 'phaser';
import {
    DepthState,
    RemoteSubLabel,
    SUB_FLAG_HOST,
    SUB_FLAG_PERISCOPE_RAISED,
    SUB_FLAG_RENEGADE
} from '../GameTypes';

/**
 * Pool fixo Zero-GC de até 4 rótulos flutuantes de callsign acima da torre
 * dos U-Boots remotos. Só chama `setText` quando `metaVersion` muda.
 */
export class RemoteCallsignLabels {
    private static readonly MAX_LABELS = 4;
    private readonly labels: Phaser.GameObjects.Text[] = [];
    private readonly lastMetaVersions = new Int32Array(RemoteCallsignLabels.MAX_LABELS).fill(-1);

    constructor(scene: Phaser.Scene) {
        for (let i = 0; i < RemoteCallsignLabels.MAX_LABELS; i++) {
            const lbl = scene.add
                .text(0, 0, '', {
                    fontFamily: 'monospace',
                    fontSize: '13px',
                    fontStyle: 'bold',
                    color: '#9fe3ff',
                    stroke: '#040a10',
                    strokeThickness: 3,
                    align: 'center'
                })
                .setOrigin(0.5, 1)
                .setDepth(-1)
                .setVisible(false);
            this.labels.push(lbl);
        }
    }

    public update(
        remoteSubs: readonly RemoteSubLabel[],
        localDepthState: DepthState
    ): void {
        if (localDepthState === 'DEEP') {
            for (let i = 0; i < this.labels.length; i++) {
                this.labels[i].setVisible(false);
            }
            return;
        }

        for (let i = 0; i < this.labels.length; i++) {
            const lbl = this.labels[i];
            if (i >= remoteSubs.length) {
                lbl.setVisible(false);
                continue;
            }
            const sub = remoteSubs[i];
            if (!sub.active || !sub.screenVisible) {
                lbl.setVisible(false);
                continue;
            }

            let alpha = 0;
            if (sub.depthState === 'SURFACE') {
                if (sub.distM <= 1600) {
                    alpha = 1;
                } else if (sub.distM <= 2000) {
                    alpha = 1 - (sub.distM - 1600) / 400;
                }
            } else if (sub.depthState === 'PERISCOPE') {
                if ((sub.flags & SUB_FLAG_PERISCOPE_RAISED) !== 0 && sub.distM <= 300) {
                    alpha = 0.85;
                }
            }

            if (alpha <= 0.02) {
                lbl.setVisible(false);
                continue;
            }

            if (this.lastMetaVersions[i] !== sub.metaVersion) {
                this.lastMetaVersions[i] = sub.metaVersion;
                const isRenegade = (sub.flags & SUB_FLAG_RENEGADE) !== 0;
                const isHost = (sub.flags & SUB_FLAG_HOST) !== 0;
                const prefix = isRenegade ? '!' : '';
                const suffix = isHost ? '*' : '';
                lbl.setText(`${prefix}${sub.callsign}${suffix}`);
                lbl.setColor(isRenegade ? '#ff4d4d' : '#9fe3ff');
            }

            lbl.setPosition(sub.screenX, sub.screenY);
            lbl.setAlpha(alpha);
            lbl.setVisible(true);
        }
    }
}
