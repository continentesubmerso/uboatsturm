import { BALANCE_CONFIG } from '../config/balanceConfig';
import { floatBetween } from '../core/MathUtil';
import type { IEffects } from '../engine3d/Effects3D';
import {
    DamageReport,
    HullImpactZone,
    SubsystemId,
    SubsystemState
} from '../GameTypes';

export interface SubmarineDamageHost {
    readonly fx: IEffects;
    getPosition(): { x: number; y: number; z: number };
    getDepthCommandM(): number;
    setDepthCommandM(meters: number): void;
    cancelCrashDive(): void;
    capBatteryPct(maxPct: number): void;
    onDepthCommandForced?: (meters: number) => void;
}

/**
 * Modelo de dano de subsistemas, alagamento e vazamento de óleo do U-Boot.
 * Extraído de `Submarine3D` para facilitar aplicação autoritativa de `MSG_HIT`
 * no multiplayer.
 */
export class SubmarineDamageModel {
    public readonly report: DamageReport = {
        dieselTanks: SubsystemState.OK,
        fuelPct: 100,
        hasFuelLeak: false,
        batteryBanks: SubsystemState.OK,
        pressureHull: SubsystemState.OK,
        floodingPct: 0,
        ballastHatch: SubsystemState.OK,
        engines: SubsystemState.OK,
        rudderPropellers: SubsystemState.OK,
        rudderBiasDeg: 0,
        periscope: SubsystemState.OK,
        hydrophone: SubsystemState.OK,
        torpedoTubes: SubsystemState.OK,
        operationalTubes: 4,
        deckGun88Mech: SubsystemState.OK,
        flak20Mech: SubsystemState.OK,
        activeRepairSubsystem: -1,
        repairProgress01: 0,
        isSinkingByFlooding: false
    };

    private readonly host: SubmarineDamageHost;
    private readonly periscopeDepthM: number;
    private readonly deepDepthM: number;

    constructor(
        host: SubmarineDamageHost,
        periscopeDepthM: number,
        deepDepthM: number
    ) {
        this.host = host;
        this.periscopeDepthM = periscopeDepthM;
        this.deepDepthM = deepDepthM;
    }

    public getSubsystemState(id: SubsystemId): SubsystemState {
        const d = this.report;
        switch (id) {
            case SubsystemId.DIESEL_TANKS:
                return d.dieselTanks;
            case SubsystemId.BATTERY_BANKS:
                return d.batteryBanks;
            case SubsystemId.PRESSURE_HULL:
                return d.pressureHull;
            case SubsystemId.BALLAST_HATCH:
                return d.ballastHatch;
            case SubsystemId.ENGINES:
                return d.engines;
            case SubsystemId.RUDDER_PROPELLERS:
                return d.rudderPropellers;
            case SubsystemId.PERISCOPE:
                return d.periscope;
            case SubsystemId.HYDROPHONE:
                return d.hydrophone;
            case SubsystemId.TORPEDO_TUBES:
                return d.torpedoTubes;
            case SubsystemId.DECK_GUN_88:
                return d.deckGun88Mech;
            case SubsystemId.FLAK_20:
                return d.flak20Mech;
        }
    }

