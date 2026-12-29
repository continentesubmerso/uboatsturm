import Phaser from 'phaser';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { buildCylinderY } from '../engine3d/Geometry3D';
import { Corvette3D } from '../entities/Corvette3D';
import { Catalina3D } from '../entities/Catalina3D';
import { DeckGunSystem } from '../entities/DeckGunSystem';
import { Submarine3D } from '../entities/Submarine3D';
import { TargetShip3D } from '../entities/TargetShip3D';
import { TorpedoSystem } from '../entities/TorpedoSystem';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import {
    CombatMessage,
    DepthState,
    PeriscopeTdcStatus,
    SubmarineTelemetry3D,
    SubsystemState
} from '../GameTypes';
import type { TrackableSurfaceVessel } from './AtlanticEncounterDirector';

/**
 * Sistema de Controle de Tiro (TDC de periscópio em 15m, solução quadrática de interceptação
 * de torpedo, guias 3D exclusivas de periscópio e pontaria desejada/real do canhão de convés 88mm).
 */
export class FireControlSystem {
    private static readonly AIM_DOT_COUNT = 9;
    private static readonly GHOST_TRACK_DOTS = 8;
    private static readonly PERISCOPE_MAX_RANGE_M = 1500;
    private static readonly SAME_CLASS_SWITCH_HYSTERESIS_M = 15;

    private readonly world3d: ArcadeWorld3D;
    private readonly aimDots: Node3D[] = [];
    private readonly ghostTargetDots: Node3D[] = [];
    private readonly leadMarkerNode: Node3D;
    private guidesVisible = true;

    private trackedVessel: TrackableSurfaceVessel | null = null;
    private solutionAvailable = false;
    private hasSolution = false;

    private periscopeYawRad = 0;
    private tdcLockProgress = 0;
    private tdcLocked = false;
    private hasManualPointerAim = false;

    private readonly interceptBuffer = { x: 0, z: 0, time: 0 };
    private readonly clampedAimBuffer = { x: 0, z: 0 };
    private readonly tdcStatusBuffer: PeriscopeTdcStatus = {
        active: false,
        beamBearingDeg: 0,
        lockProgress: 0,
        isLocked: false,
        wakeVisible: false,
        targetScreen: { x: -9999, y: -9999, visible: false },
        bowScreen: { x: -9999, y: -9999, visible: false },
        leadScreen: { x: -9999, y: -9999, visible: false }
    };

    constructor(world3d: ArcadeWorld3D, initialHeadingRad: number) {
        this.world3d = world3d;
        this.periscopeYawRad = initialHeadingRad;

        this.registerGuideGeometries();

        for (let i = 0; i < FireControlSystem.AIM_DOT_COUNT; i++) {
            const dot = this.world3d.addMesh('aim-dot', 0x62d0ff);
            dot.unlit = true;
            dot.alpha = 0.4;
            dot.visible = false;
            this.aimDots.push(dot);
        }

        for (let i = 0; i < FireControlSystem.GHOST_TRACK_DOTS; i++) {
            const gd = this.world3d.addMesh('ghost-dot', 0x5ce1e6);
            gd.unlit = true;
            gd.alpha = 0.42;
            gd.visible = false;
            this.ghostTargetDots.push(gd);
        }

        this.leadMarkerNode = this.world3d.addContainer(0, 0, 0);
        const disc = new Node3D('aim-ring', 0x5ce1e6);
        disc.unlit = true;
        disc.alpha = 0.5;
        const pin = new Node3D('aim-pin', 0xffe48a).setPosition(0, 2.0, 0);
        pin.unlit = true;
        pin.alpha = 0.85;
        this.leadMarkerNode.add([disc, pin]);
        this.leadMarkerNode.visible = false;
    }

    public getTrackedVessel(): TrackableSurfaceVessel | null {
        return this.trackedVessel;
    }

    public isTdcLocked(): boolean {
        return this.tdcLocked;
    }

