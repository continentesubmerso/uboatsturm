import Phaser from 'phaser';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import type { HydrophoneOverlayData } from '../GameTypes';

/**
 * Desenho vetorial Zero-GC do anel de hidrofone GHG sobre o `Graphics` tático do HUD.
 */
export function drawHydrophoneOverlay(
    g: Phaser.GameObjects.Graphics,
    hydro: HydrophoneOverlayData,
    uiPulseTime: number
): void {
    const pts = hydro.ringPoints;
    if (pts.length < 12 || !hydro.subCenter.visible) {
        return;
    }

    const n = pts.length;

    for (let i = 0; i < n; i++) {
        const p0 = pts[i];
        const p1 = pts[(i + 1) % n];
        if (!p0.visible || !p1.visible) continue;

        const inBlindZone =
            p0.relDeg >= BALANCE_CONFIG.sensors.hydrophoneBlindZoneStartDeg &&
            p0.relDeg < BALANCE_CONFIG.sensors.hydrophoneBlindZoneEndDeg;
        if (inBlindZone) {
            if (i % 2 === 0) {
                g.lineStyle(1.6, 0x556877, 0.42);
                g.lineBetween(p0.x, p0.y, p1.x, p1.y);
            }
        } else {
            g.lineStyle(1.4, 0x3da8c4, 0.42);
            g.lineBetween(p0.x, p0.y, p1.x, p1.y);
        }
    }

    const cx = hydro.subCenter.x;
    const cy = hydro.subCenter.y;
    const bowPt = pts[0];
    if (bowPt?.visible) {
        g.lineStyle(1.8, 0x7bf2fa, 0.75);
        const dx = bowPt.x - cx;
        const dy = bowPt.y - cy;
        g.lineBetween(
            bowPt.x - dx * 0.12,
            bowPt.y - dy * 0.12,
            bowPt.x + dx * 0.14,
            bowPt.y + dy * 0.14
        );
    }

    for (let edgeIndex = 0; edgeIndex < 2; edgeIndex++) {
        const blindEdge =
            edgeIndex === 0
                ? BALANCE_CONFIG.sensors.hydrophoneBlindZoneStartDeg
                : BALANCE_CONFIG.sensors.hydrophoneBlindZoneEndDeg;
        const idx = Math.round(blindEdge / 5) % n;
        const bp = pts[idx];
        if (bp?.visible) {
            g.lineStyle(1.3, 0x7b90a1, 0.5);
            g.lineBetween(
                Phaser.Math.Linear(cx, bp.x, 0.78),
                Phaser.Math.Linear(cy, bp.y, 0.78),
                Phaser.Math.Linear(cx, bp.x, 1.07),
                Phaser.Math.Linear(cy, bp.y, 1.07)
            );
        }
    }

    const pulse = 0.5 + 0.5 * Math.sin(uiPulseTime * 5.2);
    for (let c = 0; c < hydro.contacts.length; c++) {
        const contact = hydro.contacts[c];
        const halfW = contact.arcWidthDeg * 0.5;
        const color = contact.kind === 'corvette' ? 0xff3d3d : 0xffe066;
        const coreColor = contact.kind === 'corvette' ? 0xff9e9e : 0xfff8d6;

        for (let i = 0; i < n; i++) {
            const p0 = pts[i];
            const p1 = pts[(i + 1) % n];
            if (!p0.visible || !p1.visible) continue;
            if (
                p0.relDeg >= BALANCE_CONFIG.sensors.hydrophoneBlindZoneStartDeg &&
                p0.relDeg < BALANCE_CONFIG.sensors.hydrophoneBlindZoneEndDeg
            ) continue;

            const segMidDeg = p0.relDeg + 2.5;
            const angDist = Math.abs(
                Phaser.Math.Angle.WrapDegrees(segMidDeg - contact.relBearingDeg)
            );
            if (angDist <= halfW) {
                const falloff = 1 - Math.pow(angDist / Math.max(4, halfW), 1.8) * 0.55;
                const alpha = (0.55 + pulse * 0.28) * falloff * contact.signalStrength;

                g.lineStyle(6.5, color, alpha * 0.3);
                g.lineBetween(p0.x, p0.y, p1.x, p1.y);

                g.lineStyle(3.2, angDist < 5 ? coreColor : color, alpha);
                g.lineBetween(p0.x, p0.y, p1.x, p1.y);
            }
        }
    }
}
