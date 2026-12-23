import { applyEmblemToAnchors } from '../config/emblemConfig';
import { ENTITY_SCALE_CONFIG } from '../config/entityScaleConfig';
import { angleWrap, clamp, degToRad, linear, shortestAngleBetween } from '../core/MathUtil';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import type { Effects3D, FxSpawnConfig } from '../engine3d/Effects3D';
import { DepthState } from '../GameTypes';
import { CREW_ANIM_MANNED, CREW_MASK_ALIVE_BITS } from '../net/protocol';
import { getStageDepthConfig, type ThrottleStage } from '../PropulsionMatrix';
import { DeckCrewVisualProxy } from './DeckCrewVisualProxy';
import type { ShellTargetable } from './DeckGunSystem';
import { buildTypeVIICSubmarine, SubmarineMeshRefs } from './SubmarineMeshBuilder';
import type { ShipHitResult } from './TargetShip3D';
import type { TorpedoTargetable } from './TorpedoSystem';

/** 3 círculos longitudinais alinhados ao casco Tipo VIIC (popa, centro, proa) */
export const SUB_HULL_CIRCLE_OFFSETS: readonly number[] = [-9.0, 0, 9.0];
export const SUB_HULL_BEAM_RADIUS_M = 2.6;

/**
 * Representação visual leve (Zero-GC) de um U-Boot remoto no pool fixo de até 4 slots.
 * Reutiliza `buildTypeVIICSubmarine` sem física, bateria ou `DeckCrewSystem`,
 * e implementa `TorpedoTargetable`/`ShellTargetable` para colisões de armas e FF.
 */
export class RemoteSubmarine3D implements TorpedoTargetable, ShellTargetable {
    public active = false;
    public slotId = -1;
    public callsign = '';
    public emblemId = 0;
    public flags = 0;
    public crewMask = CREW_MASK_ALIVE_BITS;
    public crewAnimState = CREW_ANIM_MANNED;
    public isFlakFiring = false;
    public metaVersion = 0;

    public x = 0;
    public y = 0;
    public z = 0;
    public headingRad = 0;
    public depthState: DepthState = 'SURFACE';
    public throttleStage: ThrottleStage = 'KF';
    public speedMps = 0;
    public rudderDeg = 0;
    public hullPct = 100;
    public periscopeExtension = 0;

    private readonly fx: Effects3D;
    private readonly rootNode: Node3D;
    private readonly hullTiltNode: Node3D;
    private readonly mesh: SubmarineMeshRefs;
    private readonly crewProxy: DeckCrewVisualProxy;
    private propSpinRad = 0;
    private currentRollRad = 0;
    private currentPitchRad = 0;
    private gunAzRad = 0;
    private flakAzRad = 0;
    private flakElRad = 0;
    private wakeTimer = 0;
    private smokeTimer = 0;
    private periscopeWakeTimer = 0;
    private readonly worldScratch = { x: 0, y: 0, z: 0 };
    private readonly fxSpawnScratch: FxSpawnConfig = {
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 1,
        s0: 0.3,
        s1: 1.0,
        a0: 0.5,
        color: 0xf0fbff
    };

    private readonly hitResultBuf: ShipHitResult = {
        hit: false,
        sunkNow: false,
        remainingHp: 100,
        maxHp: 100,
        shipName: '',
        tonnage: 0
    };

    constructor(world: ArcadeWorld3D, fx: Effects3D) {
        this.fx = fx;
        this.rootNode = world.addContainer(0, 0, 0);
        this.rootNode.setScale(
            ENTITY_SCALE_CONFIG.submarine.x,
            ENTITY_SCALE_CONFIG.submarine.y,
            ENTITY_SCALE_CONFIG.submarine.z
        );
        this.rootNode.visible = false;

        this.hullTiltNode = new Node3D(null);
        this.rootNode.add(this.hullTiltNode);
        this.mesh = buildTypeVIICSubmarine(world, this.hullTiltNode);
        this.crewProxy = new DeckCrewVisualProxy(
            this.hullTiltNode,
            this.mesh.gunGroup,
            this.mesh.flakMountGroup,
            this.mesh.flakMuzzleFlashNode
        );
    }

    public testTorpedoHit(
        wx: number,
        wy: number,
        wz: number,
        torpedoRadius = 1.6
    ): ShipHitResult {
        const out = this.hitResultBuf;
        out.hit = false;
        if (!this.active || Math.abs(wy - this.y) > 4.5) return out;
        const r = SUB_HULL_BEAM_RADIUS_M + torpedoRadius;
        const rSq = r * r;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        for (let i = 0; i < SUB_HULL_CIRCLE_OFFSETS.length; i++) {
            const off = SUB_HULL_CIRCLE_OFFSETS[i];
            const dx = wx - (this.x + sinH * off);
            const dz = wz - (this.z - cosH * off);
            if (dx * dx + dz * dz <= rSq) {
                out.hit = true;
                out.sunkNow = false;
                out.shipName = this.callsign || `P${this.slotId + 1}`;
                out.remainingHp = 55;
                return out;
            }
        }
        return out;
    }

