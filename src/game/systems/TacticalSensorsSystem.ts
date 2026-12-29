import Phaser from 'phaser';
import { ArcadeWorld3D } from '../engine3d/ArcadeWorld3D';
import { Catalina3D } from '../entities/Catalina3D';
import { Corvette3D } from '../entities/Corvette3D';
import { Submarine3D } from '../entities/Submarine3D';
import { TargetShip3D } from '../entities/TargetShip3D';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import {
    LOOKOUT_360_RANGE_M,
    LOOKOUT_CORVETTE_RANGE_M
} from '../net/sharedConstants';
import {
    CREW_DIALOGUE_COLORS,
    formatLookoutDialogue
} from '../config/crewDialogueConfig';
import {
    CombatMessage,
    CompassMarker,
    DepthState,
    HydrophoneContact,
    HydrophoneOverlayData,
    LookoutSighting,
    LorientBaseStatus,
    SubsystemState,
    TargetVisibilityState
} from '../GameTypes';
import type { TrackableSurfaceVessel } from './AtlanticEncounterDirector';

const CARDINAL_TABLE: ReadonlyArray<{ phrase: string; short: string }> = [
    { phrase: 'TO THE NORTH', short: 'NORTH' },
    { phrase: 'TO THE NORTHEAST', short: 'NORTHEAST' },
    { phrase: 'TO THE EAST', short: 'EAST' },
    { phrase: 'TO THE SOUTHEAST', short: 'SOUTHEAST' },
    { phrase: 'TO THE SOUTH', short: 'SOUTH' },
    { phrase: 'TO THE SOUTHWEST', short: 'SOUTHWEST' },
    { phrase: 'TO THE WEST', short: 'WEST' },
    { phrase: 'TO THE NORTHWEST', short: 'NORTHWEST' }
];

function bearingToCardinal(bearingDeg: number): {
    phrase: string;
    short: string;
} {
    const idx = Math.round(Phaser.Math.Wrap(bearingDeg, 0, 360) / 45) % 8;
    return CARDINAL_TABLE[idx];
}

export function computeTrueBearingDeg(
    subX: number,
    subZ: number,
    tx: number,
    tz: number
): number {
    return Phaser.Math.Wrap(
        Phaser.Math.RadToDeg(Math.atan2(tx - subX, -(tz - subZ))),
        0,
        360
    );
}

/**
 * Sensores táticos do U-Boot (Zero-GC com buffers pré-alocados):
 * - Vigia 360° na superfície (projeção em tela / borda direcional e alertas cardeais em PT-BR)
 * - Suporte de detecção óptica em periscópio (15m) para corvetas e cargueiros
 * - Hidrofone GHG em 50m (anel de 72 pontos, zona cega 160°..200° e taxa de aproximação)
 * - Montagem de marcadores da bússola horizontal
 */
export class TacticalSensorsSystem {
    /** Alcance de observação em 360° do vigia na ponte calibrado com o horizonte do Atlântico */
    public static readonly LOOKOUT_360_RANGE_M = LOOKOUT_360_RANGE_M;
    public static readonly LOOKOUT_CORVETTE_RANGE_M = LOOKOUT_CORVETTE_RANGE_M;
    private static readonly HYDRO_RING_STEP_DEG = 5;
    private static readonly HYDRO_RING_COUNT = 360 / TacticalSensorsSystem.HYDRO_RING_STEP_DEG;

    private static readonly compareSightingsByDist = (
        a: LookoutSighting,
        b: LookoutSighting
    ): number => a.distanceM - b.distanceM;

    private readonly world3d: ArcadeWorld3D;
    private readonly projScratch = { x: 0, y: 0, visible: false };
    private readonly dirProjScratch = {
        x: 0,
        y: 0,
        inFront: false,
        onScreen: false,
        dirX: 0,
        dirY: 0
    };
    private readonly lookoutFreighterIds: string[] = [];
    private readonly lookoutCorvetteIds: string[] = [];
    private readonly freighterVisualIds: string[] = [];
    private readonly corvetteVisualIds: string[] = [];
    private readonly hydroMerchantIds: string[] = [];
    private readonly hydroCorvetteIds: string[] = [];
    private readonly hydroCompassMerchantIds: string[] = [];
    private readonly hydroCompassCorvetteIds: string[] = [];
    private readonly catalinaAlertIds: string[] = [];

