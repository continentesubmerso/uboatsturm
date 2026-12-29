import { ATLANTIC_GEO } from '../entities/AtlanticGeography';
import {
    MULTIPLAYER_MAX_PLAYERS,
    MULTIPLAYER_SPAWN_CLEARANCE_RADIUS_M,
    MULTIPLAYER_SPAWN_PROTECTION_SEC,
    MULTIPLAYER_SPAWN_SLOTS
} from '../net/MultiplayerRules';
import {
    CATALINA_BOMB_OVERFLIGHT_RANGE_M,
    CATALINA_HITS_TO_SHOOT_DOWN,
    CATALINA_HITS_TO_SUPPRESS,
    CATALINA_INITIAL_SPAWN_DELAY_SEC,
    CATALINA_RESPAWN_MAX_SEC,
    CATALINA_RESPAWN_MIN_SEC,
    CATALINA_STRAFE_END_DIST_M,
    CATALINA_STRAFE_START_DIST_M,
    CORVETTE_ACCURACY_CLOSE_HIT_CHANCE,
    CORVETTE_ACCURACY_CLOSE_RANGE_M,
    CORVETTE_ACCURACY_FAR_HIT_CHANCE,
    CORVETTE_CHASE_RANGES_M,
    CORVETTE_GUN_ENGAGE_RANGE_M,
    CORVETTE_HIT_SCATTER_M,
    CORVETTE_MISS_MAX_OFFSET_M,
    CORVETTE_MISS_MIN_OFFSET_M,
    CORVETTE_PURSUIT_STANDOFF_M,
    CORVETTE_PURSUIT_TURN_RATE_RAD,
    CORVETTE_RELOAD_MULTS,
    CORVETTE_SALVO_COOLDOWN_MAX_SEC,
    CORVETTE_SALVO_COOLDOWN_MIN_SEC,
    DIESEL_CAPACITY_LITERS,
    DIESEL_CAPACITY_MULT,
    FF_FLAK20_CREW_CASUALTY_CHANCE,
    FF_FLAK20_FLOOD_PCT,
    FF_GUN88_CREW_CASUALTY_CHANCE,
    FF_GUN88_FLOOD_PCT,
    FF_HIT_TOLERANCE_EXTRA_M,
    FF_HUNTED_THRESHOLD,
    FF_PENALTY_GRT_PER_HIT,
    FF_REHABILITATED_POINTS,
    FF_RENEGADE_THRESHOLD,
    FF_RESET_INTERVAL_SEC,
    FF_TORPEDO_FLOOD_PCT,
    FF_TORPEDO_SUBSYSTEM_HITS,
    INITIAL_ENCOUNTER_DIST_M,
    MAX_CATALINAS,
    MAX_CORVETTES,
    MAX_FREIGHTERS,
    MIN_ENCOUNTER_SPAWN_DIST_M
} from '../net/sharedConstants';