    public testShellHit(wx: number, wz: number, blastRadius = 3.2): ShipHitResult {
        const out = this.hitResultBuf;
        out.hit = false;
        if (!this.active || this.depthState !== 'SURFACE') return out;
        const r = SUB_HULL_BEAM_RADIUS_M + blastRadius;
        const rSq = r * r;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        for (let i = 0; i < SUB_HULL_CIRCLE_OFFSETS.length; i++) {
            const off = SUB_HULL_CIRCLE_OFFSETS[i];
            const dx = wx - (this.x + sinH * off);
            const dz = wz - (this.z - cosH * off);
            if (dx * dx + dz * dz <= rSq) {
                out.hit = true;
                out.sunkNow = false;
                out.shipName = this.callsign || `P${this.slotId + 1}`;
                out.remainingHp = 78;
                return out;
            }
        }
        return out;
    }

    public testFlakPointHit(wx: number, wy: number, wz: number, radius = 0.6): boolean {
        if (!this.active || this.depthState !== 'SURFACE') return false;
        if (wy < this.y - 0.5 || wy > this.y + 4.5) return false;
        const r = SUB_HULL_BEAM_RADIUS_M + radius;
        const rSq = r * r;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        for (let i = 0; i < SUB_HULL_CIRCLE_OFFSETS.length; i++) {
            const off = SUB_HULL_CIRCLE_OFFSETS[i];
            const dx = wx - (this.x + sinH * off);
            const dz = wz - (this.z - cosH * off);
            if (dx * dx + dz * dz <= rSq) return true;
        }
        return false;
    }

    public setActive(active: boolean): void {
        this.active = active;
        this.rootNode.visible = active;
        if (!active) {
            this.rudderDeg = 0;
            this.currentRollRad = 0;
            this.currentPitchRad = 0;
            this.hullTiltNode.rotationX = 0;
            this.hullTiltNode.rotationZ = 0;
        }
    }

    public applyMeta(slotId: number, callsign: string, emblemId: number, flags: number): void {
        const changed =
            this.slotId !== slotId ||
            this.callsign !== callsign ||
            this.emblemId !== emblemId ||
            this.flags !== flags;
        this.slotId = slotId;
        this.callsign = callsign;
        this.flags = flags;
        if (this.emblemId !== emblemId || changed) {
            this.emblemId = emblemId;
            applyEmblemToAnchors(
                this.mesh.emblemPlatePort,
                this.mesh.emblemPlateStbd,
                this.mesh.emblemPrimsPort,
                this.mesh.emblemPrimsStbd,
                emblemId
            );
        }
        if (changed) {
            this.metaVersion++;
        }
    }

    public applyPose(
        x: number,
        y: number,
        z: number,
        headingRad: number,
        depthState: DepthState,
        periscopeExt: number,
        dt: number
    ): void {
        this.x = x;
        this.y = y;
        this.z = z;
        this.headingRad = headingRad;
        this.depthState = depthState;
        this.periscopeExtension = periscopeExt;

        this.rootNode.setPosition(x, y, z);
        this.rootNode.rotationY = -headingRad;
        this.mesh.periscopeMastNode.y = 2.32 + periscopeExt * 4.5;

        this.propSpinRad += dt * 8.0;
        this.mesh.portProp.rotationZ = this.propSpinRad;
        this.mesh.stbdProp.rotationZ = -this.propSpinRad;

        if (this.hullPct <= 0) {
            const sinkAlpha = clamp(2.5 * dt, 0, 1);
            this.currentRollRad = linear(this.currentRollRad, 0.55, sinkAlpha);
            this.currentPitchRad = linear(this.currentPitchRad, 0.35, sinkAlpha);
        } else {
            const flooding01 = clamp((100 - this.hullPct) / 100, 0, 1);
            const floodRollRad = flooding01 * degToRad(24);
            const turnFactor = clamp(Math.abs(this.speedMps) / 4.0, 0, 1);
            const turnRollRad =
                -(clamp(this.rudderDeg, -35, 35) / 35) * degToRad(7.5) * turnFactor;
            const alpha = 1 - Math.exp(-4.0 * dt);
            this.currentRollRad = linear(
                this.currentRollRad,
                floodRollRad + turnRollRad,
                alpha
            );
            this.currentPitchRad = linear(this.currentPitchRad, 0, alpha);
        }
        this.hullTiltNode.rotationX = this.currentPitchRad;
        this.hullTiltNode.rotationZ = this.currentRollRad;
    }