    private targetSpotted = false;
    private lookoutReadyTimer = 0.55;
    private readonly freighterAnnounced: boolean[] = [];
    private readonly freighterVisState: TargetVisibilityState[] = [];
    private readonly freighterSpottedAge: number[] = [];
    private readonly corvetteAnnounced: boolean[] = [];
    private readonly corvetteVisState: TargetVisibilityState[] = [];
    private readonly corvetteSpottedAge: number[] = [];

    // Pools e buffers pré-alocados (Zero-GC por frame)
    private readonly lookoutSightingsPool: LookoutSighting[] = [];
    private readonly activeLookoutSightings: LookoutSighting[] = [];
    private readonly lookoutResultBuffer: {
        sightings: LookoutSighting[];
        notice: string;
    };

    private readonly hydroRingPoints: HydrophoneOverlayData['ringPoints'] = [];
    private readonly emptyRingPoints: HydrophoneOverlayData['ringPoints'] = [];
    private readonly hydroContactsPool: HydrophoneContact[] = [];
    private readonly activeHydroContacts: HydrophoneContact[] = [];
    private readonly hydroOverlayBuffer: HydrophoneOverlayData;

    private readonly compassMarkersPool: CompassMarker[] = [];
    private readonly activeCompassMarkers: CompassMarker[] = [];

    constructor(
        world3d: ArcadeWorld3D,
        maxFreighters: number,
        maxCorvettes: number,
        maxCatalinas = 1
    ) {
        this.world3d = world3d;

        for (let i = 0; i < maxFreighters; i++) {
            this.freighterAnnounced.push(false);
            this.freighterVisState.push(TargetVisibilityState.HIDDEN);
            this.freighterSpottedAge.push(0);
            this.lookoutFreighterIds.push(`lookout-freighter-${i}`);
            this.freighterVisualIds.push(`freighter-visual-${i}`);
            this.hydroMerchantIds.push(`merchant-${i}`);
            this.hydroCompassMerchantIds.push(`hydro-merchant-${i}`);
        }
        for (let i = 0; i < maxCorvettes; i++) {
            this.corvetteAnnounced.push(false);
            this.corvetteVisState.push(TargetVisibilityState.HIDDEN);
            this.corvetteSpottedAge.push(0);
            this.lookoutCorvetteIds.push(`lookout-corvette-${i}`);
            this.corvetteVisualIds.push(`corvette-visual-${i}`);
            this.hydroCorvetteIds.push(`corvette-${i}`);
            this.hydroCompassCorvetteIds.push(`hydro-corvette-${i}`);
        }
        for (let i = 0; i < maxCatalinas; i++) {
            this.catalinaAlertIds.push(`catalina-alert-${i}`);
        }

        const maxVessels = maxFreighters + maxCorvettes;
        for (let i = 0; i < maxVessels; i++) {
            this.lookoutSightingsPool.push({
                id: '',
                kind: 'freighter',
                name: '',
                bearingDeg: 0,
                cardinalPhrase: '',
                cardinalShort: '',
                distanceM: 0,
                screenX: 0,
                screenY: 0,
                onScreen: false,
                dirX: 0,
                dirY: 1,
                sinceSpottedSec: 0,
                identified: false
            });
            this.hydroContactsPool.push({
                id: '',
                kind: 'merchant',
                trueBearingDeg: 0,
                relBearingDeg: 0,
                arcWidthDeg: 10,
                closingLabel: 'ESTÁVEL',
                signalStrength: 0
            });
        }

        for (let i = 0; i < TacticalSensorsSystem.HYDRO_RING_COUNT; i++) {
            this.hydroRingPoints.push({
                x: 0,
                y: 0,
                relDeg: i * TacticalSensorsSystem.HYDRO_RING_STEP_DEG,
                trueDeg: 0,
                visible: false
            });
        }

        // 1 Lorient + maxVessels + maxCatalinas
        const maxMarkers = maxVessels + 1 + maxCatalinas;
        for (let i = 0; i < maxMarkers; i++) {
            this.compassMarkersPool.push({
                id: '',
                kind: 'freighter',
                bearingDeg: 0,
                arcWidthDeg: undefined,
                distanceM: undefined,
                blinking: undefined,
                highlighted: undefined
            });
        }

        this.lookoutResultBuffer = {
            sightings: this.activeLookoutSightings,
            notice: ''
        };

        this.hydroOverlayBuffer = {
            active: false,
            arcWidthDeg: 10,
            subCenter: { x: -9999, y: -9999, visible: false },
            ringPoints: this.emptyRingPoints,
            contacts: this.activeHydroContacts,
            callout: ''
        };
    }

