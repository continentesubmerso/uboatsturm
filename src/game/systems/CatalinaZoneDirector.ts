import Phaser from 'phaser';
import { BALANCE_CONFIG } from '../config/balanceConfig';

/**
 * Gerencia cooldowns de respawn por setor e cooldown global de Catalina (Zero-GC, `Float64Array`).
 */
export class CatalinaZoneDirector {
    public readonly slotCooldownSec: Float64Array;
    public globalCooldownSec = 0;

    constructor(slotCount: number) {
        this.slotCooldownSec = new Float64Array(slotCount);
    }

    public notifyShotDown(slotIndex: number): void {
        const cd = Phaser.Math.FloatBetween(
            BALANCE_CONFIG.encounters.catalinaShotDownMinSec,
            BALANCE_CONFIG.encounters.catalinaShotDownMaxSec
        );
        this.globalCooldownSec = cd;
        if (slotIndex >= 0 && slotIndex < this.slotCooldownSec.length) {
            this.slotCooldownSec[slotIndex] = cd;
        }
    }

    public stepCooldowns(dt: number): void {
        if (this.globalCooldownSec > 0) {
            this.globalCooldownSec = Math.max(0, this.globalCooldownSec - dt);
        }
        for (let i = 0; i < this.slotCooldownSec.length; i++) {
            if (this.slotCooldownSec[i] > 0) {
                this.slotCooldownSec[i] = Math.max(0, this.slotCooldownSec[i] - dt);
            }
        }
    }

    public isGlobalCooldownActive(): boolean {
        return this.globalCooldownSec > 0;
    }

    public canSpawnInSlot(slotIndex: number): boolean {
        if (this.globalCooldownSec > 0) return false;
        if (slotIndex < 0 || slotIndex >= this.slotCooldownSec.length) return false;
        return this.slotCooldownSec[slotIndex] <= 0;
    }
}