    public isSolutionAvailable(): boolean {
        return this.solutionAvailable;
    }

    public hasTorpedoSolution(): boolean {
        return this.hasSolution;
    }

    public updateFlakPreAim(
        submarine: Submarine3D,
        catalinas: readonly Catalina3D[],
        activeLookouts: number,
        allowAutomaticAim: boolean
    ): boolean {
        if (!allowAutomaticAim || activeLookouts <= 0) {
            return false;
        }
        let nearest: Catalina3D | null = null;
        let nearestDistSq = Number.POSITIVE_INFINITY;
        for (let i = 0; i < catalinas.length; i++) {
            const cat = catalinas[i];
            if (!cat.isInScene || !cat.isAlerted) continue;
            const dx = cat.x - submarine.x;
            const dz = cat.z - submarine.z;
            const dSq = dx * dx + dz * dz;
            if (dSq < nearestDistSq) {
                nearestDistSq = dSq;
                nearest = cat;
            }
        }
        if (!nearest) return false;
        submarine.setFlakDesiredWorldTarget(nearest.x, nearest.y, nearest.z);
        return true;
    }

    public setGuidesVisible(visible: boolean): void {
        if (this.guidesVisible === visible) return;
        this.guidesVisible = visible;
        if (!visible) {
            this.hideTorpedoGuides();
        }
    }

    public notifyVesselSunkIfTracked(): void {
        if (this.trackedVessel && this.trackedVessel.hp <= 0) {
            this.trackedVessel = null;
            this.tdcLocked = false;
            this.tdcLockProgress = 0;
        }
    }

    public applyManualPointerSeaAim(
        worldX: number,
        worldZ: number,
        submarine: Submarine3D
    ): void {
        if (submarine.getDepthState() === 'SURFACE') {
            this.hasManualPointerAim = true;
            const clamped = this.clampDeckGunTarget(worldX, worldZ, submarine);
            submarine.setDeckGunDesiredWorld(clamped.x, clamped.z);
        }
    }

