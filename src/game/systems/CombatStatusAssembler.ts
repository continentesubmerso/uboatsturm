import Phaser from 'phaser';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import { CameraThreatKind } from '../config/cameraConfig';
import { ArcadeWorld3D } from '../engine3d/ArcadeWorld3D';
import { CameraController } from '../engine3d/CameraController';
import { Corvette3D } from '../entities/Corvette3D';
import { RemoteSubmarine3D } from '../entities/RemoteSubmarine3D';
import { Submarine3D } from '../entities/Submarine3D';
import { TargetShip3D } from '../entities/TargetShip3D';
import {
    CombatStatus,
    CompassMarker,
    RemoteSubLabel,
    ReticleTarget
} from '../GameTypes';
import { AtlanticEncounterDirector } from './AtlanticEncounterDirector';
import { CombatAndAudioBridge } from './CombatAndAudioBridge';
import { FireControlSystem } from './FireControlSystem';
import { PatrolLogbookSystem } from './PatrolLogbookSystem';
import { TacticalSensorsSystem } from './TacticalSensorsSystem';

export interface CombatStatusAssemblerDeps {
    world3d: ArcadeWorld3D;
    submarine: Submarine3D;
    remoteSubmarines: readonly RemoteSubmarine3D[];
    director: AtlanticEncounterDirector;
    fireControl: FireControlSystem;
    sensors: TacticalSensorsSystem;
    cameraController: CameraController;
    combatBridge: CombatAndAudioBridge;
    logbook: PatrolLogbookSystem;
}

/**
 * Monta o snapshot `CombatStatus` reutilizando buffers pré-alocados (Zero-GC).
 * Extraído de `Game.ts` para manter a cena orquestradora enxuta e preparar
 * a inclusão de `remoteSubs` (rótulos de callsign) no multiplayer.
 */
export class CombatStatusAssembler {
    private readonly deps: CombatStatusAssemblerDeps;
    private readonly corvetteCompassMarkers: CompassMarker[] = [
        { id: '', kind: 'corvette', bearingDeg: 0, distanceM: 0, visible: false },
        { id: '', kind: 'corvette', bearingDeg: 0, distanceM: 0, visible: false },
        { id: '', kind: 'corvette', bearingDeg: 0, distanceM: 0, visible: false },
        { id: '', kind: 'corvette', bearingDeg: 0, distanceM: 0, visible: false }
    ];
    private readonly reticleTargetBuffer: ReticleTarget = {
        kind: 'merchant',
        distanceMeters: 0,
        bearingDeg: 0
    };
    private readonly towerWorldScratch = { x: 0, y: 0, z: 0 };
    private readonly labelProjScratch = { x: 0, y: 0, visible: false };
    private readonly remoteSubsBuffer: RemoteSubLabel[] = [
        { active: false, slotId: -1, callsign: '', x: 0, y: 0, z: 0, screenX: 0, screenY: 0, screenVisible: false, distM: 0, depthState: 'SURFACE', flags: 0, metaVersion: -1 },
        { active: false, slotId: -1, callsign: '', x: 0, y: 0, z: 0, screenX: 0, screenY: 0, screenVisible: false, distM: 0, depthState: 'SURFACE', flags: 0, metaVersion: -1 },
        { active: false, slotId: -1, callsign: '', x: 0, y: 0, z: 0, screenX: 0, screenY: 0, screenVisible: false, distM: 0, depthState: 'SURFACE', flags: 0, metaVersion: -1 },
        { active: false, slotId: -1, callsign: '', x: 0, y: 0, z: 0, screenX: 0, screenY: 0, screenVisible: false, distM: 0, depthState: 'SURFACE', flags: 0, metaVersion: -1 }
    ];
    private readonly combatStatusBuffer: CombatStatus;

    constructor(deps: CombatStatusAssemblerDeps) {
        this.deps = deps;
        this.combatStatusBuffer = this.initBuffer();
    }

    public getBuffer(): CombatStatus {
        return this.combatStatusBuffer;
    }