    public isTargetSpotted(): boolean {
        return this.targetSpotted;
    }

    public resetFreighterSpot(index: number): void {
        if (index >= 0 && index < this.freighterAnnounced.length) {
            this.freighterAnnounced[index] = false;
            this.freighterVisState[index] = TargetVisibilityState.HIDDEN;
            this.freighterSpottedAge[index] = 0;
        }
    }

    public resetCorvetteSpot(index: number): void {
        if (index >= 0 && index < this.corvetteAnnounced.length) {
            this.corvetteAnnounced[index] = false;
            this.corvetteVisState[index] = TargetVisibilityState.HIDDEN;
            this.corvetteSpottedAge[index] = 0;
        }
    }

    private computeNextVisibilityState(
        prev: TargetVisibilityState,
        dist: number,
        identifyMax: number,
        horizonMax: number,
        hysteresis: number
    ): TargetVisibilityState {
        if (horizonMax <= 0) return TargetVisibilityState.HIDDEN;
        if (prev === TargetVisibilityState.IDENTIFIED) {
            if (identifyMax > 0 && dist <= identifyMax + hysteresis) {
                return TargetVisibilityState.IDENTIFIED;
            }
            if (dist <= horizonMax + hysteresis) {
                return TargetVisibilityState.SILHOUETTE_SMOKE;
            }
            return TargetVisibilityState.HIDDEN;
        }
        if (prev === TargetVisibilityState.SILHOUETTE_SMOKE) {
            if (identifyMax > 0 && dist <= identifyMax) {
                return TargetVisibilityState.IDENTIFIED;
            }
            if (dist <= horizonMax + hysteresis) {
                return TargetVisibilityState.SILHOUETTE_SMOKE;
            }
            return TargetVisibilityState.HIDDEN;
        }
        if (identifyMax > 0 && dist <= identifyMax) {
            return TargetVisibilityState.IDENTIFIED;
        }
        if (dist <= horizonMax) {
            return TargetVisibilityState.SILHOUETTE_SMOKE;
        }
        return TargetVisibilityState.HIDDEN;
    }