    /**
     * Seleciona o alvo prioritário do TDC (exclusivo para 15m / PERISCOPE):
     * 1) Corveta viva mais próxima dentro de 1500m (sempre prioriza ameaça).
     * 2) Cargueiro vivo mais próximo dentro de 1500m, caso não haja corveta no alcance.
     */
    public selectPrimaryTarget(
        submarine: Submarine3D,
        freighters: readonly TargetShip3D[],
        corvettes: readonly Corvette3D[]
    ): TrackableSurfaceVessel | null {
        const periState = submarine.getDamageReport().periscope;
        if (submarine.getDepthState() !== 'PERISCOPE' || periState === SubsystemState.CRITICAL) {
            this.clearTrackedTarget();
            return null;
        }

        const maxRange =
            periState === SubsystemState.DAMAGED
                ? BALANCE_CONFIG.damage.periscopeDamagedRangeM
                : FireControlSystem.PERISCOPE_MAX_RANGE_M;

        // 1. Prioridade máxima: corveta viva mais próxima
        let nearestCorvette: Corvette3D | null = null;
        let nearestCorvetteDist = Number.POSITIVE_INFINITY;
        for (let i = 0; i < corvettes.length; i++) {
            const cv = corvettes[i];
            if (!cv.isAlive) continue;
            const d = Math.hypot(cv.x - submarine.x, cv.z - submarine.z);
            if (d <= maxRange && d < nearestCorvetteDist) {
                nearestCorvetteDist = d;
                nearestCorvette = cv;
            }
        }

        if (nearestCorvette !== null) {
            let chosenCorvette = nearestCorvette;
            if (
                this.trackedVessel instanceof Corvette3D &&
                this.trackedVessel.isAlive &&
                this.trackedVessel !== nearestCorvette
            ) {
                const currentDist = Math.hypot(
                    this.trackedVessel.x - submarine.x,
                    this.trackedVessel.z - submarine.z
                );
                if (
                    currentDist <= maxRange &&
                    currentDist <=
                        nearestCorvetteDist + FireControlSystem.SAME_CLASS_SWITCH_HYSTERESIS_M
                ) {
                    chosenCorvette = this.trackedVessel;
                }
            }

            if (this.trackedVessel !== chosenCorvette) {
                this.trackedVessel = chosenCorvette;
                this.tdcLocked = false;
                this.tdcLockProgress = 0;
            }
            return chosenCorvette;
        }

        // 2. Sem corveta no alcance óptico: cargueiro vivo mais próximo
        let nearestFreighter: TargetShip3D | null = null;
        let nearestFreighterDist = Number.POSITIVE_INFINITY;
        for (let i = 0; i < freighters.length; i++) {
            const f = freighters[i];
            if (!f.isAlive) continue;
            const d = Math.hypot(f.x - submarine.x, f.z - submarine.z);
            if (d <= maxRange && d < nearestFreighterDist) {
                nearestFreighterDist = d;
                nearestFreighter = f;
            }
        }

        if (nearestFreighter !== null) {
            let chosenFreighter = nearestFreighter;
            if (
                this.trackedVessel instanceof TargetShip3D &&
                this.trackedVessel.isAlive &&
                this.trackedVessel !== nearestFreighter
            ) {
                const currentDist = Math.hypot(
                    this.trackedVessel.x - submarine.x,
                    this.trackedVessel.z - submarine.z
                );
                if (
                    currentDist <= maxRange &&
                    currentDist <=
                        nearestFreighterDist + FireControlSystem.SAME_CLASS_SWITCH_HYSTERESIS_M
                ) {
                    chosenFreighter = this.trackedVessel;
                }
            }

            if (this.trackedVessel !== chosenFreighter) {
                this.trackedVessel = chosenFreighter;
                this.tdcLocked = false;
                this.tdcLockProgress = 0;
            }
            return chosenFreighter;
        }

        this.clearTrackedTarget();
        return null;
    }