    public assemble(width: number, height: number, nowMs: number): CombatStatus {
        const {
            world3d,
            submarine,
            director,
            fireControl,
            sensors,
            cameraController,
            combatBridge,
            logbook
        } = this.deps;

        const subTel = submarine.getTelemetry();
        const depthState = subTel.depthState;
        logbook.fillSnapshot(this.combatStatusBuffer.score);
        if (subTel.damage.isSinkingByFlooding) {
            combatBridge.handleSubmarineLoss();
        }

        const primary =
            fireControl.getTrackedVessel() ??
            fireControl.selectPrimaryTarget(
                submarine,
                director.freighters,
                director.corvettes
            );

        const hydro = sensors.buildHydrophoneData(
            width,
            height,
            nowMs,
            depthState,
            subTel.headingDeg,
            subTel.stageConfig.hydrophoneArcDeg,
            subTel.stageConfig.hydrophoneRangeM,
            submarine,
            director.freighters,
            director.corvettes
        );
        const catalinaStatus = director.getNearestCatalinaStatus(
            submarine.x,
            submarine.z
        );
        const lorientStatus = director.buildLorientStatus();
        const compassMarkers = sensors.buildCompassMarkers(
            depthState,
            submarine,
            director.freighters,
            director.corvettes,
            hydro.contacts,
            director.catalinas,
            lorientStatus
        );
        const tdcStatus = fireControl.buildTdcStatus(
            depthState,
            subTel,
            submarine,
            primary,
            width,
            height
        );
        const lookout = sensors.buildLookout360Data(
            width,
            height,
            depthState,
            submarine,
            director.freighters,
            director.corvettes
        );
        const nearestSurfaceDist =
            depthState === 'SURFACE' && lookout.sightings.length > 0
                ? lookout.sightings[0].distanceM
                : 9999;
        const targetDist = primary
            ? Math.hypot(primary.x - submarine.x, primary.z - submarine.z)
            : nearestSurfaceDist;
        let threatKind: CameraThreatKind | null = null;
        let threatId = '';
        let threatBearingDeg = 0;
        if (depthState === 'SURFACE') {
            if (catalinaStatus.active) {
                threatKind = 'CATALINA';
                threatId = 'catalina';
                threatBearingDeg = catalinaStatus.bearingDeg;
            } else {
                for (let i = 0; i < lookout.sightings.length; i++) {
                    const sighting = lookout.sightings[i];
                    if (sighting.kind !== 'corvette' || sighting.identified === false) continue;
                    threatKind = 'CORVETTE';
                    threatId = sighting.id;
                    threatBearingDeg = sighting.bearingDeg;
                    break;
                }
            }
        }
        cameraController.setThreatCandidate(threatKind, threatId, threatBearingDeg);
        const activeLookoutCount = submarine.getActiveLookoutCount();
        let corvetteMarkerIndex = 0;
        if (depthState === 'SURFACE') {
            for (let i = 0; i < lookout.sightings.length; i++) {
                const sighting = lookout.sightings[i];
                if (
                    sighting.kind !== 'corvette' ||
                    sighting.identified === false ||
                    corvetteMarkerIndex >= this.corvetteCompassMarkers.length
                ) {
                    continue;
                }
                const marker = this.corvetteCompassMarkers[corvetteMarkerIndex++];
                marker.id = sighting.id;
                marker.bearingDeg = sighting.bearingDeg;
                marker.distanceM = sighting.distanceM;
                marker.visible = true;
            }
        }
        for (let i = corvetteMarkerIndex; i < this.corvetteCompassMarkers.length; i++) {
            this.corvetteCompassMarkers[i].visible = false;
        }

        const out = this.combatStatusBuffer;
        out.targetName = primary?.name ?? '';
        out.targetState = primary?.state ?? 'sunk';
        out.targetDistance = targetDist;
        out.targetHp = primary?.hp ?? 0;
        out.targetMaxHp =
            primary instanceof Corvette3D ? Corvette3D.MAX_HP : TargetShip3D.MAX_HP;
        out.targetSpotted = sensors.isTargetSpotted();
        out.lookoutNotice = lookout.notice;
        out.lookoutSightings = lookout.sightings;
        out.activeLookoutCount = activeLookoutCount;
        out.solutionAvailable = fireControl.isSolutionAvailable();
        out.hasSolution = fireControl.hasTorpedoSolution();
        out.shipsSunk = combatBridge.shipsSunk;
        out.tonnage = combatBridge.tonnage;
        out.compassMarkers = compassMarkers;
        out.corvetteMarkers = this.corvetteCompassMarkers;
        out.hydrophone = hydro;
        out.tdc = tdcStatus;
        out.catalina = catalinaStatus;
        out.zoneId = director.getZoneId();
        out.zoneLabel = director.getZoneLabel();
        out.patrolBoundaryWarning = combatBridge.patrolBoundaryWarning;
        out.lorient = lorientStatus;
        out.gunnerCameraMode = cameraController.mode;
        out.gunnerBlend = cameraController.gunnerBlend;
        const gunStatus = submarine.getDeckGunStatus();
        const flakStatus = submarine.getFlakStatus();
        const nearestCatalina = director.getNearestActiveCatalina(
            submarine.x,
            submarine.z
        );
        flakStatus.effectiveRangeM = this.computeFlakEffectiveRangeM(
            flakStatus.actualElevationDeg,
            nearestCatalina ? nearestCatalina.y : 28
        );
        flakStatus.targetRelativeBearingDeg = nearestCatalina
            ? Phaser.Math.RadToDeg(
                  Phaser.Math.Angle.Wrap(
                      Math.atan2(
                          nearestCatalina.x - submarine.x,
                          -(nearestCatalina.z - submarine.z)
                      ) - submarine.headingRad
                  )
              )
            : Number.NaN;
        out.canEnterGunnerCam = gunStatus.allowedByDepth && gunStatus.activeGunners > 0;
        out.flakGun = flakStatus;
        out.canEnterFlakCam = flakStatus.allowedByDepth && flakStatus.activeGunners > 0;
        const catScreen = out.catalinaScreen;
        if (nearestCatalina) {
            const projected = world3d.projectToScreen(
                nearestCatalina.x,
                nearestCatalina.y + 2.4,
                nearestCatalina.z,
                width,
                height
            );
            catScreen.x = projected.x;
            catScreen.y = projected.y;
            catScreen.visible = projected.visible;
        } else {
            catScreen.x = -9999;
            catScreen.y = -9999;
            catScreen.visible = false;
        }
        out.gunnerTargetBearingDeg = primary
            ? Phaser.Math.RadToDeg(
                  Phaser.Math.Angle.Wrap(
                      Math.atan2(primary.x - submarine.x, -(primary.z - submarine.z)) -
                          submarine.headingRad
                  )
              )
            : Number.NaN;
        out.reticleTarget = this.buildReticleTarget();
        this.fillRemoteSubLabels(width, height);
        out.remoteSubs = this.remoteSubsBuffer;
        return out;
    }

