/**
 * Tipos compartilhados entre a cena 3D (Game), as entidades e o HUD 2D.
 * Mantidos num módulo próprio para evitar importações circulares.
 */

import type { StageDepthConfig, ThrottleStage } from './PropulsionMatrix';

export type { StageDepthConfig, ThrottleStage };

export type ShipState = 'sailing' | 'damaged' | 'sinking' | 'sunk';

export const enum TargetVisibilityState {
    HIDDEN = 0,
    SILHOUETTE_SMOKE = 1,
    IDENTIFIED = 2
}

export type DepthState = 'SURFACE' | 'PERISCOPE' | 'DEEP';

export type GunnerCameraMode = 'ORBIT_3P' | 'GUNNER_88' | 'GUNNER_20';

export type DeckCrewState = 'MANNED' | 'RETRACTING' | 'STOWED' | 'MANNING';

export type CrewStationId =
    | 'lookout_port'
    | 'lookout_starboard'
    | 'gunner_pointer'
    | 'gunner_loader'
    | 'flak_gunner'
    | 'flak_loader';

export interface CrewStationStatus {
    id: CrewStationId;
    role: 'lookout' | 'gunner' | 'flak';
    active: boolean;
}

export type PropulsionMode = 'DIESEL' | 'ELECTRIC';

export type AtlanticZoneId =
    | 'MID_ATLANTIC'
    | 'US_COAST'
    | 'BISCAY_CHANNEL'
    | 'LORIENT_HARBOR';

export interface LorientBaseStatus {
    bearingDeg: number;
    distanceM: number;
    inSafeZone: boolean;
    inDockRing: boolean;
    resupplyActive: boolean;
    resupplyProgress: number;
    needsResupply: boolean;
}

export interface ScreenProjection {
    x: number;
    y: number;
    visible: boolean;
}

export const enum SubsystemState {
    OK = 0,
    DAMAGED = 1,
    CRITICAL = 2
}

export const enum HullImpactZone {
    BOW = 0,
    TOWER = 1,
    AMIDSHIPS = 2,
    STERN = 3
}

export const enum SubsystemId {
    DIESEL_TANKS = 0,
    BATTERY_BANKS = 1,
    PRESSURE_HULL = 2,
    BALLAST_HATCH = 3,
    ENGINES = 4,
    RUDDER_PROPELLERS = 5,
    PERISCOPE = 6,
    HYDROPHONE = 7,
    TORPEDO_TUBES = 8,
    DECK_GUN_88 = 9,
    FLAK_20 = 10
}

export interface DamageReport {
    dieselTanks: SubsystemState;
    fuelPct: number;
    hasFuelLeak: boolean;
    batteryBanks: SubsystemState;
    pressureHull: SubsystemState;
    floodingPct: number;
    ballastHatch: SubsystemState;
    engines: SubsystemState;
    rudderPropellers: SubsystemState;
    rudderBiasDeg: number;
    periscope: SubsystemState;
    hydrophone: SubsystemState;
    torpedoTubes: SubsystemState;
    operationalTubes: number;
    deckGun88Mech: SubsystemState;
    flak20Mech: SubsystemState;
    activeRepairSubsystem: number;
    repairProgress01: number;
    isSinkingByFlooding: boolean;
}

export interface SubmarineTelemetry3D {
    throttleStage: ThrottleStage;
    stageConfig: StageDepthConfig;
    enginePower: number;
    rudderCommandDeg: number;
    rudderAngleDeg: number;
    speedKnots: number;
    headingDeg: number;
    depthM: number;
    depthCommandM: number;
    verticalSpeed: number;
    depthState: DepthState;
    propulsionMode: PropulsionMode;
    /** Carga da bateria entre 0 e 100 */
    batteryPct: number;
    /** Taxa líquida (%/s): positiva = recarregando, negativa = descarregando */
    batteryNetRate: number;
    /** Emersão de emergência ativa até recarregar o mínimo na superfície */
    emergencySurfacing: boolean;
    /** Relatório de danos sistêmicos (pré-alocado, Zero-GC) */
    damage: DamageReport;
    /** Mergulho rápido (Crash Dive) em andamento */
    crashDiving: boolean;
    /** Rastro de espuma visível na superfície em cota periscópica (manete > 30%) */
    periscopeWakeVis: boolean;
    /** Extensão física do mastro do periscópio (0 = recolhido na torre, 1 = erguido acima d'água) */
    periscopeExtension: number;
}

