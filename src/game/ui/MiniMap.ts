import Phaser from 'phaser';
import { NORTH_ATLANTIC_THEATER } from '../world/NorthAtlanticTheater';
import type { TheaterConfig } from '../world/TheaterConfig';

/**
 * Minimapa vetorial Zero-GC alimentado por `NORTH_ATLANTIC_THEATER.minimap`.
 * Redesenha apenas quando a posição do submarino muda > 8 m ou o rumo > 0.05 rad.
 */
export class MiniMap {
    private readonly gfx: Phaser.GameObjects.Graphics;
    private readonly theater: TheaterConfig;
    private mapX = 12;
    private mapY = 12;
    private readonly mapW = 104;
    private readonly mapH = 72;
    private lastSubX = NaN;
    private lastSubZ = NaN;
    private lastHeadingRad = NaN;

    constructor(scene: Phaser.Scene, theater: TheaterConfig = NORTH_ATLANTIC_THEATER) {
        this.theater = theater;
        this.gfx = scene.add.graphics().setDepth(45);
        this.layout(scene.scale.width, scene.scale.height);
    }

    public layout(width: number, height: number): void {
        // Posiciona no canto inferior esquerdo, acima da margem, sem sobrepor painéis superiores
        this.mapX = 14;
        this.mapY = Math.max(110, height - this.mapH - 14);
        if (width < 480) {
            this.mapX = 8;
            this.mapY = Math.max(100, height - this.mapH - 8);
        }
        this.lastSubX = NaN;
    }

    public setVisible(visible: boolean): void {
        this.gfx.setVisible(visible);
    }

    public update(subX: number, subZ: number, headingRad: number): void {
        if (!this.gfx.visible) return;
        const dx = subX - this.lastSubX;
        const dz = subZ - this.lastSubZ;
        const dAng = Math.abs(headingRad - this.lastHeadingRad);
        if (
            !Number.isNaN(this.lastSubX) &&
            dx * dx + dz * dz < 64 &&
            dAng < 0.05
        ) {
            return;
        }
        this.lastSubX = subX;
        this.lastSubZ = subZ;
        this.lastHeadingRad = headingRad;

        const g = this.gfx;
        g.clear();

        // Fundo e borda
        g.fillStyle(0x07131c, 0.72);
        g.fillRect(this.mapX, this.mapY, this.mapW, this.mapH);
        g.lineStyle(1, 0x3b6a84, 0.85);
        g.strokeRect(this.mapX, this.mapY, this.mapW, this.mapH);

        const b = this.theater.bounds;
        const worldW = b.maxX - b.minX;
        const worldH = b.maxZ - b.minZ;
        const sx = this.mapW / worldW;
        const sz = this.mapH / worldH;

        // Massas terrestres (polígonos reais da costa com fallback para caixas simplificadas)
        const coast = this.theater.coast;
        g.fillStyle(0x4b6344, 0.85);
        if (coast.length > 0) {
            for (let p = 0; p < coast.length; p++) {
                const xz = coast[p].xz;
                if (xz.length < 6) continue;
                g.beginPath();
                for (let i = 0; i < xz.length; i += 2) {
                    const px = this.mapX + Phaser.Math.Clamp((xz[i] - b.minX) * sx, 0, this.mapW);
                    const pz = this.mapY + Phaser.Math.Clamp((xz[i + 1] - b.minZ) * sz, 0, this.mapH);
                    if (i === 0) g.moveTo(px, pz);
                    else g.lineTo(px, pz);
                }
                g.closePath();
                g.fillPath();
            }
        } else {
            const polys = this.theater.minimap.polygons;
            for (let i = 0; i < polys.length; i += 4) {
                const x0 = Phaser.Math.Clamp((polys[i] - b.minX) * sx, 0, this.mapW);
                const z0 = Phaser.Math.Clamp((polys[i + 1] - b.minZ) * sz, 0, this.mapH);
                const x1 = Phaser.Math.Clamp((polys[i + 2] - b.minX) * sx, 0, this.mapW);
                const z1 = Phaser.Math.Clamp((polys[i + 3] - b.minZ) * sz, 0, this.mapH);
                const w = x1 - x0;
                const h = z1 - z0;
                if (w > 0.5 && h > 0.5) {
                    g.fillRect(this.mapX + x0, this.mapY + z0, w, h);
                }
            }
        }

        // Faróis visíveis dentro da área do minimapa
        const landmarks = this.theater.landmarks;
        if (landmarks) {
            g.fillStyle(0xfff2a8, 0.85);
            for (let i = 0; i < landmarks.length; i++) {
                const lm = landmarks[i];
                if (lm.hidden || lm.kind !== 'lighthouse') continue;
                const lx = (lm.x - b.minX) * sx;
                const lz = (lm.z - b.minZ) * sz;
                if (lx >= 0 && lx <= this.mapW && lz >= 0 && lz <= this.mapH) {
                    g.fillCircle(this.mapX + lx, this.mapY + lz, 1.3);
                }
            }
        }

        // Portos visíveis (omite bases ocultas como renegade_base)
        for (let i = 0; i < this.theater.harbors.length; i++) {
            const h = this.theater.harbors[i];
            if (h.hidden) continue;
            const hx = this.mapX + Phaser.Math.Clamp((h.dockX - b.minX) * sx, 2, this.mapW - 2);
            const hz = this.mapY + Phaser.Math.Clamp((h.dockZ - b.minZ) * sz, 2, this.mapH - 2);
            g.lineStyle(1, 0x5ce1e6, 0.8);
            g.strokeCircle(hx, hz, 3.5);
        }

        // Submarino do jogador + vetor de proa
        const px = this.mapX + Phaser.Math.Clamp((subX - b.minX) * sx, 2, this.mapW - 2);
        const pz = this.mapY + Phaser.Math.Clamp((subZ - b.minZ) * sz, 2, this.mapH - 2);
        g.fillStyle(0xffe066, 1);
        g.fillCircle(px, pz, 2.2);
        g.lineStyle(1.2, 0xffe066, 0.95);
        g.beginPath();
        g.moveTo(px, pz);
        g.lineTo(px + Math.sin(headingRad) * 6, pz - Math.cos(headingRad) * 6);
        g.strokePath();
    }
}