    public updateLookout360AndAlerts(
        dt: number,
        depthState: DepthState,
        aiDetectionMult: number,
        submarine: Submarine3D,
        freighters: readonly TargetShip3D[],
        corvettes: readonly Corvette3D[],
        trackedVessel: TrackableSurfaceVessel | null,
        tdcLocked: boolean,
        onCombatMessage: (msg: CombatMessage) => void
    ): void {
        if (this.lookoutReadyTimer > 0) {
            this.lookoutReadyTimer = Math.max(0, this.lookoutReadyTimer - dt);
        }

        const dmg = submarine.getDamageReport();
        const lookoutRangeMult = submarine.getLookoutRangeMultiplier();
        const sensorsCfg = BALANCE_CONFIG.sensors;
        const hysteresis = sensorsCfg.visualHysteresisM;
        const horizonMax =
            depthState === 'DEEP'
                ? 0
                : depthState === 'SURFACE'
                  ? sensorsCfg.visualHorizonMaxDistM
                  : dmg.periscope === SubsystemState.CRITICAL
                    ? 0
                    : dmg.periscope === SubsystemState.DAMAGED
                      ? BALANCE_CONFIG.damage.periscopeDamagedRangeM + 200
                      : sensorsCfg.visualHorizonMaxDistM;
        const identifyMax =
            depthState === 'DEEP'
                ? 0
                : depthState === 'SURFACE'
                  ? sensorsCfg.visualIdentifyDistM * lookoutRangeMult
                  : dmg.periscope === SubsystemState.CRITICAL
                    ? 0
                    : dmg.periscope === SubsystemState.DAMAGED
                      ? BALANCE_CONFIG.damage.periscopeDamagedRangeM
                      : sensorsCfg.visualIdentifyDistM;
        const oilMult =
            depthState === 'SURFACE' && dmg.hasFuelLeak
                ? BALANCE_CONFIG.damage.oilSlickAiDetectMult
                : 1.0;
        const aiDetectDist =
            (depthState === 'SURFACE' ? 340 : depthState === 'PERISCOPE' ? 260 : 0) *
            aiDetectionMult *
            oilMult;

        let anyTargetSpotted = false;
        let newlySpottedFreighters = 0;
        let firstNewBrg = 0;

        for (let i = 0; i < freighters.length; i++) {
            const f = freighters[i];
            if (!f.isAlive) {
                this.freighterAnnounced[i] = false;
                if (f.state === 'sinking') {
                    const dist = Math.hypot(f.x - submarine.x, f.z - submarine.z);
                    const sinkVis =
                        horizonMax > 0 && dist <= horizonMax + hysteresis
                            ? TargetVisibilityState.SILHOUETTE_SMOKE
                            : TargetVisibilityState.HIDDEN;
                    this.freighterVisState[i] = sinkVis;
                    f.setVisibilityTier(sinkVis);
                } else {
                    this.freighterVisState[i] = TargetVisibilityState.HIDDEN;
                    f.setVisibilityTier(TargetVisibilityState.HIDDEN);
                }
                continue;
            }
            const dist = Math.hypot(f.x - submarine.x, f.z - submarine.z);

            if (aiDetectDist > 0 && dist <= aiDetectDist) {
                f.alerted = true;
            }

            let nextState = this.computeNextVisibilityState(
                this.freighterVisState[i],
                dist,
                identifyMax,
                horizonMax,
                hysteresis
            );
            if (depthState === 'PERISCOPE' && f === trackedVessel && tdcLocked) {
                nextState = TargetVisibilityState.IDENTIFIED;
            }
            this.freighterVisState[i] = nextState;
            f.setVisibilityTier(nextState);

            if (nextState === TargetVisibilityState.IDENTIFIED) {
                anyTargetSpotted = true;
            }

            if (depthState === 'SURFACE' && lookoutRangeMult > 0) {
                if (nextState === TargetVisibilityState.IDENTIFIED) {
                    this.freighterSpottedAge[i] += dt;
                    if (!this.freighterAnnounced[i] && this.lookoutReadyTimer <= 0) {
                        this.freighterAnnounced[i] = true;
                        this.freighterSpottedAge[i] = 0;
                        if (newlySpottedFreighters === 0) {
                            firstNewBrg = computeTrueBearingDeg(
                                submarine.x,
                                submarine.z,
                                f.x,
                                f.z
                            );
                        }
                        newlySpottedFreighters++;
                    }
                } else {
                    this.freighterAnnounced[i] = false;
                }
            } else {
                this.freighterAnnounced[i] = false;
            }
        }

        if (newlySpottedFreighters > 0) {
            const card = bearingToCardinal(firstNewBrg);
            onCombatMessage({
                title: formatLookoutDialogue(
                    'freighter',
                    newlySpottedFreighters >= 2,
                    card.short,
                    lookoutRangeMult >= 1
                ),
                color: CREW_DIALOGUE_COLORS.merchant
            });
        }

        for (let i = 0; i < corvettes.length; i++) {
            const cv = corvettes[i];
            if (!cv.isAlive) {
                this.corvetteAnnounced[i] = false;
                if (cv.state === 'sinking') {
                    const dist = Math.hypot(cv.x - submarine.x, cv.z - submarine.z);
                    const sinkVis =
                        horizonMax > 0 && dist <= horizonMax + hysteresis
                            ? TargetVisibilityState.SILHOUETTE_SMOKE
                            : TargetVisibilityState.HIDDEN;
                    this.corvetteVisState[i] = sinkVis;
                    cv.setVisibilityTier(sinkVis);
                } else {
                    this.corvetteVisState[i] = TargetVisibilityState.HIDDEN;
                    cv.setVisibilityTier(TargetVisibilityState.HIDDEN);
                }
                continue;
            }

            const dist = Math.hypot(cv.x - submarine.x, cv.z - submarine.z);

            let nextState = this.computeNextVisibilityState(
                this.corvetteVisState[i],
                dist,
                identifyMax,
                horizonMax,
                hysteresis
            );
            if (depthState === 'PERISCOPE' && cv === trackedVessel && tdcLocked) {
                nextState = TargetVisibilityState.IDENTIFIED;
            }
            this.corvetteVisState[i] = nextState;
            cv.setVisibilityTier(nextState);

            if (nextState === TargetVisibilityState.IDENTIFIED) {
                anyTargetSpotted = true;
            }

            if (depthState === 'SURFACE' && lookoutRangeMult > 0) {
                if (nextState === TargetVisibilityState.IDENTIFIED) {
                    this.corvetteSpottedAge[i] += dt;
                    if (!this.corvetteAnnounced[i] && this.lookoutReadyTimer <= 0) {
                        this.corvetteAnnounced[i] = true;
                        this.corvetteSpottedAge[i] = 0;
                        const brg = computeTrueBearingDeg(submarine.x, submarine.z, cv.x, cv.z);
                        const card = bearingToCardinal(brg);
                        onCombatMessage({
                            title: formatLookoutDialogue(
                                'corvette',
                                false,
                                card.short,
                                lookoutRangeMult >= 1
                            ),
                            color: CREW_DIALOGUE_COLORS.critical
                        });
                    }
                } else {
                    this.corvetteAnnounced[i] = false;
                }
            } else {
                this.corvetteAnnounced[i] = false;
            }
        }

        this.targetSpotted = anyTargetSpotted;
    }