interface BalanceConfiguration {
    /** Movement limits, dive rates and fixed weapon tuning. */
    submarine: {
        maxAheadMps: number;
        maxAheadKnots: number;
        maxRudderDeg: number;
        maxTurnRateDegPerSec: number;
        normalVerticalRateMps: number;
        crashDiveVerticalRateMps: number;
        emergencySurfacingVerticalRateMps: number;
        minEmergencyRechargePct: number;
        torpedoes: {
            tubeCount: number;
            maxTotal: number;
            tubeReloadSec: number;
            fireIntervalSec: number;
        };
        deckGun88: {
            maxAmmo: number;
            reloadSec: number;
            slewRateDegPerSec: number;
            rangeSlewMps: number;
            maxArcDeg: number;
            minRangeM: number;
            maxRangeM: number;
        };
        flak20: {
            maxAmmo: number;
            magazineSize: number;
            fireIntervalSec: number;
            reloadSecTwoCrew: number;
            reloadSecOneCrew: number;
            slewRateDegPerSec: number;
            elevRateDegPerSec: number;
            minElevDeg: number;
            maxElevDeg: number;
            muzzleSpeedMps: number;
            gravityMps2: number;
            maxRangeM: number;
            hitsToSuppress: number;
            hitsToShootDown: number;
            towerBlockAzimuthDeg: number;
            towerBlockMaxElevDeg: number;
        };
    };
    /** Boarding and descent/ascent timing for exposed crew. */
    crew: {
        hatchTransition: {
            normal: { durationSec: number; staggerSec: number };
            urgent: { durationSec: number; staggerSec: number };
        };
    };
    /** Tactical display range, TDC lock time and hydrophone blind sector. */
    sensors: {
        compassVesselDistanceM: number;
        visualHorizonMaxDistM: number;
        visualIdentifyDistM: number;
        visualHysteresisM: number;
        periscopeTdcLockSec: number;
        hydrophoneBlindZoneStartDeg: number;
        hydrophoneBlindZoneEndDeg: number;
    };
    /** Lorient harbor safety, docking ring and servicing time. */
    lorient: {
        safeZoneRadiusM: number;
        dockRingRadiusM: number;
        resupplyDurationSec: number;
    };
    /** Systemic damage, fuel autonomy, flooding and sea containment repair. */
    damage: {
        dieselCapacityLiters: number;
        dieselCapacityMult: number;
        fuelBurnPctPerSec: {
            ZURUCK: number;
            STOPP: number;
            KF: number;
            HF: number;
            AK: number;
        };
        damagedLeakPctPerSec: number;
        criticalLeakPctPerSec: number;
        oilSlickAiDetectMult: number;
        batteryCeilingPct: readonly [number, number, number];
        batteryDrainMult: readonly [number, number, number];
        criticalFloodPctPerSec: number;
        containmentDrainPctPerSec: number;
        repeatCriticalFloodMin: number;
        repeatCriticalFloodMax: number;
        rudderDamagedBiasDeg: number;
        rudderCriticalBiasDeg: number;
        ballastDamagedVerticalFactor: number;
        ballastCriticalRetractMult: number;
        hydrophoneDamagedBlindStartDeg: number;
        hydrophoneDamagedBlindEndDeg: number;
        periscopeDamagedRangeM: number;
        periscopeDamagedTdcLockSec: number;
        weaponDamagedSlewFactor: number;
        containmentRepairMinSec: number;
        containmentRepairMaxSec: number;
    };
    /** Naval logbook (Kriegstagebuch) GRT scoring, Lorient bonuses and career ranks. */
    scoring: {
        merchantMinGrt: number;
        merchantMaxGrt: number;
        usCoastConvoyMult: number;
        corvetteBaseGrt: number;
        corvetteEscortBonusGrt: number;
        catalinaGrt: number;
        lorientSafeReturnBonus: number;
        lorientFullCrewBonus: number;
        lossRadioReportRatio: number;
        ranks: ReadonlyArray<{ minTonnage: number; title: string }>;
    };
    /** Lorient start, fixed convoy routes and PBY Catalina unlock/cooldowns. */
    encounters: {
        lorientSpawnX: number;
        lorientSpawnZ: number;
        lorientSpawnHeadingDeg: number;
        initialEncounterDistM: number;
        maxFreighters: number;
        maxCorvettes: number;
        maxCatalinas: number;
        catalinaStaggerSec: number;
        escalation: ReadonlyArray<{
            maxCorvettes: number;
            maxCatalinas: number;
            minConvoyEscorts: number;
            maxConvoyEscorts: number;
            corvetteReloadMult: number;
            corvetteChaseRangeM: number;
        }>;
        convoyLongitudinalSpacingMult: number;
        convoyLateralSpacingMult: number;
        routeShiftMinM: number;
        routeShiftMaxM: number;
        routeRespawnCooldownSec: number;
        routePendingRecheckSec: number;
        convoyRespawnMinDistM: number;
        minSurfaceSpawnDistanceM: number;
        maxSurfaceSpawnDistanceM: number;
        surfaceDespawnDistanceM: number;
        catalinaInitialSpawnDelaySec: number;
        catalinaReattackDelaySec: number;
        catalinaOutboundStraightDistM: number;
        catalinaReengageTurnRateRadSec: number;
        catalinaReengageAlignTolDeg: number;
        catalinaShotDownMinSec: number;
        catalinaShotDownMaxSec: number;
        corvette: {
            gunEngageRangeM: number;
            accuracyCloseRangeM: number;
            accuracyCloseHitChance: number;
            accuracyFarHitChance: number;
            hitScatterM: number;
            missMinOffsetM: number;
            missMaxOffsetM: number;
            pursuitStandoffM: number;
            pursuitTurnRateRad: number;
            salvoCooldownMinSec: number;
            salvoCooldownMaxSec: number;
        };
        catalina: {
            strafeStartDistM: number;
            strafeEndDistM: number;
            bombOverflightRangeM: number;
        };
    };
    /** Multiplayer coop settings and safe Lorient spawn slots (slots 0..4). */
    multiplayer: {
        maxPlayers: number;
        spawnProtectionSec: number;
        spawnClearanceRadiusM: number;
        spawnSlots: ReadonlyArray<{ x: number; z: number; headingDeg: number }>;
        friendlyFire: {
            penaltyGrtPerHit: number;
            resetIntervalSec: number;
            renegadeThreshold: number;
            huntedThreshold: number;
            rehabilitatedPoints: number;
            hitToleranceExtraM: number;
            weaponDamage: {
                torpedoFloodPct: number;
                torpedoSubsystemHits: number;
                gun88FloodPct: number;
                gun88CrewCasualtyChance: number;
                flak20FloodPct: number;
                flak20CrewCasualtyChance: number;
            };
        };
    };
}