    public setSubsystemState(id: SubsystemId, state: SubsystemState): void {
        const d = this.report;
        switch (id) {
            case SubsystemId.DIESEL_TANKS:
                d.dieselTanks = state;
                d.hasFuelLeak = state >= SubsystemState.DAMAGED;
                break;
            case SubsystemId.BATTERY_BANKS:
                d.batteryBanks = state;
                this.host.capBatteryPct(BALANCE_CONFIG.damage.batteryCeilingPct[state]);
                break;
            case SubsystemId.PRESSURE_HULL:
                d.pressureHull = state;
                if (
                    state >= SubsystemState.DAMAGED &&
                    this.host.getDepthCommandM() >= this.deepDepthM
                ) {
                    this.host.setDepthCommandM(this.periscopeDepthM);
                    this.host.cancelCrashDive();
                    this.host.onDepthCommandForced?.(this.periscopeDepthM);
                }
                if (
                    state === SubsystemState.CRITICAL &&
                    this.host.getDepthCommandM() > 0
                ) {
                    this.host.setDepthCommandM(0);
                    this.host.cancelCrashDive();
                    this.host.onDepthCommandForced?.(0);
                }
                break;
            case SubsystemId.BALLAST_HATCH:
                d.ballastHatch = state;
                if (state >= SubsystemState.DAMAGED) {
                    this.host.cancelCrashDive();
                }
                break;
            case SubsystemId.ENGINES:
                d.engines = state;
                break;
            case SubsystemId.RUDDER_PROPELLERS:
                d.rudderPropellers = state;
                if (state === SubsystemState.OK) {
                    d.rudderBiasDeg = 0;
                } else {
                    const sign =
                        d.rudderBiasDeg !== 0
                            ? Math.sign(d.rudderBiasDeg)
                            : Math.random() < 0.5
                              ? -1
                              : 1;
                    d.rudderBiasDeg =
                        sign *
                        (state === SubsystemState.DAMAGED
                            ? BALANCE_CONFIG.damage.rudderDamagedBiasDeg
                            : BALANCE_CONFIG.damage.rudderCriticalBiasDeg);
                }
                break;
            case SubsystemId.PERISCOPE:
                d.periscope = state;
                break;
            case SubsystemId.HYDROPHONE:
                d.hydrophone = state;
                break;
            case SubsystemId.TORPEDO_TUBES:
                d.torpedoTubes = state;
                d.operationalTubes =
                    state === SubsystemState.OK
                        ? 4
                        : state === SubsystemState.DAMAGED
                          ? 2
                          : 1;
                break;
            case SubsystemId.DECK_GUN_88:
                d.deckGun88Mech = state;
                break;
            case SubsystemId.FLAK_20:
                d.flak20Mech = state;
                break;
        }
    }

    public addDirectFlooding(pct: number): void {
        if (pct <= 0) return;
        this.report.floodingPct = Math.min(100, this.report.floodingPct + pct);
        if (this.report.floodingPct >= 100) {
            this.report.isSinkingByFlooding = true;
        }
    }

    public applySubsystemDamage(
        zone: HullImpactZone,
        _source: 'corvette' | 'catalina' | 'grounding'
    ): { subsystem: SubsystemId; newState: SubsystemState; secondaryFlood: boolean } {
        const pos = this.host.getPosition();
        this.host.fx.bubbleBurst(pos.x, pos.y, pos.z, 22, 1.8);

        const r = Math.random();
        let sub: SubsystemId;
        if (zone === HullImpactZone.BOW) {
            sub =
                r < 0.48
                    ? SubsystemId.TORPEDO_TUBES
                    : r < 0.8
                      ? SubsystemId.DECK_GUN_88
                      : SubsystemId.PRESSURE_HULL;
        } else if (zone === HullImpactZone.TOWER) {
            sub =
                r < 0.38
                    ? SubsystemId.PERISCOPE
                    : r < 0.72
                      ? SubsystemId.FLAK_20
                      : SubsystemId.BALLAST_HATCH;
        } else if (zone === HullImpactZone.AMIDSHIPS) {
            sub =
                r < 0.34
                    ? SubsystemId.PRESSURE_HULL
                    : r < 0.62
                      ? SubsystemId.DIESEL_TANKS
                      : r < 0.84
                        ? SubsystemId.BATTERY_BANKS
                        : SubsystemId.HYDROPHONE;
        } else {
            sub =
                r < 0.52
                    ? SubsystemId.ENGINES
                    : r < 0.86
                      ? SubsystemId.RUDDER_PROPELLERS
                      : SubsystemId.PRESSURE_HULL;
        }

        const prev = this.getSubsystemState(sub);
        let secondaryFlood = false;
        if (prev === SubsystemState.CRITICAL) {
            const floodAdd = floatBetween(
                BALANCE_CONFIG.damage.repeatCriticalFloodMin,
                BALANCE_CONFIG.damage.repeatCriticalFloodMax
            );
            this.report.floodingPct = Math.min(100, this.report.floodingPct + floodAdd);
            secondaryFlood = true;
            const adj: SubsystemId =
                sub === SubsystemId.PRESSURE_HULL
                    ? SubsystemId.DIESEL_TANKS
                    : SubsystemId.PRESSURE_HULL;
            if (this.getSubsystemState(adj) < SubsystemState.CRITICAL) {
                this.setSubsystemState(
                    adj,
                    (this.getSubsystemState(adj) + 1) as SubsystemState
                );
            }
            return {
                subsystem: sub,
                newState: SubsystemState.CRITICAL,
                secondaryFlood
            };
        }

        const next = (prev + 1) as SubsystemState;
        this.setSubsystemState(sub, next);
        return { subsystem: sub, newState: next, secondaryFlood };
    }
}
