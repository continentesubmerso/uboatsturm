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
        catalinaUnlockMerchantsSunk: number;
        catalinaReattackDelaySec: number;
        catalinaOutboundStraightDistM: number;
        catalinaReengageTurnRateRadSec: number;
        catalinaReengageAlignTolDeg: number;
        catalinaShotDownMinSec: number;
        catalinaShotDownMaxSec: number;
    };
    /** Multiplayer coop settings and safe Lorient spawn slots (slots 0..4). */
    multiplayer: {
        maxPlayers: number;
        spawnProtectionSec: number;
        spawnClearanceRadiusM: number;
        spawnSlots: ReadonlyArray<{ x: number; z: number; headingDeg: number }>;
        friendlyFire: {
            penaltyGrtPerHit: number;
            decayIntervalSec: number;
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
            hitsToSuppress: 4,
            hitsToShootDown: 12,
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
        compassVesselDistanceM: 900,
        periscopeTdcLockSec: 2.4,
        hydrophoneBlindZoneStartDeg: 160,
        hydrophoneBlindZoneEndDeg: 200
    },
    lorient: {
        safeZoneRadiusM: 600,
        dockRingRadiusM: 88,
        resupplyDurationSec: 3.5
    },
    damage: {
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
        periscopeDamagedRangeM: 750,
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
        lorientSpawnX: 920,
        lorientSpawnZ: 450,
        lorientSpawnHeadingDeg: 270,
        initialEncounterDistM: 1000,
        maxFreighters: 8,
        maxCorvettes: 4,
        maxCatalinas: 3,
        catalinaStaggerSec: 7.5,
        escalation: [
            {
                maxCorvettes: 2,
                maxCatalinas: 1,
                minConvoyEscorts: 0,
                maxConvoyEscorts: 1,
                corvetteReloadMult: 1.0,
                corvetteChaseRangeM: 440
            },
            {
                maxCorvettes: 3,
                maxCatalinas: 2,
                minConvoyEscorts: 1,
                maxConvoyEscorts: 1,
                corvetteReloadMult: 0.92,
                corvetteChaseRangeM: 490
            },
            {
                maxCorvettes: 4,
                maxCatalinas: 2,
                minConvoyEscorts: 1,
                maxConvoyEscorts: 2,
                corvetteReloadMult: 0.84,
                corvetteChaseRangeM: 540
            },
            {
                maxCorvettes: 4,
                maxCatalinas: 3,
                minConvoyEscorts: 1,
                maxConvoyEscorts: 2,
                corvetteReloadMult: 0.74,
                corvetteChaseRangeM: 600
            }
        ],
        convoyLongitudinalSpacingMult: 3.1,
        convoyLateralSpacingMult: 4.0,
        routeShiftMinM: 280,
        routeShiftMaxM: 650,
        routeRespawnCooldownSec: 8.0,
        routePendingRecheckSec: 2.5,
        convoyRespawnMinDistM: 2200,
        minSurfaceSpawnDistanceM: 2200,
        maxSurfaceSpawnDistanceM: 2650,
        surfaceDespawnDistanceM: 2850,
        catalinaUnlockMerchantsSunk: 3,
        catalinaReattackDelaySec: 15.0,
        catalinaOutboundStraightDistM: 600,
        catalinaReengageTurnRateRadSec: 0.34,
        catalinaReengageAlignTolDeg: 5,
        catalinaShotDownMinSec: 300,
        catalinaShotDownMaxSec: 540
    },
    multiplayer: {
        maxPlayers: 5,
        spawnProtectionSec: 10,
        spawnClearanceRadiusM: 60,
        spawnSlots: [
            { x: 1000, z: 450, headingDeg: 270 },
            { x: 1040, z: 370, headingDeg: 270 },
            { x: 1040, z: 530, headingDeg: 270 },
            { x: 1080, z: 290, headingDeg: 270 },
            { x: 1080, z: 610, headingDeg: 270 }
        ],
        friendlyFire: {
            penaltyGrtPerHit: 500,
            decayIntervalSec: 120,
            renegadeThreshold: 6,
            huntedThreshold: 10,
            rehabilitatedPoints: 3,
            hitToleranceExtraM: 4,
            weaponDamage: {
                torpedoFloodPct: 75,
                torpedoSubsystemHits: 2,
                gun88FloodPct: 22,
                gun88CrewCasualtyChance: 0.42,
                flak20FloodPct: 2,
                flak20CrewCasualtyChance: 0.55
            }
        }
    }
} as const satisfies BalanceConfiguration;