/** Gameplay tuning values; structural geometry dimensions remain in their builders. */
export const BALANCE_CONFIG = {
    submarine: {
        maxAheadMps: 16.8,
        maxAheadKnots: 17,
        maxRudderDeg: 35,
        maxTurnRateDegPerSec: 18,
        normalVerticalRateMps: 6.8,
        crashDiveVerticalRateMps: 8.8,
        emergencySurfacingVerticalRateMps: 9.5,
        minEmergencyRechargePct: 20,
        torpedoes: {
            tubeCount: 4,
            maxTotal: 14,
            tubeReloadSec: 6.0,
            fireIntervalSec: 0.55
        },
        deckGun88: {
            maxAmmo: 40,
            reloadSec: 3.6,
            slewRateDegPerSec: 14,
            rangeSlewMps: 210,
            maxArcDeg: 142,
            minRangeM: 38,
            maxRangeM: 860
        },
        flak20: {
            maxAmmo: 240,
            magazineSize: 20,
            fireIntervalSec: 0.14,
            reloadSecTwoCrew: 2.0,
            reloadSecOneCrew: 4.2,
            slewRateDegPerSec: 68,
            elevRateDegPerSec: 58,
            minElevDeg: -5,
            maxElevDeg: 80,
            muzzleSpeedMps: 620,
            gravityMps2: 18,
            maxRangeM: 2000,
            hitsToSuppress: CATALINA_HITS_TO_SUPPRESS,
            hitsToShootDown: CATALINA_HITS_TO_SHOOT_DOWN,
            towerBlockAzimuthDeg: 22,
            towerBlockMaxElevDeg: 18
        }
    },
    crew: {
        hatchTransition: {
            normal: { durationSec: 1.32, staggerSec: 0.21 },
            urgent: { durationSec: 0.75, staggerSec: 0.09 }
        }
    },
    sensors: {
        compassVesselDistanceM: 950,
        visualHorizonMaxDistM: 1200,
        visualIdentifyDistM: 950,
        visualHysteresisM: 50,
        periscopeTdcLockSec: 2.4,
        hydrophoneBlindZoneStartDeg: 160,
        hydrophoneBlindZoneEndDeg: 200
    },
    lorient: {
        safeZoneRadiusM: ATLANTIC_GEO.LORIENT_SAFE_RADIUS_M,
        dockRingRadiusM: ATLANTIC_GEO.LORIENT_DOCK_RADIUS_M,
        resupplyDurationSec: 3.5
    },
    damage: {
        dieselCapacityLiters: DIESEL_CAPACITY_LITERS,
        dieselCapacityMult: DIESEL_CAPACITY_MULT,
        fuelBurnPctPerSec: {
            ZURUCK: 0.045,
            STOPP: 0.008,
            KF: 0.04,
            HF: 0.09,
            AK: 0.16
        },
        damagedLeakPctPerSec: 0.22,
        criticalLeakPctPerSec: 0.65,
        oilSlickAiDetectMult: 1.35,
        batteryCeilingPct: [100, 60, 30],
        batteryDrainMult: [1.0, 1.35, 1.8],
        criticalFloodPctPerSec: 1.45,
        containmentDrainPctPerSec: 0.85,
        repeatCriticalFloodMin: 15,
        repeatCriticalFloodMax: 25,
        rudderDamagedBiasDeg: 9,
        rudderCriticalBiasDeg: 16,
        ballastDamagedVerticalFactor: 0.6,
        ballastCriticalRetractMult: 1.75,
        hydrophoneDamagedBlindStartDeg: 115,
        hydrophoneDamagedBlindEndDeg: 245,
        periscopeDamagedRangeM: 550,
        periscopeDamagedTdcLockSec: 4.8,
        weaponDamagedSlewFactor: 0.6,
        containmentRepairMinSec: 12,
        containmentRepairMaxSec: 18
    },
    scoring: {
        merchantMinGrt: 4200,
        merchantMaxGrt: 6800,
        usCoastConvoyMult: 1.25,
        corvetteBaseGrt: 925,
        corvetteEscortBonusGrt: 1200,
        catalinaGrt: 1500,
        lorientSafeReturnBonus: 0.2,
        lorientFullCrewBonus: 0.25,
        lossRadioReportRatio: 0.5,
        ranks: [
            { minTonnage: 0, title: 'Oberleutnant zur See' },
            { minTonnage: 25000, title: 'Kapitänleutnant' },
            { minTonnage: 75000, title: 'Korvettenkapitän' },
            { minTonnage: 150000, title: 'Fregattenkapitän' },
            { minTonnage: 300000, title: 'Kapitän zur See' }
        ]
    },
    encounters: {
        lorientSpawnX: MULTIPLAYER_SPAWN_SLOTS[0].x,
        lorientSpawnZ: MULTIPLAYER_SPAWN_SLOTS[0].z,
        lorientSpawnHeadingDeg: 270,
        initialEncounterDistM: INITIAL_ENCOUNTER_DIST_M,
        maxFreighters: MAX_FREIGHTERS,
        maxCorvettes: MAX_CORVETTES,
        maxCatalinas: MAX_CATALINAS,
        catalinaStaggerSec: 7.5,
        escalation: [
            {
                maxCorvettes: 2,
                maxCatalinas: 1,
                minConvoyEscorts: 0,
                maxConvoyEscorts: 1,
                corvetteReloadMult: CORVETTE_RELOAD_MULTS[0],
                corvetteChaseRangeM: CORVETTE_CHASE_RANGES_M[0]
            },
            {
                maxCorvettes: 3,
                maxCatalinas: 2,
                minConvoyEscorts: 1,
                maxConvoyEscorts: 1,
                corvetteReloadMult: CORVETTE_RELOAD_MULTS[1],
                corvetteChaseRangeM: CORVETTE_CHASE_RANGES_M[1]
            },
            {
                maxCorvettes: 4,
                maxCatalinas: 2,
                minConvoyEscorts: 1,
                maxConvoyEscorts: 2,
                corvetteReloadMult: CORVETTE_RELOAD_MULTS[2],
                corvetteChaseRangeM: CORVETTE_CHASE_RANGES_M[2]
            },
            {
                maxCorvettes: 4,
                maxCatalinas: 3,
                minConvoyEscorts: 1,
                maxConvoyEscorts: 2,
                corvetteReloadMult: CORVETTE_RELOAD_MULTS[3],
                corvetteChaseRangeM: CORVETTE_CHASE_RANGES_M[3]
            }
        ],
        convoyLongitudinalSpacingMult: 3.1,
        convoyLateralSpacingMult: 4.0,
        routeShiftMinM: 280,
        routeShiftMaxM: 650,
        routeRespawnCooldownSec: 8.0,
        routePendingRecheckSec: 2.5,
        convoyRespawnMinDistM: 2200,
        minSurfaceSpawnDistanceM: MIN_ENCOUNTER_SPAWN_DIST_M,
        maxSurfaceSpawnDistanceM: 2450,
        surfaceDespawnDistanceM: 2850,
        catalinaInitialSpawnDelaySec: CATALINA_INITIAL_SPAWN_DELAY_SEC,
        catalinaReattackDelaySec: 15.0,
        catalinaOutboundStraightDistM: 600,
        catalinaReengageTurnRateRadSec: 0.34,
        catalinaReengageAlignTolDeg: 5,
        catalinaShotDownMinSec: CATALINA_RESPAWN_MIN_SEC,
        catalinaShotDownMaxSec: CATALINA_RESPAWN_MAX_SEC,
        corvette: {
            gunEngageRangeM: CORVETTE_GUN_ENGAGE_RANGE_M,
            accuracyCloseRangeM: CORVETTE_ACCURACY_CLOSE_RANGE_M,
            accuracyCloseHitChance: CORVETTE_ACCURACY_CLOSE_HIT_CHANCE,
            accuracyFarHitChance: CORVETTE_ACCURACY_FAR_HIT_CHANCE,
            hitScatterM: CORVETTE_HIT_SCATTER_M,
            missMinOffsetM: CORVETTE_MISS_MIN_OFFSET_M,
            missMaxOffsetM: CORVETTE_MISS_MAX_OFFSET_M,
            pursuitStandoffM: CORVETTE_PURSUIT_STANDOFF_M,
            pursuitTurnRateRad: CORVETTE_PURSUIT_TURN_RATE_RAD,
            salvoCooldownMinSec: CORVETTE_SALVO_COOLDOWN_MIN_SEC,
            salvoCooldownMaxSec: CORVETTE_SALVO_COOLDOWN_MAX_SEC
        },
        catalina: {
            strafeStartDistM: CATALINA_STRAFE_START_DIST_M,
            strafeEndDistM: CATALINA_STRAFE_END_DIST_M,
            bombOverflightRangeM: CATALINA_BOMB_OVERFLIGHT_RANGE_M
        }
    },
    multiplayer: {
        maxPlayers: MULTIPLAYER_MAX_PLAYERS,
        spawnProtectionSec: MULTIPLAYER_SPAWN_PROTECTION_SEC,
        spawnClearanceRadiusM: MULTIPLAYER_SPAWN_CLEARANCE_RADIUS_M,
        spawnSlots: MULTIPLAYER_SPAWN_SLOTS,
        friendlyFire: {
            penaltyGrtPerHit: FF_PENALTY_GRT_PER_HIT,
            resetIntervalSec: FF_RESET_INTERVAL_SEC,
            renegadeThreshold: FF_RENEGADE_THRESHOLD,
            huntedThreshold: FF_HUNTED_THRESHOLD,
            rehabilitatedPoints: FF_REHABILITATED_POINTS,
            hitToleranceExtraM: FF_HIT_TOLERANCE_EXTRA_M,
            weaponDamage: {
                torpedoFloodPct: FF_TORPEDO_FLOOD_PCT,
                torpedoSubsystemHits: FF_TORPEDO_SUBSYSTEM_HITS,
                gun88FloodPct: FF_GUN88_FLOOD_PCT,
                gun88CrewCasualtyChance: FF_GUN88_CREW_CASUALTY_CHANCE,
                flak20FloodPct: FF_FLAK20_FLOOD_PCT,
                flak20CrewCasualtyChance: FF_FLAK20_CREW_CASUALTY_CHANCE
            }
        }
    }
} as const satisfies BalanceConfiguration;