    public updatePeriscopeTdcAndGuides(
        dt: number,
        timeSec: number,
        depthState: DepthState,
        submarine: Submarine3D,
        freighters: readonly TargetShip3D[],
        corvettes: readonly Corvette3D[],
        _targetSpotted: boolean,
        onCombatMessage: (msg: CombatMessage) => void
    ): void {
        const periState = submarine.getDamageReport().periscope;
        // Regras a) 0m (SURFACE) e c) 50m (DEEP): sem TDC e sem auxílio visual de torpedo
        if (depthState !== 'PERISCOPE' || periState === SubsystemState.CRITICAL) {
            this.clearTrackedTarget();
            this.solutionAvailable = false;
            this.hasSolution = false;
            submarine.setPeriscopeWorldYaw(this.periscopeYawRad);
            this.hideTorpedoGuides();
            return;
        }

        // Regra b) 15m (PERISCOPE): TDC ativo priorizando corveta mais próxima, depois cargueiro mais próximo
        const tower = submarine.getTowerWorld();
        const periMastReady = submarine.getTelemetry().periscopeExtension >= 0.65;
        const primary = this.selectPrimaryTarget(submarine, freighters, corvettes);

        if (periMastReady) {
            const shipAlive =
                primary !== null &&
                (primary.state === 'sailing' || primary.state === 'damaged');
            const dx = primary ? primary.x - tower.x : 0;
            const dz = primary ? primary.z - tower.z : -1;
            const dist = primary ? Math.hypot(dx, dz) : 9999;
            const bearingToShip = Math.atan2(dx, -dz);
            const maxTrackRange =
                periState === SubsystemState.DAMAGED
                    ? BALANCE_CONFIG.damage.periscopeDamagedRangeM
                    : Math.min(
                          FireControlSystem.PERISCOPE_MAX_RANGE_M,
                          BALANCE_CONFIG.sensors.visualHorizonMaxDistM
                      );
            const canTrackTarget = shipAlive && dist <= maxTrackRange;
            const desiredYaw = canTrackTarget ? bearingToShip : submarine.headingRad;
            const yawError = Phaser.Math.Angle.Wrap(desiredYaw - this.periscopeYawRad);
            const maxSlew = Phaser.Math.DegToRad(30) * dt;
            this.periscopeYawRad = Phaser.Math.Angle.Wrap(
                this.periscopeYawRad + Phaser.Math.Clamp(yawError, -maxSlew, maxSlew)
            );
            submarine.setPeriscopeWorldYaw(this.periscopeYawRad);

            const beamAligned =
                canTrackTarget &&
                Math.abs(Phaser.Math.Angle.Wrap(bearingToShip - this.periscopeYawRad)) <=
                    Phaser.Math.DegToRad(12.5);

            const lockSec =
                periState === SubsystemState.DAMAGED
                    ? BALANCE_CONFIG.damage.periscopeDamagedTdcLockSec
                    : BALANCE_CONFIG.sensors.periscopeTdcLockSec;
            if (beamAligned) {
                this.tdcLockProgress = Math.min(
                    1,
                    this.tdcLockProgress + dt / lockSec
                );
                if (this.tdcLockProgress >= 1 && !this.tdcLocked) {
                    this.tdcLocked = true;
                    onCombatMessage({
                        title: 'TDC TRAVADO',
                        color: '#5cff8f'
                    });
                }
            } else if (!this.tdcLocked) {
                this.tdcLockProgress = Math.max(0, this.tdcLockProgress - dt * 0.45);
            } else if (!canTrackTarget) {
                this.tdcLocked = false;
                this.tdcLockProgress = 0;
            }
        } else {
            submarine.setPeriscopeWorldYaw(this.periscopeYawRad);
        }

        const bow = submarine.getBowWorld();
        const sinH = Math.sin(submarine.headingRad);
        const cosH = Math.cos(submarine.headingRad);
        const rawLead =
            primary !== null ? this.computeTorpedoInterceptFor(primary, bow.x, bow.z) : null;

        const showLeadSolution =
            primary !== null && rawLead !== null && this.tdcLocked;

        this.solutionAvailable = showLeadSolution;
        this.hasSolution = false;

        if (showLeadSolution && rawLead && primary) {
            const toLeadX = rawLead.x - bow.x;
            const toLeadZ = rawLead.z - bow.z;
            const leadDist = Math.hypot(toLeadX, toLeadZ);
            const leadHeading = Math.atan2(toLeadX, -toLeadZ);
            const angleErr = Math.abs(
                Phaser.Math.Angle.Wrap(leadHeading - submarine.headingRad)
            );

            const halfLen =
                primary instanceof Corvette3D
                    ? Corvette3D.HALF_LENGTH
                    : TargetShip3D.HALF_LENGTH;
            const hitConeRad = Math.atan2(halfLen * 0.85, Math.max(36, leadDist));
            this.hasSolution = angleErr <= Math.max(0.06, hitConeRad);

            const wy = this.world3d.getWaveHeightAt(rawLead.x, rawLead.z) + 0.22;
            const pulse = 1 + 0.14 * Math.sin(timeSec * 6.5);
            this.leadMarkerNode.visible = this.guidesVisible;
            this.leadMarkerNode.setPosition(rawLead.x, wy, rawLead.z);
            this.leadMarkerNode.setScale(pulse, 1, pulse);

            const markerColor = this.hasSolution ? 0x5cff8f : 0x5ce1e6;
            this.leadMarkerNode.children[0].setColor(markerColor);
            this.leadMarkerNode.children[1].setColor(this.hasSolution ? 0xb5ffca : 0xaef6ff);

            for (let i = 0; i < this.ghostTargetDots.length; i++) {
                const u = (i + 1) / (this.ghostTargetDots.length + 1);
                const gx = Phaser.Math.Linear(primary.x, rawLead.x, u);
                const gz = Phaser.Math.Linear(primary.z, rawLead.z, u);
                const gy = this.world3d.getWaveHeightAt(gx, gz) + 0.16;
                const gd = this.ghostTargetDots[i];
                gd.visible = this.guidesVisible;
                gd.setPosition(gx, gy, gz);
                gd.setColor(markerColor);
                gd.alpha = 0.45;
            }
        } else {
            this.leadMarkerNode.visible = false;
            for (let i = 0; i < this.ghostTargetDots.length; i++) {
                this.ghostTargetDots[i].visible = false;
            }
        }

        const dotColor = this.hasSolution ? 0x5cff8f : 0x62d0ff;
        const baseAlpha = this.hasSolution ? 0.75 : 0.34;
        const maxDotSpan =
            showLeadSolution && rawLead
                ? Math.min(
                      TorpedoSystem.MAX_RANGE * 0.8,
                      Math.hypot(rawLead.x - bow.x, rawLead.z - bow.z)
                  )
                : 290;
        const stepDist = Math.max(24, maxDotSpan / (this.aimDots.length + 0.5));

        for (let i = 0; i < this.aimDots.length; i++) {
            const dist = 20 + i * stepDist;
            const px = bow.x + sinH * dist;
            const pz = bow.z - cosH * dist;
            const py = this.world3d.getWaveHeightAt(px, pz) + 0.16;

            const dot = this.aimDots[i];
            dot.visible = this.guidesVisible;
            dot.setPosition(px, py, pz);
            dot.setColor(dotColor);
            const fade = 1 - (i / this.aimDots.length) * 0.55;
            dot.alpha = baseAlpha * fade;
            const sc = this.hasSolution ? 1.1 : 0.82;
            dot.setScale(sc, 1, sc);
        }
    }

