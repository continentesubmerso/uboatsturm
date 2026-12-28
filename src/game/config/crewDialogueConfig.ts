import { SubsystemId } from '../GameTypes';

export const CREW_DIALOGUE_COLORS = {
    critical: '#ff6b61',
    merchant: '#ffe082',
    success: '#6dff9e',
    warning: '#ff9f43',
    acoustic: '#7ce8ff',
    casualty: '#ff8a75',
    routine: '#d8e8f4',
    damageWarn: '#ffad42',
    damageCrit: '#ff4d4d',
    damageRepaired: '#5ce1e6'
} as const;

export const CREW_DIALOGUE = {
    catalinaSpotted2km: ['LOOKOUT: Catalina inbound!', 'BRIDGE: Enemy aircraft spotted!'],
    catalinaSpotted1km: ['LOOKOUT: Catalina at 1km', 'BRIDGE: Catalina at 1km!'],
    airAttack: ['BRIDGE: Air attack inbound!'],
    catalinaAttack: ['BRIDGE: Catalina attack!'],
    batteryCritical: ['ENGINES: Battery < 10% — Surface!'],
    batteryWarning: ['ENGINES: Battery below 50%'],
    periscopeWake: ['BRIDGE: Periscope wake visible'],
    patrolBoundary: ['BRIDGE: Patrol boundary!'],
    tdcLocked: ['TDC: Solution locked on target!'],
    torpedoHit: ['TORPEDO: Hit confirmed!'],
    deckGunHit: ['88mm: Hit confirmed!'],
    flakHit: ['20mm: Hit confirmed!'],
    catalinaShotDown: ['BRIDGE: Catalina shot down!'],
    catalinaEvaded: ['BRIDGE: Catalina evaded'],
    catalinaSuppressed: ['BRIDGE: Catalina suppressed; maneuver'],
    lorientResupplyComplete: ['LORIENT: U-Boat 100% resupplied'],
    hydrophoneMerchant: ['GHG: Merchant on hydrophone'],
    hydrophoneCorvette: ['GHG: Corvette on hydrophone'],
    hydrophoneConvoy: ['GHG: Convoy detected'],
    hydrophoneClosing: ['GHG: Contact closing'],
    periscopeContact: ['BRIDGE: Visual contact in periscope'],
    periscopeConvoy: ['BRIDGE: Convoy in periscope'],
    periscopeRising: ['BRIDGE: Raising periscope'],
    lorientApproach: ['BRIDGE: Approaching Lorient'],
    lorientSurface: ['LORIENT: Surface to dock'],
    lorientSlow: ['LORIENT: Reduce to STOPP or KF'],
    crewLost: ['BRIDGE: Crewman lost'],
    lastLookoutLost: ['BRIDGE: Lookouts down! No rangefinder'],
    flakAmmoEmpty: ['20mm: Magazine empty'],
    deckGunAmmoEmpty: ['88mm: Ammo depleted'],
    flakReload: ['20mm: Changing magazine'],
    deckGunReload: ['88mm: Reload complete'],
    lorientResupplying: ['LORIENT: Repair and resupply'],
    // Engineering / Damage Control
    dieselLeakDamaged: ['ENG: Diesel fuel leak!'],
    dieselLeakCritical: ['ENG: Heavy diesel leak! Head to Lorient!'],
    fuelEmpty: ['ENGINES: Diesel exhausted — on battery!'],
    batteryBankDamaged: ['ENG: Batteries damaged (max 60%)'],
    batteryBankCritical: ['ENG: Batteries critical (max 30%)!'],
    hullDamaged50mBlocked: ['ENG: Hull damaged — 50m locked!'],
    hullCriticalFlooding: ['ENG: Hull critical! Flooding — surface!'],
    sinkingByFlooding: ['BRIDGE: Total flooding — abandoning depth!'],
    rudderDamaged: ['HELM: Rudder damaged — pulling to side'],
    rudderCritical: ['HELM: Rudder critical! Early cavitation'],
    periscopeDamaged: ['BRIDGE: Periscope damaged — range reduced'],
    periscopeCritical: ['BRIDGE: Periscope destroyed! TDC offline'],
    enginesDamaged: ['ENGINES: Engines damaged — AK locked'],
    enginesCritical: ['ENGINES: Engines critical — KF/REV only'],
    ballastDamaged: ['ENG: Ballast damaged — Crash Dive offline'],
    ballastCritical: ['ENG: Hatch/ballast critical!'],
    hydrophoneDamaged: ['GHG: Hydrophone damaged — wide blind arc'],
    hydrophoneCritical: ['GHG: Hydrophone critical — sector static'],
    torpedoTubesDamaged: ['TORPEDOES: 2 tubes jammed'],
    torpedoTubesCritical: ['TORPEDOES: Only 1 tube operational!'],
    deckGunMechDamaged: ['88mm: Traverse damaged — slow slew'],
    deckGunMechCritical: ['88mm: Gun mechanically jammed!'],
    flakMechDamaged: ['20mm: Traverse damaged — slow slew'],
    flakMechCritical: ['20mm: Mount mechanically jammed!'],
    logbookMerchantSunk: ['LOGBOOK: Merchant sunk recorded'],
    logbookEscortOrAirSunk: ['LOGBOOK: Escort/aircraft kill recorded'],
    escalationTierUp: ['BRIDGE: Admiralty reinforced sector escorts — stay alert!']
} as const;