    public buildLookout360Data(
        screenW: number,
        screenH: number,
        depthState: DepthState,
        submarine: Submarine3D,
        freighters: readonly TargetShip3D[],
        corvettes: readonly Corvette3D[]
    ): { sightings: LookoutSighting[]; notice: string } {
        this.activeLookoutSightings.length = 0;
        const lookoutRangeMult = submarine.getLookoutRangeMultiplier();
        if (depthState !== 'SURFACE' || lookoutRangeMult <= 0) {
            this.lookoutResultBuffer.notice = '';
            return this.lookoutResultBuffer;
        }

        let poolIdx = 0;

        for (let i = 0; i < freighters.length; i++) {
            const f = freighters[i];
            const visState = this.freighterVisState[i];
            if (!f.isAlive || visState !== TargetVisibilityState.IDENTIFIED) continue;
            const dist = Math.hypot(f.x - submarine.x, f.z - submarine.z);

            const brg = computeTrueBearingDeg(submarine.x, submarine.z, f.x, f.z);
            const card = bearingToCardinal(brg);
            const proj = this.world3d.projectToScreenWithDir(
                f.x,
                f.y + 4.5,
                f.z,
                screenW,
                screenH,
                this.dirProjScratch
            );

            const slot = this.lookoutSightingsPool[poolIdx++];
            slot.id = this.lookoutFreighterIds[i] ?? 'lookout-freighter';
            slot.kind = 'freighter';
            slot.name = f.name;
            slot.bearingDeg = brg;
            slot.cardinalPhrase = card.phrase;
            slot.cardinalShort = card.short;
            slot.distanceM = dist;
            slot.screenX = proj.x;
            slot.screenY = proj.y;
            slot.onScreen = proj.onScreen;
            slot.dirX = proj.dirX;
            slot.dirY = proj.dirY;
            slot.sinceSpottedSec = this.freighterSpottedAge[i];
            slot.identified = visState === TargetVisibilityState.IDENTIFIED;
            this.activeLookoutSightings.push(slot);
        }

        for (let i = 0; i < corvettes.length; i++) {
            const cv = corvettes[i];
            const visState = this.corvetteVisState[i];
            if (!cv.isAlive || visState !== TargetVisibilityState.IDENTIFIED) continue;
            const dist = Math.hypot(cv.x - submarine.x, cv.z - submarine.z);

            const brg = computeTrueBearingDeg(submarine.x, submarine.z, cv.x, cv.z);
            const card = bearingToCardinal(brg);
            const proj = this.world3d.projectToScreenWithDir(
                cv.x,
                cv.y + 4.0,
                cv.z,
                screenW,
                screenH,
                this.dirProjScratch
            );

            const slot = this.lookoutSightingsPool[poolIdx++];
            slot.id = this.lookoutCorvetteIds[i] ?? 'lookout-corvette';
            slot.kind = 'corvette';
            slot.name = cv.name;
            slot.bearingDeg = brg;
            slot.cardinalPhrase = card.phrase;
            slot.cardinalShort = card.short;
            slot.distanceM = dist;
            slot.screenX = proj.x;
            slot.screenY = proj.y;
            slot.onScreen = proj.onScreen;
            slot.dirX = proj.dirX;
            slot.dirY = proj.dirY;
            slot.sinceSpottedSec = this.corvetteSpottedAge[i];
            slot.identified = visState === TargetVisibilityState.IDENTIFIED;
            this.activeLookoutSightings.push(slot);
        }

        this.activeLookoutSightings.sort(TacticalSensorsSystem.compareSightingsByDist);

        let notice = '';
        if (this.activeLookoutSightings.length > 0) {
            const nearest = this.activeLookoutSightings[0];
            let freighterCount = 0;
            for (let i = 0; i < this.activeLookoutSightings.length; i++) {
                if (this.activeLookoutSightings[i].kind === 'freighter') {
                    freighterCount++;
                }
            }
            if (nearest.kind === 'corvette') {
                notice = `CORVETA AVISTADA ${nearest.cardinalPhrase}`;
            } else if (freighterCount >= 2) {
                notice = `COMBOIO (${freighterCount}) ${nearest.cardinalPhrase}`;
            } else {
                notice = `CARGUEIRO AVISTADO ${nearest.cardinalPhrase}`;
            }
        }

        this.lookoutResultBuffer.notice = notice;
        return this.lookoutResultBuffer;
    }

