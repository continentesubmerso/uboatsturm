import Phaser from 'phaser';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import type {
    AtlanticZoneId,
    KillWeaponKind,
    PatrolLogEntry,
    PatrolScoreSnapshot
} from '../GameTypes';

const STORAGE_KEY = 'uboat_sturm_logbook_v1';

interface PersistedCareerState {
    patrolNumber: number;
    careerTonnage: number;
    bestPatrolTonnage: number;
    careerShipsSunk: number;
    careerCorvettesSunk: number;
    careerCatalinasDowned: number;
}

export function formatTonnage(tonnage: number): string {
    return `${Math.round(tonnage).toLocaleString('en-US')} t`;
}

function zoneToShortLabel(zone: AtlanticZoneId): string {
    switch (zone) {
        case 'US_COAST':
            return 'US Coast';
        case 'BISCAY_CHANNEL':
            return 'Bay of Biscay';
        case 'LORIENT_HARBOR':
            return 'Lorient';
        default:
            return 'Mid-Atlantic';
    }
}

/**
 * Sistema de Pontuação via Diário de Bordo (Kriegstagebuch) e Tonelagem Bruta (GRT).
 * Arquitetura Zero-GC com buffer circular fixo de 32 entradas pré-alocadas e persistência segura em localStorage.
 */
export interface IStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

export class PatrolLogbookSystem {
    public static readonly MAX_LOG_ENTRIES = 32;

    private patrolNumber = 1;
    private patrolTonnage = 0;
    private careerTonnage = 0;
    private bestPatrolTonnage = 0;

    private patrolShipsSunk = 0;
    private patrolCorvettesSunk = 0;
    private patrolCatalinasDowned = 0;

    private careerShipsSunk = 0;
    private careerCorvettesSunk = 0;
    private careerCatalinasDowned = 0;

    private patrolTorpedoesFired = 0;
    private patrolTorpedoHits = 0;
    private patrolShells88Fired = 0;
    private patrolShells88Hits = 0;

    private lastEventBannerTimer = 0;
    private lastEventSummary = '';

    private readonly entries: PatrolLogEntry[] = [];
    private writeHead = 0;

    private readonly storage?: IStorage;

    constructor(storage?: IStorage) {
        this.storage = storage;
        for (let i = 0; i < PatrolLogbookSystem.MAX_LOG_ENTRIES; i++) {
            this.entries.push({
                used: false,
                patrolNumber: 0,
                sectorLabel: '',
                targetLabel: '',
                weapon: 'OTHER',
                tonnage: 0
            });
        }
        this.loadCareer();
    }

    public update(dt: number): void {
        if (this.lastEventBannerTimer > 0) {
            this.lastEventBannerTimer = Math.max(0, this.lastEventBannerTimer - dt);
        }
    }

    public recordTorpedoFired(): void {
        this.patrolTorpedoesFired++;
    }

    public recordTorpedoHit(): void {
        this.patrolTorpedoHits++;
    }

    public recordShell88Fired(): void {
        this.patrolShells88Fired++;
    }

    public recordShell88Hit(): void {
        this.patrolShells88Hits++;
    }

    public recordMerchantSunk(
        zone: AtlanticZoneId,
        baseTonnage: number,
        weapon: KillWeaponKind
    ): number {
        const cfg = BALANCE_CONFIG.scoring;
        const clampedBase = Phaser.Math.Clamp(baseTonnage, cfg.merchantMinGrt, cfg.merchantMaxGrt);
        const mult = zone === 'US_COAST' ? cfg.usCoastConvoyMult : 1.0;
        const grt = Math.round(clampedBase * mult);

        this.patrolShipsSunk++;
        this.patrolTonnage += grt;
        this.pushEntry(zoneToShortLabel(zone), 'Merchant', weapon, grt);
        this.lastEventSummary = `+${formatTonnage(grt)} RECORDED`;
        this.lastEventBannerTimer = 4.0;
        return grt;
    }

    public recordCorvetteSunk(zone: AtlanticZoneId, weapon: KillWeaponKind): number {
        const cfg = BALANCE_CONFIG.scoring;
        const grt = cfg.corvetteBaseGrt + cfg.corvetteEscortBonusGrt;

        this.patrolCorvettesSunk++;
        this.patrolTonnage += grt;
        this.pushEntry(zoneToShortLabel(zone), 'Flower Corvette', weapon, grt);
        this.lastEventSummary = `+${formatTonnage(grt)} (ESCORT)`;
        this.lastEventBannerTimer = 4.0;
        return grt;
    }