    private fillRemoteSubLabels(width: number, height: number): void {
        const { world3d, submarine, remoteSubmarines } = this.deps;
        for (let i = 0; i < this.remoteSubsBuffer.length; i++) {
            const dst = this.remoteSubsBuffer[i];
            if (i >= remoteSubmarines.length) {
                dst.active = false;
                continue;
            }
            const src = remoteSubmarines[i];
            if (!src.active) {
                dst.active = false;
                continue;
            }
            src.getTowerWorld(this.towerWorldScratch);
            const wx = this.towerWorldScratch.x;
            const wy = this.towerWorldScratch.y + 4.0;
            const wz = this.towerWorldScratch.z;
            world3d.projectToScreen(wx, wy, wz, width, height, this.labelProjScratch);

            dst.active = true;
            dst.slotId = src.slotId;
            dst.callsign = src.callsign;
            dst.x = wx;
            dst.y = wy;
            dst.z = wz;
            dst.screenX = this.labelProjScratch.x;
            dst.screenY = this.labelProjScratch.y;
            dst.screenVisible = this.labelProjScratch.visible;
            dst.distM = Math.hypot(src.x - submarine.x, src.z - submarine.z);
            dst.depthState = src.depthState;
            dst.flags = src.flags;
            dst.metaVersion = src.metaVersion;
        }
    }

    private computeFlakEffectiveRangeM(actualElevationDeg: number, targetY: number): number {
        const deltaY = targetY - 4.3;
        const elevRad = Phaser.Math.DegToRad(actualElevationDeg);
        const v0 = BALANCE_CONFIG.submarine.flak20.muzzleSpeedMps;
        const g = BALANCE_CONFIG.submarine.flak20.gravityMps2;
        const vy = v0 * Math.sin(elevRad);
        const disc = vy * vy - 2 * g * deltaY;
        if (disc < 0) return -1;
        const t = (vy - Math.sqrt(disc)) / g;
        if (t <= 0) return -1;
        const horiz = v0 * Math.cos(elevRad) * t;
        return Math.hypot(horiz, deltaY);
    }

    private buildReticleTarget(): ReticleTarget | null {
        const { world3d, submarine, director, cameraController } = this.deps;
        if (cameraController.mode !== 'GUNNER_88') return null;

        const eye = world3d.cameraEye;
        const cameraTarget = world3d.cameraTarget;
        const forwardX = cameraTarget.x - eye.x;
        const forwardZ = cameraTarget.z - eye.z;
        if (forwardX === 0 && forwardZ === 0) return null;
        const forwardAngle = Math.atan2(forwardX, -forwardZ);
        const maxAngularError = Phaser.Math.DegToRad(9);
        let nearestError = maxAngularError;
        let nearestDistance = 0;
        let nearestBearing = 0;
        let nearestKind: ReticleTarget['kind'] = 'merchant';
        let found = false;

        const targets = director.allShipTargets;
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i];
            if (target.state === 'sunk') continue;
            const dx = target.x - eye.x;
            const dz = target.z - eye.z;
            const distance = Math.hypot(dx, dz);
            if (distance <= 0) continue;
            const targetAngle = Math.atan2(dx, -dz);
            const relativeBearing = Phaser.Math.Angle.Wrap(targetAngle - forwardAngle);
            const angularError = Math.abs(relativeBearing);
            if (angularError > nearestError) continue;