    public updateDeckGunAimAndSight(
        timeSec: number,
        depthState: DepthState,
        submarine: Submarine3D,
        deckGun: DeckGunSystem,
        freighters: readonly TargetShip3D[],
        corvettes: readonly Corvette3D[],
        targetSpotted: boolean
    ): void {
        if (depthState !== 'SURFACE' || !submarine.getDeckGunStatus().allowedByDepth) {
            deckGun.updateSight(false, 0, 0, 0, 0, 0, false, timeSec);
            deckGun.updateDesiredAim(false, 0, 0, timeSec);
            return;
        }

        const mount = submarine.getDeckGunMountWorld();

        if (!this.hasManualPointerAim) {
            const autoTarget = targetSpotted
                ? this.findNearestPrioritySurfaceVessel(submarine, freighters, corvettes, 1500)
                : null;
            if (autoTarget !== null) {
                const clamped = this.clampDeckGunTarget(autoTarget.x, autoTarget.z, submarine);
                submarine.setDeckGunDesiredWorld(clamped.x, clamped.z);
            } else {
                const sinH = Math.sin(submarine.headingRad);
                const cosH = Math.cos(submarine.headingRad);
                submarine.setDeckGunDesiredWorld(
                    mount.x + sinH * 210,
                    mount.z - cosH * 210
                );
            }
        } else {
            const cur = submarine.getDeckGunDesiredWorld();
            const clamped = this.clampDeckGunTarget(cur.x, cur.z, submarine);
            submarine.setDeckGunDesiredWorld(clamped.x, clamped.z);
        }

        const desired = submarine.getDeckGunDesiredWorld();
        const aim = submarine.getDeckGunAimWorld();

        let onAnyShip = false;
        for (let i = 0; i < freighters.length && !onAnyShip; i++) {
            const f = freighters[i];
            if (
                f.isAlive &&
                Math.hypot(aim.x - f.x, aim.z - f.z) <= TargetShip3D.HALF_LENGTH + 6
            ) {
                onAnyShip = true;
            }
        }
        for (let i = 0; i < corvettes.length && !onAnyShip; i++) {
            const cv = corvettes[i];
            if (
                cv.isAlive &&
                Math.hypot(aim.x - cv.x, aim.z - cv.z) <= Corvette3D.HALF_LENGTH + 6
            ) {
                onAnyShip = true;
            }
        }

        deckGun.updateSight(
            true,
            mount.x,
            mount.y,
            mount.z,
            aim.x,
            aim.z,
            onAnyShip,
            timeSec
        );
        deckGun.updateDesiredAim(true, desired.x, desired.z, timeSec);
    }