export interface TorpedoTubeStatus {
    /** Progresso de recarga de cada tubo (0 = vazio, 1 = pronto) */
    tubes: number[];
    readyCount: number;
    reserveCount: number;
    totalRemaining: number;
    maxTotal: number;
    canFire: boolean;
    allowedByDepth: boolean;
    operationalTubes: number;
}

export interface DeckGunStatus {
    reloadProgress: number;
    reloadRemainingSec: number;
    ammoRemaining: number;
    maxAmmo: number;
    canFire: boolean;
    allowedByDepth: boolean;
    crewState: DeckCrewState;
    activeGunners: number;
    isSlewing?: boolean;
    actualBearingDeg: number;
    desiredBearingDeg: number;
    rangeM: number;
}

export interface FlakGunStatus {
    ammoRemaining: number;
    maxAmmo: number;
    magazineAmmo: number;
    magazineSize: number;
    reloadProgress: number;
    reloadRemainingSec: number;
    canFire: boolean;
    allowedByDepth: boolean;
    crewState: DeckCrewState;
    activeGunners: number;
    isReloading: boolean;
    isBlockedByTower: boolean;
    actualAzimuthDeg: number;
    desiredAzimuthDeg: number;
    actualElevationDeg: number;
    desiredElevationDeg: number;
    effectiveRangeM: number;
    targetRelativeBearingDeg: number;
}

export type FlakHitResult = 'hit' | 'suppressed' | 'shotDown';

export interface TorpedoLaunchRequest {
    x: number;
    y: number;
    z: number;
    heading: number;
    speed: number;
}

export interface DeckGunFireRequest {
    muzzleX: number;
    muzzleY: number;
    muzzleZ: number;
    targetX: number;
    targetZ: number;
}

export interface FlakFireRequest {
    x: number;
    y: number;
    z: number;
    dirX: number;
    dirY: number;
    dirZ: number;
}

export interface SubmarineControllable {
    setThrottleStage(stage: ThrottleStage): void;
    getThrottleStage(): ThrottleStage;
    setRudderCommand(degrees: number): void;
    setDepthCommand(meters: number): void;
    triggerCrashDive(): void;
    setDeckGunManualAim(relativeBearingDeg: number, rangeM: number): void;
    setFlakManualAim(relativeAzimuthDeg: number, elevationDeg: number): void;
    setFlakTrigger(held: boolean): void;
    fireTorpedo(): boolean;
    fireDeckGun(): boolean;
    getTelemetry(): SubmarineTelemetry3D;
    getTorpedoStatus(): TorpedoTubeStatus;
    getDeckGunStatus(): DeckGunStatus;
    getFlakStatus(): FlakGunStatus;
}

export interface CompassMarker {
    id: string;
    kind:
        | 'freighter'
        | 'corvette'
        | 'unidentified'
        | 'hydro-merchant'
        | 'hydro-corvette'
        | 'catalina'
        | 'lorient';
    /** Rumo verdadeiro (000° a 359°) a partir do submarino */
    bearingDeg: number;
    /** Largura angular do contato (usado para arcos do hidrofone) */
    arcWidthDeg?: number;
    distanceM?: number;
    blinking?: boolean;
    highlighted?: boolean;
    visible?: boolean;
}

export interface HydrophoneContact {
    id: string;
    kind: 'merchant' | 'corvette';
    trueBearingDeg: number;
    relBearingDeg: number;
    arcWidthDeg: number;
    closingLabel: 'APROXIMANDO' | 'AFASTANDO' | 'ESTÁVEL';
    signalStrength: number;
}

export interface HydrophoneOverlayData {
    active: boolean;
    arcWidthDeg: number;
    subCenter: ScreenProjection;
    /** Pontos projetados do anel ao redor do submarino (0..359 em passos fixos relativos à proa) */
    ringPoints: Array<{ x: number; y: number; relDeg: number; trueDeg: number; visible: boolean }>;
    contacts: HydrophoneContact[];
    callout: string;
}

export interface PeriscopeTdcStatus {
    active: boolean;
    beamBearingDeg: number;
    lockProgress: number;
    isLocked: boolean;
    wakeVisible: boolean;
    targetScreen: ScreenProjection;
    bowScreen: ScreenProjection;
    leadScreen: ScreenProjection;
}

export interface CatalinaAlertStatus {
    active: boolean;
    inScene: boolean;
    phase: 'inactive' | 'approaching' | 'outbound_straight' | 'turn_to_reengage' | 'attacking' | 'departing' | 'crashing';
    suppressed: boolean;
    reactionRemainingSec: number;
    reactionTotalSec: number;
    bearingDeg: number;
    distanceM: number;
}