    public applyWeaponAngles(
        targetGunAzRad: number,
        targetFlakAzRad: number,
        targetFlakElDeg: number,
        blend: number
    ): void {
        this.gunAzRad = angleWrap(
            this.gunAzRad + shortestAngleBetween(this.gunAzRad, targetGunAzRad) * blend
        );
        this.flakAzRad = angleWrap(
            this.flakAzRad + shortestAngleBetween(this.flakAzRad, targetFlakAzRad) * blend
        );
        const targetElRad = degToRad(targetFlakElDeg);
        this.flakElRad += (targetElRad - this.flakElRad) * blend;

        this.mesh.gunGroup.rotationY = -this.gunAzRad;
        this.mesh.flakMountGroup.rotationY = this.flakAzRad;
        this.mesh.flakBarrelPivot.rotationX = -this.flakElRad;
    }

    public triggerGun88Fire(): void {
        this.crewProxy.triggerGun88Reload();
    }

    public setFlakFiring(firing: boolean): void {
        this.isFlakFiring = firing;
        this.crewProxy.setFlakFiring(firing);
    }

    public updateVisuals(
        dt: number,
        distToLocalSubM: number,
        localIsDeep: boolean
    ): void {
        this.crewProxy.update(
            dt,
            distToLocalSubM,
            localIsDeep,
            this.crewMask,
            this.crewAnimState,
            this.depthState
        );

        if (
            !this.active ||
            localIsDeep ||
            distToLocalSubM > 1400 ||
            this.depthState === 'DEEP'
        ) {
            this.wakeTimer = 0;
            this.smokeTimer = 0;
            this.periscopeWakeTimer = 0;
            return;
        }

        const cfg = getStageDepthConfig(this.depthState, this.throttleStage);
        const fxCfg = this.fxSpawnScratch;
        const w = this.worldScratch;

        if (this.depthState === 'SURFACE') {
            this.periscopeWakeTimer = 0;
            const wake = cfg.surfaceWake;

            this.wakeTimer += dt;
            if (this.wakeTimer >= 0.065) {
                this.wakeTimer = 0;
                if (wake > 0.04) {
                    const isReverse = this.throttleStage === 'ZURUCK';
                    const sternWake = isReverse ? Math.max(wake, 0.42) : wake;
                    this.localToWorld((Math.random() - 0.5) * 1.8, 0.1, 32.6);
                    fxCfg.x = w.x;
                    fxCfg.y = 0;
                    fxCfg.z = w.z;
                    fxCfg.vx = (Math.random() - 0.5) * 0.7;
                    fxCfg.vy = 0;
                    fxCfg.vz = (Math.random() - 0.5) * 0.7;
                    fxCfg.life = (1.8 + Math.random() * 1.4) * (0.7 + sternWake * 0.5);
                    fxCfg.s0 = 0.3 + sternWake * 0.5;
                    fxCfg.s1 = 1.2 + sternWake * 1.8;
                    fxCfg.a0 = 0.16 + sternWake * 0.56;
                    fxCfg.color = 0xf0fbff;
                    this.fx.spawn('foam', fxCfg);
                }

                if (
                    this.throttleStage !== 'ZURUCK' &&
                    this.speedMps > 2.4 &&
                    wake > 0.2
                ) {
                    const sinH = Math.sin(this.headingRad);
                    const cosH = Math.cos(this.headingRad);
                    const spread = 0.6 + wake * 0.95;
                    for (let s = 0; s < 2; s++) {
                        const side = s === 0 ? -1 : 1;
                        this.localToWorld(side * 0.85, 0.12, -30.5);
                        fxCfg.x = w.x;
                        fxCfg.y = 0;
                        fxCfg.z = w.z;
                        fxCfg.vx = side * cosH * spread;
                        fxCfg.vy = 0;
                        fxCfg.vz = side * sinH * spread;
                        fxCfg.life = 1.4;
                        fxCfg.s0 = 0.32;
                        fxCfg.s1 = 1.28;
                        fxCfg.a0 = 0.48;
                        fxCfg.color = 0xf0fbff;
                        this.fx.spawn('foam', fxCfg);
                    }
                }
            }

            if (cfg.propulsion === 'DIESEL' && cfg.dieselSmoke > 0 && this.hullPct > 0) {
                const smoke = cfg.dieselSmoke;
                this.smokeTimer += dt;
                const smokeInterval = linear(0.36, 0.075, smoke);
                if (this.smokeTimer >= smokeInterval) {
                    this.smokeTimer = 0;
                    const side = Math.random() > 0.5 ? 1.85 : -1.85;
                    this.localToWorld(side, 1.05, 11.5);
                    fxCfg.x = w.x;
                    fxCfg.y = w.y;
                    fxCfg.z = w.z;
                    fxCfg.vx = (Math.random() - 0.5) * 0.9;
                    fxCfg.vy = 0.9 + Math.random() * (0.7 + smoke * 0.9);
                    fxCfg.vz = (Math.random() - 0.5) * 0.9;
                    fxCfg.life = 1.2 + Math.random() * (0.6 + smoke);
                    fxCfg.s0 = 0.2 + smoke * 0.24;
                    fxCfg.s1 = 0.78 + smoke * 0.95;
                    fxCfg.a0 = 0.18 + smoke * 0.4;
                    fxCfg.color = smoke > 0.65 ? 0x202529 : 0x3b4349;
                    this.fx.spawn('smoke', fxCfg);
                }
            } else {
                this.smokeTimer = 0;
            }
        } else {
            // PERISCOPE (15m): sem fumaça diesel; espuma apenas em HF (moderada) e AK (intensa)
            this.smokeTimer = 0;
            this.wakeTimer = 0;
            if (cfg.periscopeWake && this.periscopeExtension >= 0.3) {
                const isAk = this.throttleStage === 'AK';
                const interval = isAk ? 0.055 : 0.095;
                this.periscopeWakeTimer += dt;
                if (this.periscopeWakeTimer >= interval) {
                    this.periscopeWakeTimer = 0;
                    this.localToWorld(0, 0, -2.1);
                    fxCfg.x = w.x;
                    fxCfg.y = 0;
                    fxCfg.z = w.z;
                    fxCfg.vx = (Math.random() - 0.5) * 0.7;
                    fxCfg.vy = 0;
                    fxCfg.vz = (Math.random() - 0.5) * 0.7;
                    fxCfg.life = isAk ? 2.3 : 1.55;
                    fxCfg.s0 = isAk ? 0.54 : 0.32;
                    fxCfg.s1 = isAk ? 2.15 : 1.25;
                    fxCfg.a0 = isAk ? 0.74 : 0.48;
                    fxCfg.color = 0xf2fcff;
                    this.fx.spawn('foam', fxCfg);
                }
            } else {
                this.periscopeWakeTimer = 0;
            }
        }
    }