    public buildHydrophoneData(
        screenW: number,
        screenH: number,
        timeNowMs: number,
        depthState: DepthState,
        subHeadingDeg: number,
        arcWidthDeg: number,
        maxRangeM: number,
        submarine: Submarine3D,
        freighters: readonly TargetShip3D[],
        corvettes: readonly Corvette3D[]
    ): HydrophoneOverlayData {
        const out = this.hydroOverlayBuffer;
        this.activeHydroContacts.length = 0;

        if (depthState !== 'DEEP') {
            out.active = false;
            out.arcWidthDeg = 10;
            out.subCenter.x = -9999;
            out.subCenter.y = -9999;
            out.subCenter.visible = false;
            out.ringPoints = this.emptyRingPoints;
            out.callout = '';
            return out;
        }

        const hydroState = submarine.getDamageReport().hydrophone;
        const blindStart =
            hydroState >= SubsystemState.DAMAGED
                ? BALANCE_CONFIG.damage.hydrophoneDamagedBlindStartDeg
                : BALANCE_CONFIG.sensors.hydrophoneBlindZoneStartDeg;
        const blindEnd =
            hydroState >= SubsystemState.DAMAGED
                ? BALANCE_CONFIG.damage.hydrophoneDamagedBlindEndDeg
                : BALANCE_CONFIG.sensors.hydrophoneBlindZoneEndDeg;
        const hydroStaticDrop =
            hydroState === SubsystemState.CRITICAL && Math.sin(timeNowMs * 0.0045) > 0.35;

        const noiseFactor = Phaser.Math.Clamp((arcWidthDeg - 9) / 51, 0, 1);
        const jitterDeg = Math.sin(timeNowMs * 0.0024) * noiseFactor * 6.5;
        const subV = submarine.getVelocityXZ();

        let bestCallout = '';
        let bestDist = Infinity;
        let poolIdx = 0;

        const evaluateCandidate = (
            id: string,
            kind: 'merchant' | 'corvette',
            label: string,
            cx: number,
            cz: number,
            vel: { vx: number; vz: number }
        ) => {
            const rx = cx - submarine.x;
            const rz = cz - submarine.z;
            const dist = Math.hypot(rx, rz);
            if (dist > maxRangeM || dist < 1) return;

            const rawTrueDeg = Phaser.Math.Wrap(
                Phaser.Math.RadToDeg(Math.atan2(rx, -rz)),
                0,
                360
            );
            const relDeg = Phaser.Math.Wrap(rawTrueDeg - subHeadingDeg, 0, 360);
            if ((relDeg >= blindStart && relDeg <= blindEnd) || hydroStaticDrop) {
                return;
            }

            const noisyTrueDeg = Phaser.Math.Wrap(rawTrueDeg + jitterDeg, 0, 360);
            const noisyRelDeg = Phaser.Math.Wrap(noisyTrueDeg - subHeadingDeg, 0, 360);

            const rvx = vel.vx - subV.vx;
            const rvz = vel.vz - subV.vz;
            const radialRate = (rx * rvx + rz * rvz) / dist;
            const closingLabel: HydrophoneContact['closingLabel'] =
                radialRate < -0.45 ? 'APROXIMANDO' : radialRate > 0.45 ? 'AFASTANDO' : 'ESTÁVEL';

            const signalStrength = Phaser.Math.Clamp(1 - (dist / maxRangeM) * 0.7, 0.25, 1);
            const slot = this.hydroContactsPool[poolIdx++];
            slot.id = id;
            slot.kind = kind;
            slot.trueBearingDeg = noisyTrueDeg;
            slot.relBearingDeg = noisyRelDeg;
            slot.arcWidthDeg = arcWidthDeg;
            slot.closingLabel = closingLabel;
            slot.signalStrength = signalStrength;
            this.activeHydroContacts.push(slot);

            if (dist < bestDist) {
                bestDist = dist;
                const brgStr = (Math.round(noisyTrueDeg) % 360).toString().padStart(3, '0');
                const arrow =
                    closingLabel === 'APROXIMANDO'
                        ? '▲'
                        : closingLabel === 'AFASTANDO'
                          ? '▼'
                          : '•';
                bestCallout = `GHG ${label} ${brgStr}° ${arrow}`;
            }
        };

        for (let i = 0; i < freighters.length; i++) {
            const f = freighters[i];
            if (!f.isAlive) continue;
            evaluateCandidate(
                this.hydroMerchantIds[i] ?? 'merchant',
                'merchant',
                'MERCHANT',
                f.x,
                f.z,
                f.getVelocityXZ()
            );
        }
        for (let i = 0; i < corvettes.length; i++) {
            const cv = corvettes[i];
            if (!cv.isAlive) continue;
            evaluateCandidate(
                this.hydroCorvetteIds[i] ?? 'corvette',
                'corvette',
                'CORVETTE',
                cv.x,
                cv.z,
                cv.getVelocityXZ()
            );
        }

        const subCenter = this.world3d.projectToScreen(
            submarine.x,
            submarine.y,
            submarine.z,
            screenW,
            screenH,
            this.projScratch
        );
        out.subCenter.x = subCenter.x;
        out.subCenter.y = subCenter.y;
        out.subCenter.visible = subCenter.visible;

        const ringRadiusWorld = 21;
        for (let i = 0; i < TacticalSensorsSystem.HYDRO_RING_COUNT; i++) {
            const pt = this.hydroRingPoints[i];
            const trueDeg = Phaser.Math.Wrap(subHeadingDeg + pt.relDeg, 0, 360);
            const rad = Phaser.Math.DegToRad(trueDeg);
            const px = submarine.x + Math.sin(rad) * ringRadiusWorld;
            const pz = submarine.z - Math.cos(rad) * ringRadiusWorld;
            const proj = this.world3d.projectToScreen(
                px,
                submarine.y,
                pz,
                screenW,
                screenH,
                this.projScratch
            );
            pt.x = proj.x;
            pt.y = proj.y;
            pt.trueDeg = trueDeg;
            pt.visible = proj.visible;
        }

        out.active = true;
        out.arcWidthDeg = arcWidthDeg;
        out.ringPoints = this.hydroRingPoints;
        out.callout = bestCallout;
        return out;
    }