    public buildTdcStatus(
        depthState: DepthState,
        subTel: SubmarineTelemetry3D,
        submarine: Submarine3D,
        primary: TrackableSurfaceVessel | null,
        screenW: number,
        screenH: number
    ): PeriscopeTdcStatus {
        const out = this.tdcStatusBuffer;
        const isPeriscope = depthState === 'PERISCOPE';

        out.active = isPeriscope;
        out.beamBearingDeg = Phaser.Math.Wrap(Phaser.Math.RadToDeg(this.periscopeYawRad), 0, 360);
        out.lockProgress = isPeriscope ? this.tdcLockProgress : 0;
        out.isLocked = isPeriscope && this.tdcLocked;
        out.wakeVisible = subTel.periscopeWakeVis;

        if (!isPeriscope || !primary || primary.state === 'sunk') {
            out.targetScreen.x = -9999;
            out.targetScreen.y = -9999;
            out.targetScreen.visible = false;
            out.bowScreen.x = -9999;
            out.bowScreen.y = -9999;
            out.bowScreen.visible = false;
            out.leadScreen.x = -9999;
            out.leadScreen.y = -9999;
            out.leadScreen.visible = false;
            return out;
        }

        this.world3d.projectToScreen(
            primary.x,
            primary.y + 3.2,
            primary.z,
            screenW,
            screenH,
            out.targetScreen
        );

        const bow = submarine.getBowWorld();
        const leadWorld = this.computeTorpedoInterceptFor(primary, bow.x, bow.z);

        if (this.tdcLocked) {
            this.world3d.projectToScreen(bow.x, 0.2, bow.z, screenW, screenH, out.bowScreen);
        } else {
            out.bowScreen.x = -9999;
            out.bowScreen.y = -9999;
            out.bowScreen.visible = false;
        }

        if (this.tdcLocked && leadWorld) {
            this.world3d.projectToScreen(
                leadWorld.x,
                0.2,
                leadWorld.z,
                screenW,
                screenH,
                out.leadScreen
            );
        } else {
            out.leadScreen.x = -9999;
            out.leadScreen.y = -9999;
            out.leadScreen.visible = false;
        }

        return out;
    }

    public computeTorpedoInterceptFor(
        vessel: TrackableSurfaceVessel,
        originX: number,
        originZ: number
    ): { x: number; z: number; time: number } | null {
        if (vessel.state === 'sinking' || vessel.state === 'sunk') {
            return null;
        }

        const rx = vessel.x - originX;
        const rz = vessel.z - originZ;
        const { vx, vz } = vessel.getVelocityXZ();
        const s = TorpedoSystem.CRUISE_SPEED;

        const a = vx * vx + vz * vz - s * s;
        const b = 2 * (rx * vx + rz * vz);
        const c = rx * rx + rz * rz;

        let t = -1;
        if (Math.abs(a) < 1e-4) {
            if (b < -1e-4) t = -c / b;
        } else {
            const disc = b * b - 4 * a * c;
            if (disc >= 0) {
                const sqrtD = Math.sqrt(disc);
                const t1 = (-b - sqrtD) / (2 * a);
                const t2 = (-b + sqrtD) / (2 * a);
                if (t1 > 0 && t2 > 0) t = Math.min(t1, t2);
                else if (t1 > 0) t = t1;
                else if (t2 > 0) t = t2;
            }
        }

        const maxTime = TorpedoSystem.MAX_RANGE / TorpedoSystem.CRUISE_SPEED;
        if (t <= 0 || t > maxTime) {
            return null;
        }

        this.interceptBuffer.x = vessel.x + vx * t;
        this.interceptBuffer.z = vessel.z + vz * t;
        this.interceptBuffer.time = t;
        return this.interceptBuffer;
    }