export interface LookoutSighting {
    id: string;
    kind: 'freighter' | 'corvette';
    name: string;
    bearingDeg: number;
    /** Ex: "AO NORTE", "A NORDESTE", "AO LESTE"... */
    cardinalPhrase: string;
    /** Ex: "NORTE", "NORDESTE", "LESTE"... */
    cardinalShort: string;
    distanceM: number;
    screenX: number;
    screenY: number;
    onScreen: boolean;
    dirX: number;
    dirY: number;
    sinceSpottedSec: number;
    identified?: boolean;
}

export interface ReticleTarget {
    kind: 'merchant' | 'corvette' | 'catalina';
    distanceMeters: number;
    /** Relative horizontal bearing from the optical reticle, in degrees. */
    bearingDeg: number;
}

export type KillWeaponKind = 'TORPEDO' | 'DECK_88' | 'FLAK_20' | 'OTHER';

export interface PatrolLogEntry {
    used: boolean;
    patrolNumber: number;
    sectorLabel: string;
    targetLabel: string;
    weapon: KillWeaponKind;
    tonnage: number;
}

export interface PatrolScoreSnapshot {
    patrolNumber: number;
    patrolTonnage: number;
    careerTonnage: number;
    bestPatrolTonnage: number;
    patrolShipsSunk: number;
    patrolCorvettesSunk: number;
    patrolCatalinasDowned: number;
    careerShipsSunk: number;
    careerCorvettesSunk: number;
    careerCatalinasDowned: number;
    patrolTorpedoesFired: number;
    patrolTorpedoHits: number;
    patrolShells88Fired: number;
    patrolShells88Hits: number;
    rankTitle: string;
    lastEventBannerTimer: number;
    lastEventSummary: string;
    logWriteHead: number;
}

export const SUB_FLAG_RENEGADE = 1 << 0;
export const SUB_FLAG_HUNTED = 1 << 1;
export const SUB_FLAG_HOST = 1 << 2;
export const SUB_FLAG_PERISCOPE_RAISED = 1 << 6;
export const SUB_FLAG_SPAWN_PROTECTED = 1 << 7;

export interface RemoteSubLabel {
    active: boolean;
    slotId: number;
    callsign: string;
    x: number;
    y: number;
    z: number;
    screenX: number;
    screenY: number;
    screenVisible: boolean;
    distM: number;
    depthState: DepthState;
    flags: number;
    metaVersion: number;
}

export interface CombatStatus {
    targetName: string;
    targetState: ShipState;
    targetDistance: number;
    targetHp: number;
    targetMaxHp: number;
    targetSpotted: boolean;
    /** Frase ativa do vigia 360° na superfície, ex: "CARGUEIRO AVISTADO AO NORTE" */
    lookoutNotice: string;
    lookoutSightings: LookoutSighting[];
    activeLookoutCount: number;
    /** Existe um ponto de interceptação ao alcance dos torpedos (e travado no TDC se em periscópio) */
    solutionAvailable: boolean;
    /** O rumo atual do submarino coloca o torpedo no caminho do alvo */
    hasSolution: boolean;
    shipsSunk: number;
    tonnage: number;
    compassMarkers: CompassMarker[];
    corvetteMarkers: CompassMarker[];
    hydrophone: HydrophoneOverlayData;
    tdc: PeriscopeTdcStatus;
    catalina: CatalinaAlertStatus;
    catalinaScreen: ScreenProjection;
    flakGun: FlakGunStatus;
    zoneId: AtlanticZoneId;
    zoneLabel: string;
    patrolBoundaryWarning: boolean;
    lorient: LorientBaseStatus;
    gunnerCameraMode: GunnerCameraMode;
    gunnerBlend: number;
    canEnterGunnerCam: boolean;
    canEnterFlakCam: boolean;
    gunnerTargetBearingDeg: number;
    reticleTarget: ReticleTarget | null;
    damage: DamageReport;
    score: PatrolScoreSnapshot;
    logEntries: readonly PatrolLogEntry[];
    remoteSubs: RemoteSubLabel[];
}

export interface CombatStatusProvider {
    getCombatStatus(): CombatStatus;
}

export interface CombatMessage {
    title: string;
    subtitle?: string;
    color?: string;
}

export const COMBAT_MESSAGE_EVENT = 'combat-message';
export const DEPTH_COMMAND_SYNC_EVENT = 'depth-command-sync';
export const HELP_PAUSE_EVENT = 'help-pause-changed';
export const GUNNER_CAMERA_MODE_EVENT = 'gunner-camera-mode';
export const CAMERA_DIRECTOR_INPUT_EVENT = 'camera-director-player-input';