            nearestError = angularError;
            nearestDistance = distance;
            nearestBearing = Phaser.Math.RadToDeg(relativeBearing);
            nearestKind = target instanceof Corvette3D ? 'corvette' : 'merchant';
            found = true;
        }

        for (let i = 0; i < director.catalinas.length; i++) {
            const cat = director.catalinas[i];
            if (!cat.isInScene) continue;
            const catStatus = cat.getStatus(submarine.x, submarine.z);
            if (!catStatus.active || catStatus.distanceM <= 0) continue;
            const targetAngle = Phaser.Math.DegToRad(catStatus.bearingDeg);
            const relativeBearing = Phaser.Math.Angle.Wrap(targetAngle - forwardAngle);
            const angularError = Math.abs(relativeBearing);
            if (angularError <= nearestError) {
                nearestError = angularError;
                nearestDistance = catStatus.distanceM;
                nearestBearing = Phaser.Math.RadToDeg(relativeBearing);
                nearestKind = 'catalina';
                found = true;
            }
        }

        if (!found) return null;
        this.reticleTargetBuffer.kind = nearestKind;
        this.reticleTargetBuffer.distanceMeters = nearestDistance;
        this.reticleTargetBuffer.bearingDeg = nearestBearing;
        return this.reticleTargetBuffer;
    }

    private initBuffer(): CombatStatus {
        const { submarine, director, fireControl, sensors, logbook } = this.deps;
        const subTel = submarine.getTelemetry();
        const buffer: CombatStatus = {
            targetName: '',
            targetState: 'sunk',
            targetDistance: 9999,
            targetHp: 0,
            targetMaxHp: TargetShip3D.MAX_HP,
            targetSpotted: false,
            lookoutNotice: '',
            lookoutSightings: [],
            activeLookoutCount: 0,
            solutionAvailable: false,
            hasSolution: false,
            shipsSunk: 0,
            tonnage: 0,
            compassMarkers: [],
            corvetteMarkers: this.corvetteCompassMarkers,
            hydrophone: sensors.buildHydrophoneData(
                1,
                1,
                0,
                'SURFACE',
                subTel.headingDeg,
                10,
                100,
                submarine,
                director.freighters,
                director.corvettes
            ),
            tdc: fireControl.buildTdcStatus(
                'SURFACE',
                subTel,
                submarine,
                null,
                1,
                1
            ),
            catalina: director.getNearestCatalinaStatus(0, 0),
            zoneId: 'MID_ATLANTIC',
            zoneLabel: 'MID-ATLANTIC GAP',
            patrolBoundaryWarning: false,
            lorient: director.buildLorientStatus(),
            gunnerCameraMode: 'ORBIT_3P',
            gunnerBlend: 0,
            canEnterGunnerCam: submarine.getDeckGunStatus().allowedByDepth,
            canEnterFlakCam: submarine.getFlakStatus().allowedByDepth,
            flakGun: submarine.getFlakStatus(),
            catalinaScreen: { x: -9999, y: -9999, visible: false },
            gunnerTargetBearingDeg: Number.NaN,
            reticleTarget: null,
            damage: submarine.getDamageReport(),
            score: {
                patrolNumber: 1,
                patrolTonnage: 0,
                careerTonnage: 0,
                bestPatrolTonnage: 0,
                patrolShipsSunk: 0,
                patrolCorvettesSunk: 0,
                patrolCatalinasDowned: 0,
                careerShipsSunk: 0,
                careerCorvettesSunk: 0,
                careerCatalinasDowned: 0,
                patrolTorpedoesFired: 0,
                patrolTorpedoHits: 0,
                patrolShells88Fired: 0,
                patrolShells88Hits: 0,
                rankTitle: 'Oberleutnant zur See',
                lastEventBannerTimer: 0,
                lastEventSummary: '',
                logWriteHead: 0
            },
            logEntries: logbook.getEntries(),
            remoteSubs: this.remoteSubsBuffer
        };
        logbook.fillSnapshot(buffer.score);
        return buffer;
    }
}