    private findNearestPrioritySurfaceVessel(
        submarine: Submarine3D,
        freighters: readonly TargetShip3D[],
        corvettes: readonly Corvette3D[],
        maxRangeM: number
    ): TrackableSurfaceVessel | null {
        let nearestCorvette: Corvette3D | null = null;
        let nearestCorvetteDist = Number.POSITIVE_INFINITY;
        for (let i = 0; i < corvettes.length; i++) {
            const cv = corvettes[i];
            if (!cv.isAlive) continue;
            const d = Math.hypot(cv.x - submarine.x, cv.z - submarine.z);
            if (d <= maxRangeM && d < nearestCorvetteDist) {
                nearestCorvetteDist = d;
                nearestCorvette = cv;
            }
        }
        if (nearestCorvette !== null) {
            return nearestCorvette;
        }

        let nearestFreighter: TargetShip3D | null = null;
        let nearestFreighterDist = Number.POSITIVE_INFINITY;
        for (let i = 0; i < freighters.length; i++) {
            const f = freighters[i];
            if (!f.isAlive) continue;
            const d = Math.hypot(f.x - submarine.x, f.z - submarine.z);
            if (d <= maxRangeM && d < nearestFreighterDist) {
                nearestFreighterDist = d;
                nearestFreighter = f;
            }
        }
        return nearestFreighter;
    }

    private clearTrackedTarget(): void {
        this.trackedVessel = null;
        this.tdcLocked = false;
        this.tdcLockProgress = 0;
    }

    private hideTorpedoGuides(): void {
        this.leadMarkerNode.visible = false;
        for (let i = 0; i < this.aimDots.length; i++) {
            this.aimDots[i].visible = false;
        }
        for (let i = 0; i < this.ghostTargetDots.length; i++) {
            this.ghostTargetDots[i].visible = false;
        }
    }

    private clampDeckGunTarget(
        rawX: number,
        rawZ: number,
        submarine: Submarine3D
    ): { x: number; z: number } {
        const mount = submarine.getDeckGunMountWorld();
        const dx = rawX - mount.x;
        const dz = rawZ - mount.z;
        const dist = Phaser.Math.Clamp(
            Math.hypot(dx, dz),
            DeckGunSystem.MIN_RANGE,
            DeckGunSystem.MAX_RANGE
        );
        const worldAng = Math.atan2(dx, -dz);
        const relAng = Phaser.Math.Clamp(
            Phaser.Math.Angle.Wrap(worldAng - submarine.headingRad),
            -DeckGunSystem.MAX_ARC_RAD,
            DeckGunSystem.MAX_ARC_RAD
        );
        const clampedWorldAng = submarine.headingRad + relAng;
        this.clampedAimBuffer.x = mount.x + Math.sin(clampedWorldAng) * dist;
        this.clampedAimBuffer.z = mount.z - Math.cos(clampedWorldAng) * dist;
        return this.clampedAimBuffer;
    }

    private registerGuideGeometries(): void {
        this.world3d.registerGeometry('aim-dot', buildCylinderY(0.95, 0.95, 0.2, 6));
        this.world3d.registerGeometry('ghost-dot', buildCylinderY(0.75, 0.75, 0.18, 6));
        this.world3d.registerGeometry('aim-ring', buildCylinderY(4.8, 4.8, 0.22, 14));
        this.world3d.registerGeometry('aim-pin', buildCylinderY(0.35, 0.85, 3.6, 6));
    }
}