    public buildCompassMarkers(
        depthState: DepthState,
        submarine: Submarine3D,
        freighters: readonly TargetShip3D[],
        corvettes: readonly Corvette3D[],
        hydroContacts: readonly HydrophoneContact[],
        catalinas: readonly Catalina3D[],
        lorientStatus: LorientBaseStatus
    ): CompassMarker[] {
        this.activeCompassMarkers.length = 0;
        let poolIdx = 0;

        // 1. Marcador fixo discreto da Base de Lorient
        const lorientSlot = this.compassMarkersPool[poolIdx++];
        lorientSlot.id = 'lorient-base';
        lorientSlot.kind = 'lorient';
        lorientSlot.bearingDeg = lorientStatus.bearingDeg;
        lorientSlot.arcWidthDeg = undefined;
        lorientSlot.distanceM = lorientStatus.distanceM;
        lorientSlot.blinking = undefined;
        lorientSlot.highlighted = submarine.shouldHighlightLorientMarker();
        this.activeCompassMarkers.push(lorientSlot);

        if (depthState !== 'DEEP') {
            for (let i = 0; i < freighters.length; i++) {
                const f = freighters[i];
                const visState = this.freighterVisState[i];
                if (!f.isAlive || visState !== TargetVisibilityState.IDENTIFIED) continue;
                const dx = f.x - submarine.x;
                const dz = f.z - submarine.z;
                const dist = Math.hypot(dx, dz);

                const slot = this.compassMarkersPool[poolIdx++];
                slot.id = this.freighterVisualIds[i] ?? 'freighter-visual';
                slot.kind = 'freighter';
                slot.bearingDeg = Phaser.Math.Wrap(
                    Phaser.Math.RadToDeg(Math.atan2(dx, -dz)),
                    0,
                    360
                );
                slot.arcWidthDeg = undefined;
                slot.distanceM = dist;
                slot.blinking = undefined;
                slot.highlighted = undefined;
                this.activeCompassMarkers.push(slot);
            }

            for (let i = 0; i < corvettes.length; i++) {
                const cv = corvettes[i];
                const visState = this.corvetteVisState[i];
                if (!cv.isAlive || visState !== TargetVisibilityState.IDENTIFIED) continue;
                const dx = cv.x - submarine.x;
                const dz = cv.z - submarine.z;
                const dist = Math.hypot(dx, dz);

                const slot = this.compassMarkersPool[poolIdx++];
                slot.id = this.corvetteVisualIds[i] ?? 'corvette-visual';
                slot.kind = 'corvette';
                slot.bearingDeg = Phaser.Math.Wrap(
                    Phaser.Math.RadToDeg(Math.atan2(dx, -dz)),
                    0,
                    360
                );
                slot.arcWidthDeg = undefined;
                slot.distanceM = dist;
                slot.blinking = undefined;
                slot.highlighted = undefined;
                this.activeCompassMarkers.push(slot);
            }
        } else {
            for (let i = 0; i < hydroContacts.length; i++) {
                const hc = hydroContacts[i];
                const slot = this.compassMarkersPool[poolIdx++];
                slot.id =
                    hc.kind === 'corvette'
                        ? (this.hydroCompassCorvetteIds[i] ?? 'hydro-corvette')
                        : (this.hydroCompassMerchantIds[i] ?? 'hydro-merchant');
                slot.kind = hc.kind === 'corvette' ? 'hydro-corvette' : 'hydro-merchant';
                slot.bearingDeg = hc.trueBearingDeg;
                slot.arcWidthDeg = hc.arcWidthDeg;
                slot.distanceM = undefined;
                slot.blinking = undefined;
                slot.highlighted = undefined;
                this.activeCompassMarkers.push(slot);
            }
        }

        for (let i = 0; i < catalinas.length; i++) {
            const catStatus = catalinas[i].getStatus(submarine.x, submarine.z);
            if (!catStatus.active || catStatus.phase === 'departing') continue;
            const slot = this.compassMarkersPool[poolIdx++];
            slot.id = this.catalinaAlertIds[i] ?? 'catalina-alert';
            slot.kind = 'catalina';
            slot.bearingDeg = catStatus.bearingDeg;
            slot.arcWidthDeg = undefined;
            slot.distanceM = catStatus.distanceM;
            slot.blinking = true;
            slot.highlighted = undefined;
            this.activeCompassMarkers.push(slot);
        }

        return this.activeCompassMarkers;
    }
}