    public recordCatalinaDowned(zone: AtlanticZoneId): number {
        const grt = BALANCE_CONFIG.scoring.catalinaGrt;

        this.patrolCatalinasDowned++;
        this.patrolTonnage += grt;
        this.pushEntry(zoneToShortLabel(zone), 'PBY Catalina', 'FLAK_20', grt);
        this.lastEventSummary = `+${formatTonnage(grt)} (ANTI-AIR)`;
        this.lastEventBannerTimer = 4.0;
        return grt;
    }

    public recordFriendlyFire(penaltyGrt: number, victimCallsign: string): void {
        const amount = Math.max(0, Math.round(penaltyGrt));
        this.patrolTonnage = Math.max(0, this.patrolTonnage - amount);
        this.pushEntry('FF', `Friendly: ${victimCallsign}`, 'OTHER', -amount);
        this.lastEventSummary = `-${formatTonnage(amount)} (FRIENDLY FIRE)`;
        this.lastEventBannerTimer = 4.5;
    }

    public commitPatrolAtLorient(
        crewAliveCount: number,
        totalCrewCount: number
    ): {
        committed: boolean;
        totalAdded: number;
        bonusPct: number;
        completedPatrolNumber: number;
    } {
        const hasActivity =
            this.patrolTonnage > 0 ||
            this.patrolShipsSunk > 0 ||
            this.patrolCorvettesSunk > 0 ||
            this.patrolCatalinasDowned > 0;
        if (!hasActivity) {
            return {
                committed: false,
                totalAdded: 0,
                bonusPct: 0,
                completedPatrolNumber: this.patrolNumber
            };
        }

        const cfg = BALANCE_CONFIG.scoring;
        const fullCrew = crewAliveCount >= totalCrewCount;
        const bonusRate = fullCrew ? cfg.lorientFullCrewBonus : cfg.lorientSafeReturnBonus;
        const totalAdded = Math.round(this.patrolTonnage * (1 + bonusRate));
        const completedPatrolNumber = this.patrolNumber;

        this.careerTonnage += totalAdded;
        if (totalAdded > this.bestPatrolTonnage) {
            this.bestPatrolTonnage = totalAdded;
        }
        this.careerShipsSunk += this.patrolShipsSunk;
        this.careerCorvettesSunk += this.patrolCorvettesSunk;
        this.careerCatalinasDowned += this.patrolCatalinasDowned;

        this.lastEventSummary = `PATROL #${completedPatrolNumber} COMPLETED • +${formatTonnage(totalAdded)}`;
        this.lastEventBannerTimer = 5.5;

        this.patrolNumber++;
        this.resetPatrolCounters();
        this.saveCareer();

        return {
            committed: true,
            totalAdded,
            bonusPct: Math.round(bonusRate * 100),
            completedPatrolNumber
        };
    }

    public recordPatrolLoss(): number {
        const consolidated = Math.round(
            this.patrolTonnage * BALANCE_CONFIG.scoring.lossRadioReportRatio
        );
        if (consolidated > 0) {
            this.careerTonnage += consolidated;
            this.careerShipsSunk += this.patrolShipsSunk;
            this.careerCorvettesSunk += this.patrolCorvettesSunk;
            this.careerCatalinasDowned += this.patrolCatalinasDowned;
        }
        this.lastEventSummary =
            consolidated > 0
                ? `RADIO REPORT • +${formatTonnage(consolidated)}`
                : 'PATROL LOST';
        this.lastEventBannerTimer = 5.0;

        this.patrolNumber++;
        this.resetPatrolCounters();
        this.saveCareer();
        return consolidated;
    }

    public getEntries(): readonly PatrolLogEntry[] {
        return this.entries;
    }