    private localToWorld(lx: number, ly: number, lz: number): void {
        const sx = lx * ENTITY_SCALE_CONFIG.submarine.x;
        const sy = ly * ENTITY_SCALE_CONFIG.submarine.y;
        const sz = lz * ENTITY_SCALE_CONFIG.submarine.z;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        this.worldScratch.x = this.x + cosH * sx - sinH * sz;
        this.worldScratch.y = this.y + sy;
        this.worldScratch.z = this.z + sinH * sx + cosH * sz;
    }

    public getFlakMuzzleWorld(out: {
        x: number;
        y: number;
        z: number;
        dirX: number;
        dirY: number;
        dirZ: number;
    }): void {
        const azimuth = Math.PI - this.flakAzRad;
        const elevation = this.flakElRad;
        const reach = 2.02;
        const cosEl = Math.cos(elevation);
        const localX = Math.sin(azimuth) * reach * cosEl;
        const localY = 3.58 + 0.91 + Math.sin(elevation) * reach;
        const localZ = 6.05 - Math.cos(azimuth) * reach * cosEl;
        const sinHeading = Math.sin(this.headingRad);
        const cosHeading = Math.cos(this.headingRad);
        const scaledX = localX * ENTITY_SCALE_CONFIG.submarine.x;
        const scaledZ = localZ * ENTITY_SCALE_CONFIG.submarine.z;
        const worldBearing = this.headingRad + azimuth;
        out.x = this.x + cosHeading * scaledX - sinHeading * scaledZ;
        out.y = this.y + localY * ENTITY_SCALE_CONFIG.submarine.y;
        out.z = this.z + sinHeading * scaledX + cosHeading * scaledZ;
        out.dirX = Math.sin(worldBearing) * cosEl;
        out.dirY = Math.sin(elevation);
        out.dirZ = -Math.cos(worldBearing) * cosEl;
    }

    public getTowerWorld(out: { x: number; y: number; z: number }): void {
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const scale = ENTITY_SCALE_CONFIG.submarine.y;
        const localZ = -1.6 * scale;
        out.x = this.x - sinH * localZ;
        out.y = this.y + 5.5 * scale;
        out.z = this.z + cosH * localZ;
    }
}