export type CrewDialogueId = keyof typeof CREW_DIALOGUE;

export function getCrewDialogue(id: CrewDialogueId): string {
    const lines = CREW_DIALOGUE[id];
    return lines[Math.floor(Math.random() * lines.length)];
}

export function formatLookoutDialogue(
    kind: 'freighter' | 'corvette',
    convoy: boolean,
    cardinalShort: string,
    twoLookouts: boolean
): string {
    const cardinal =
        cardinalShort === 'NORTHWEST' ? 'NW' :
        cardinalShort === 'NORTHEAST' ? 'NE' :
        cardinalShort === 'SOUTHEAST' ? 'SE' :
        cardinalShort === 'SOUTHWEST' ? 'SW' :
        cardinalShort === 'NORTH' ? 'N' :
        cardinalShort === 'EAST' ? 'E' :
        cardinalShort === 'SOUTH' ? 'S' : 'W';
    const contact = convoy ? 'Convoy' : kind === 'corvette' ? 'Corvette' : 'Merchant';
    const range = kind === 'corvette'
        ? twoLookouts ? '1km' : '500m'
        : twoLookouts ? '2km' : '1km';
    return `LOOKOUT: ${contact} ${cardinal} (${range})`;
}

export function formatHorizonSmokeDialogue(cardinalShort: string): string {
    const cardinal =
        cardinalShort === 'NORTHWEST' ? 'NW' :
        cardinalShort === 'NORTHEAST' ? 'NE' :
        cardinalShort === 'SOUTHEAST' ? 'SE' :
        cardinalShort === 'SOUTHWEST' ? 'SW' :
        cardinalShort === 'NORTH' ? 'N' :
        cardinalShort === 'EAST' ? 'E' :
        cardinalShort === 'SOUTH' ? 'S' : 'W';
    return `LOOKOUT: Smoke on horizon ${cardinal}`;
}

const SUBSYSTEM_LABELS: Record<SubsystemId, string> = {
    [SubsystemId.PRESSURE_HULL]: 'Pressure hull',
    [SubsystemId.DIESEL_TANKS]: 'Diesel tanks',
    [SubsystemId.ENGINES]: 'Engines',
    [SubsystemId.RUDDER_PROPELLERS]: 'Rudder/propellers',
    [SubsystemId.BATTERY_BANKS]: 'Battery banks',
    [SubsystemId.BALLAST_HATCH]: 'Ballast/hatch',
    [SubsystemId.HYDROPHONE]: 'Hydrophone',
    [SubsystemId.TORPEDO_TUBES]: 'Torpedo tubes',
    [SubsystemId.PERISCOPE]: 'Periscope',
    [SubsystemId.DECK_GUN_88]: '88mm deck gun',
    [SubsystemId.FLAK_20]: '20mm FlaK'
};

export function formatFloodingMilestoneDialogue(milestonePct: number): string {
    return `ENG: Flooding at ${milestonePct}%!`;
}

export function formatContainmentDialogue(
    phase: 'start' | 'half' | 'done',
    id: SubsystemId
): string {
    const label = SUBSYSTEM_LABELS[id];
    if (phase === 'start') return `ENG: Containing ${label}...`;
    if (phase === 'half') return `ENG: ${label} 50% contained`;
    return `ENG: ${label} contained!`;
}