    public fillSnapshot(out: PatrolScoreSnapshot): void {
        out.patrolNumber = this.patrolNumber;
        out.patrolTonnage = this.patrolTonnage;
        out.careerTonnage = this.careerTonnage;
        out.bestPatrolTonnage = this.bestPatrolTonnage;
        out.patrolShipsSunk = this.patrolShipsSunk;
        out.patrolCorvettesSunk = this.patrolCorvettesSunk;
        out.patrolCatalinasDowned = this.patrolCatalinasDowned;
        out.careerShipsSunk = this.careerShipsSunk;
        out.careerCorvettesSunk = this.careerCorvettesSunk;
        out.careerCatalinasDowned = this.careerCatalinasDowned;
        out.patrolTorpedoesFired = this.patrolTorpedoesFired;
        out.patrolTorpedoHits = this.patrolTorpedoHits;
        out.patrolShells88Fired = this.patrolShells88Fired;
        out.patrolShells88Hits = this.patrolShells88Hits;
        out.rankTitle = this.computeRankTitle(this.careerTonnage);
        out.lastEventBannerTimer = this.lastEventBannerTimer;
        out.lastEventSummary = this.lastEventSummary;
        out.logWriteHead = this.writeHead;
    }

    private computeRankTitle(tonnage: number): string {
        const ranks = BALANCE_CONFIG.scoring.ranks;
        let title: string = ranks[0].title;
        for (let i = 0; i < ranks.length; i++) {
            if (tonnage >= ranks[i].minTonnage) {
                title = ranks[i].title;
            }
        }
        return title;
    }

    private pushEntry(
        sectorLabel: string,
        targetLabel: string,
        weapon: KillWeaponKind,
        tonnage: number
    ): void {
        const slot = this.entries[this.writeHead];
        slot.used = true;
        slot.patrolNumber = this.patrolNumber;
        slot.sectorLabel = sectorLabel;
        slot.targetLabel = targetLabel;
        slot.weapon = weapon;
        slot.tonnage = tonnage;
        this.writeHead = (this.writeHead + 1) % PatrolLogbookSystem.MAX_LOG_ENTRIES;
    }

    private resetPatrolCounters(): void {
        this.patrolTonnage = 0;
        this.patrolShipsSunk = 0;
        this.patrolCorvettesSunk = 0;
        this.patrolCatalinasDowned = 0;
        this.patrolTorpedoesFired = 0;
        this.patrolTorpedoHits = 0;
        this.patrolShells88Fired = 0;
        this.patrolShells88Hits = 0;
    }

    private loadCareer(): void {
        try {
            const store = this.storage ?? window.localStorage;
            const raw = store.getItem(STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw) as Partial<PersistedCareerState>;
            if (typeof parsed.patrolNumber === 'number' && parsed.patrolNumber >= 1) {
                this.patrolNumber = Math.floor(parsed.patrolNumber);
            }
            if (typeof parsed.careerTonnage === 'number' && parsed.careerTonnage >= 0) {
                this.careerTonnage = Math.floor(parsed.careerTonnage);
            }
            if (typeof parsed.bestPatrolTonnage === 'number' && parsed.bestPatrolTonnage >= 0) {
                this.bestPatrolTonnage = Math.floor(parsed.bestPatrolTonnage);
            }
            if (typeof parsed.careerShipsSunk === 'number' && parsed.careerShipsSunk >= 0) {
                this.careerShipsSunk = Math.floor(parsed.careerShipsSunk);
            }
            if (typeof parsed.careerCorvettesSunk === 'number' && parsed.careerCorvettesSunk >= 0) {
                this.careerCorvettesSunk = Math.floor(parsed.careerCorvettesSunk);
            }
            if (
                typeof parsed.careerCatalinasDowned === 'number' &&
                parsed.careerCatalinasDowned >= 0
            ) {
                this.careerCatalinasDowned = Math.floor(parsed.careerCatalinasDowned);
            }
        } catch {
            // Navegação privada ou localStorage indisponível
        }
    }

    private saveCareer(): void {
        try {
            const data: PersistedCareerState = {
                patrolNumber: this.patrolNumber,
                careerTonnage: this.careerTonnage,
                bestPatrolTonnage: this.bestPatrolTonnage,
                careerShipsSunk: this.careerShipsSunk,
                careerCorvettesSunk: this.careerCorvettesSunk,
                careerCatalinasDowned: this.careerCatalinasDowned
            };
            const store = this.storage ?? window.localStorage;
            store.setItem(STORAGE_KEY, JSON.stringify(data));
        } catch {
            // Navegação privada ou quota excedida
        }
    }
}
