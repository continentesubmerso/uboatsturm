import Phaser from 'phaser';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { Effects3D } from '../engine3d/Effects3D';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import {
    CREW_DIALOGUE_COLORS,
    getCrewDialogue
} from '../config/crewDialogueConfig';
import { ENTITY_SCALE_CONFIG } from '../config/entityScaleConfig';
import { DeckGunSystem } from './DeckGunSystem';
import { DeckCrewSystem } from './DeckCrewSystem';
import { buildTypeVIICSubmarine } from './SubmarineMeshBuilder';
import {
    getStageDepthConfig,
    type StageDepthConfig,
    type ThrottleStage
} from '../PropulsionMatrix';
import {
    HullImpactZone,
    SubsystemId,
    SubsystemState,
    type CrewStationId,
    type CrewStationStatus,
    type CombatMessage,
    type DamageReport,
    type DeckGunFireRequest,
    type DeckGunStatus,
    type DepthState,
    type FlakFireRequest,
    type FlakGunStatus,
    type PropulsionMode,
    type SubmarineControllable,
    type SubmarineTelemetry3D,
    type TorpedoLaunchRequest,
    type TorpedoTubeStatus
} from '../GameTypes';

const rnd = Phaser.Math.FloatBetween;

/**
 * U-Boot Tipo VIIC 3D Low-Poly com escala arcade reduzida para maximizar o campo de visão,
 * máquina de estados de profundidade (SURFACE / PERISCOPE / DEEP), transição automática
 * Diesel/Elétrico em 2m, consumo quadrático de bateria, emersão de emergência,
 * tripulação externa 2+2+2, canhão de convés 88mm e 4 tubos de torpedo de proa.
 */
export class Submarine3D implements SubmarineControllable {
    /** Escala visual reduzida em mais 15% (0.48 * 0.85 = 0.408) para ampliar a leitura tática */
    public static readonly MODEL_SCALE = ENTITY_SCALE_CONFIG.submarine.x;
    private static readonly SCALE_X = ENTITY_SCALE_CONFIG.submarine.x;
    private static readonly SCALE_Y = ENTITY_SCALE_CONFIG.submarine.y;
    private static readonly SCALE_Z = ENTITY_SCALE_CONFIG.submarine.z;
    private static readonly BASE_MODEL_SCALE = 0.408;
    /** Tripulantes 15% maiores para facilitar a leitura visual. */
    public static readonly CREW_SCALE = 0.805;
    private static readonly DECK_GUN_MODEL_SCALE = 1.15;

    public static readonly MAX_RUDDER_DEG = BALANCE_CONFIG.submarine.maxRudderDeg;
    /** Níveis fixos de operação: Superfície (0m), Periscópio (15m) e Profundo (50m) */
    public static readonly FIXED_DEPTHS = [0, 15, 50] as const;
    public static readonly SURFACE_THRESHOLD_M = 2.0;
    public static readonly PERISCOPE_DEPTH_M = 15;
    public static readonly DEEP_THRESHOLD_M = 26.0;
    public static readonly DEEP_DEPTH_M = 50;
    public static readonly MAX_DEPTH_M = 50;

    private static readonly PERI_MAST_RETRACTED_Y = 2.32;
    private static readonly PERI_MAST_EXTENDED_Y = 5.65;

    public static readonly TUBE_COUNT = BALANCE_CONFIG.submarine.torpedoes.tubeCount;
    public static readonly MAX_TORPEDO_TOTAL = BALANCE_CONFIG.submarine.torpedoes.maxTotal;
    public static readonly TUBE_RELOAD_SEC = BALANCE_CONFIG.submarine.torpedoes.tubeReloadSec;
    private static readonly FIRE_INTERVAL_SEC = BALANCE_CONFIG.submarine.torpedoes.fireIntervalSec;
    public static readonly MAX_DECK_GUN_AMMO = BALANCE_CONFIG.submarine.deckGun88.maxAmmo;
    public static readonly DECK_GUN_RELOAD_SEC = BALANCE_CONFIG.submarine.deckGun88.reloadSec;
    public static readonly MAX_FLAK_AMMO = BALANCE_CONFIG.submarine.flak20.maxAmmo;
    public static readonly FLAK_MAGAZINE_SIZE = BALANCE_CONFIG.submarine.flak20.magazineSize;
    /** Giro deliberado do reparo de 88mm (14°/s) para evidenciar o atraso mecânico até o cursor */
    private static readonly GUN_SLEW_RATE_RAD = Phaser.Math.DegToRad(
        BALANCE_CONFIG.submarine.deckGun88.slewRateDegPerSec
    );
    private static readonly GUN_RANGE_SLEW_MPS = BALANCE_CONFIG.submarine.deckGun88.rangeSlewMps;
    private static readonly GUN_MAX_ARC_RAD = Phaser.Math.DegToRad(
        BALANCE_CONFIG.submarine.deckGun88.maxArcDeg
    );
    private static readonly GUN_MOUNT_Z = -10.8;
    private static readonly GUN_MOUNT_Y = 1.52;
    private static readonly GUN_TRUNNION_LOCAL_Y = 0.94;
    private static readonly GUN_TRUNNION_LOCAL_Z = -0.06;
    private static readonly GUN_MUZZLE_LENGTH = 4.38;

    // Velocidade máxima (AK em 0m); tetos por estágio/profundidade vêm da PropulsionMatrix
    public static readonly MAX_AHEAD_MPS = BALANCE_CONFIG.submarine.maxAheadMps;
    private static readonly KNOTS_PER_MPS =
        BALANCE_CONFIG.submarine.maxAheadKnots / BALANCE_CONFIG.submarine.maxAheadMps;
    private static readonly BOW_Z = -34;

    public static readonly MIN_EMERGENCY_RECHARGE_PCT =
        BALANCE_CONFIG.submarine.minEmergencyRechargePct;

    public x = 0;
    public y = 0;
    public z = 0;
    /** Rumo náutico em radianos: 0 = Norte (-Z), +PI/2 = Leste (+X) */
    public headingRad = 0;
    /** Profundidade atual em metros (0m = superfície, 12m = periscópio, 50m = profundo) */
    public depthM = 0;
    public forwardSpeed = 0;

    /** Callbacks conectados pela cena principal */
    public onTorpedoLaunch?: (req: TorpedoLaunchRequest) => void;
    public onDeckGunFire?: (req: DeckGunFireRequest & { elevationRad: number }) => void;
    public onDeckGunReloaded?: () => void;
    public onFlakFire?: (req: FlakFireRequest) => void;
    public onFlakReloaded?: () => void;
    public onCrashDive?: () => void;
    public onEmergencySurface?: () => void;
    public onDepthCommandForced?: (meters: number) => void;
    public onCombatMessage?: (msg: CombatMessage) => void;

    private readonly world: ArcadeWorld3D;
    private readonly fx: Effects3D;
    public readonly rootNode: Node3D;
    private readonly hullTiltNode: Node3D;
    private rudderPivot!: Node3D;
    private portProp!: Node3D;
    private stbdProp!: Node3D;
    private forePlanes!: Node3D;
    private aftPlanes!: Node3D;
    /** Base giratória (azimute) do reparo de 88mm */
    private gunGroup!: Node3D;
    private gunShieldStarboardNode!: Node3D;
    /** Berço de elevação (fixo no recuo) */
    private gunElevationPivot!: Node3D;
    /** Conjunto móvel cano + culatra (desliza para trás no recuo físico) */
    private gunBarrelNode!: Node3D;
    /** Volante/manivela lateral de pontaria girada pelo apontador */
    private gunCrankWheelNode!: Node3D;
    private periscopeMastNode!: Node3D;
    private periscopeHeadPivot!: Node3D;
    private obsPeriscopeNode!: Node3D;
    public readonly flakMountGroup!: Node3D;
    public readonly flakBarrelPivot!: Node3D;
    private readonly flakMuzzleFlashNode!: Node3D;
    private readonly crewSystem: DeckCrewSystem;

    // Comandos vindos das manetes (inicia em KF = 1/3)
    private throttleStage: ThrottleStage = 'KF';
    private rudderCommandDeg = 0;
    private depthCommandM = 0;

    // Estado hidrodinâmico, bateria e casco
    private enginePower = 0;
    private rudderAngleDeg = 0;
    private lateralSpeed = 0;
    private angularVelocityRad = 0;
    private verticalSpeed = 0;
    private currentRollRad = 0;
    private currentPitchRad = 0;
    private prevDepthM = 0;

    private batteryPct = 100;
    private batteryNetRate = 0;
    private batteryWarningArmed = true;
    private batteryCriticalArmed = true;
    private emergencySurfacing = false;
    private crashDiving = false;
    private readonly damage: DamageReport = {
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
    private repairDurationSec = 15;
    private repairElapsedSec = 0;
    private repairHalfAnnounced = false;
    private lastFloodMilestone = 0;
    private fuelEmptyAnnounced = false;
    private sinkingResetTimer = 0;
    private periscopeExtension = 0;
    private prevPeriscopeExtension = 0;
    private periscopeWorldYawRad = 0;

    // Armamento: tubos de torpedo + reserva interna + munição 88mm e postos externos 2+2+2
    private readonly tubeReload: number[] = new Array(Submarine3D.TUBE_COUNT).fill(0);
    private readonly tubeLoaded: boolean[] = new Array(Submarine3D.TUBE_COUNT).fill(true);
    private torpedoReserveCount = Submarine3D.MAX_TORPEDO_TOTAL - Submarine3D.TUBE_COUNT;
    private fireCooldown = 0;
    private deckGunAmmo: number = Submarine3D.MAX_DECK_GUN_AMMO;
    private deckGunCooldown = 0;
    private deckGunReloading = false;
    private deckGunRecoilActive = false;
    private deckGunRecoilAgeSec = 0;
    private deckGunRecoilOffset = 0;
    private readonly deckGunMuzzleScratch = {
        x: 0,
        y: 0,
        z: 0,
        dirX: 0,
        dirY: 0,
        dirZ: 0
    };
    private deckGunTargetX = 0;
    private deckGunTargetZ = -180;
    private deckGunActualDistance = 210;
    private deckGunDesiredDistance = 210;
    private deckGunElevationRad = 0.03;
    private deckGunDesiredBearingRad = 0;
    private gunIsSlewing = false;
    private gunCrankPhase = 0;
    private hasCustomGunTarget = false;
    private flakAmmo = Submarine3D.MAX_FLAK_AMMO;
    private flakMagAmmo: number = Submarine3D.FLAK_MAGAZINE_SIZE;
    private flakReloading = false;
    private flakReloadCooldown = 0;
    private flakFireCooldown = 0;
    private flakTriggerHeld = false;
    private flakAzimuthRad = Math.PI;
    private flakDesiredAzimuthRad = Math.PI;
    private flakElevationRad = Phaser.Math.DegToRad(35);
    private flakDesiredElevationRad = Phaser.Math.DegToRad(35);
    private flakScanTimer = 2.8;
    private flakRecoilAgeSec = 0;
    private flakRecoilOffset = 0;
    private flakMuzzleFlashRemainingSec = 0;
    private readonly flakMuzzleScratch: FlakFireRequest = {
        x: 0,
        y: 0,
        z: 0,
        dirX: 0,
        dirY: 0,
        dirZ: 0
    };
    private readonly flakStatusBuffer: FlakGunStatus = {
        ammoRemaining: Submarine3D.MAX_FLAK_AMMO,
        maxAmmo: Submarine3D.MAX_FLAK_AMMO,
        magazineAmmo: Submarine3D.FLAK_MAGAZINE_SIZE,
        magazineSize: Submarine3D.FLAK_MAGAZINE_SIZE,
        reloadProgress: 1,
        reloadRemainingSec: 0,
        canFire: false,
        allowedByDepth: false,
        crewState: 'MANNED',
        activeGunners: 2,
        isReloading: false,
        isBlockedByTower: false,
        actualAzimuthDeg: 180,
        desiredAzimuthDeg: 180,
        actualElevationDeg: 35,
        desiredElevationDeg: 35,
        effectiveRangeM: -1,
        targetRelativeBearingDeg: Number.NaN
    };

    // Temporizadores de partículas
    private wakeTimer = 0;
    private smokeTimer = 0;

    constructor(world: ArcadeWorld3D, fx: Effects3D, x = 0, z = 0) {
        this.world = world;
        this.fx = fx;
        this.x = x;
        this.z = z;

        this.rootNode = world.addContainer(x, 0, z);
        this.rootNode.setScale(
            Submarine3D.SCALE_X,
            Submarine3D.SCALE_Y,
            Submarine3D.SCALE_Z
        );
        this.hullTiltNode = new Node3D(null);
        this.rootNode.add(this.hullTiltNode);
        const mesh = buildTypeVIICSubmarine(world, this.hullTiltNode);
        this.rudderPivot = mesh.rudderPivot;
        this.portProp = mesh.portProp;
        this.stbdProp = mesh.stbdProp;
        this.forePlanes = mesh.forePlanes;
        this.aftPlanes = mesh.aftPlanes;
        this.gunGroup = mesh.gunGroup;
        this.gunShieldStarboardNode = mesh.gunShieldStarboardNode;
        this.gunElevationPivot = mesh.gunElevationPivot;
        this.gunBarrelNode = mesh.gunBarrelNode;
        this.gunCrankWheelNode = mesh.gunCrankWheelNode;
        this.periscopeMastNode = mesh.periscopeMastNode;
        this.periscopeHeadPivot = mesh.periscopeHeadPivot;
        this.obsPeriscopeNode = mesh.obsPeriscopeNode;
        this.flakMountGroup = mesh.flakMountGroup;
        this.flakBarrelPivot = mesh.flakBarrelPivot;
        this.flakMuzzleFlashNode = mesh.flakMuzzleFlashNode;
        this.crewSystem = new DeckCrewSystem({
            hullTiltNode: this.hullTiltNode,
            gunGroup: this.gunGroup,
            gunShieldStarboardNode: this.gunShieldStarboardNode,
            fx: this.fx,
            getDepthState: () => this.getDepthState(),
            isGunSlewing: () => this.gunIsSlewing,
            setGunSlewing: (value) => {
                this.gunIsSlewing = value;
            },
            getGunCrankPhase: () => this.gunCrankPhase,
            isDeckGunReloading: () => this.deckGunReloading,
            setDeckGunReloading: (value) => {
                this.deckGunReloading = value;
            },
            getDeckGunCooldown: () => this.deckGunCooldown,
            setDeckGunCooldown: (value) => {
                this.deckGunCooldown = value;
            },
            onDeckGunReloaded: () => this.onDeckGunReloaded?.(),
            flakMountGroup: this.flakMountGroup,
            isFlakReloading: () => this.flakReloading,
            getFlakReloadProgress: () => this.getFlakReloadProgress(),
            getFlakAzimuthRad: () => this.flakAzimuthRad,
            getFlakElevationRad: () => this.flakElevationRad,
            isFlakFiring: () =>
                this.flakMuzzleFlashRemainingSec > 0 ||
                (this.flakTriggerHeld && this.flakMagAmmo > 0 && !this.flakReloading),
            localToWorld: (lx, ly, lz) => this.localToWorld(lx, ly, lz)
        });
        this.flakMountGroup.rotationY = 0;

        // Inicia navegando na superfície no estágio KF (1/3)
        const startFactor = getStageDepthConfig('SURFACE', 'KF').speedCeilingFactor;
        this.enginePower = startFactor;
        this.forwardSpeed = startFactor * Submarine3D.MAX_AHEAD_MPS;
    }

    // ---------------------------------------------------------------- Máquina de Estados

    public getDepthState(): DepthState {
        if (this.depthM <= Submarine3D.SURFACE_THRESHOLD_M) {
            return 'SURFACE';
        }
        if (this.depthM <= Submarine3D.DEEP_THRESHOLD_M) {
            return 'PERISCOPE';
        }
        return 'DEEP';
    }

    public getPropulsionMode(): PropulsionMode {
        if (this.getDepthState() === 'SURFACE' && this.damage.fuelPct <= 0) {
            return 'ELECTRIC';
        }
        return this.getActiveStageConfig().propulsion;
    }

    public getEffectiveThrottleStage(): ThrottleStage {
        if (this.damage.engines === SubsystemState.CRITICAL) {
            if (this.throttleStage === 'HF' || this.throttleStage === 'AK') {
                return 'KF';
            }
        } else if (this.damage.engines === SubsystemState.DAMAGED) {
            if (this.throttleStage === 'AK') {
                return 'HF';
            }
        }
        return this.throttleStage;
    }

    public getActiveStageConfig(): StageDepthConfig {
        return getStageDepthConfig(this.getDepthState(), this.getEffectiveThrottleStage());
    }

    public static snapToFixedDepth(meters: number): 0 | 15 | 50 {
        if (meters < 7.5) {
            return 0;
        }
        if (meters <= 32.5) {
            return 15;
        }
        return 50;
    }

    public isPeriscopeAdequateDepth(): boolean {
        return (
            !this.emergencySurfacing &&
            !this.crashDiving &&
            this.depthCommandM === Submarine3D.PERISCOPE_DEPTH_M &&
            this.depthM >= 9.5 &&
            this.depthM <= 21.5
        );
    }

    public setPeriscopeWorldYaw(yawRad: number): void {
        this.periscopeWorldYawRad = yawRad;
    }

    public isPeriscopeWakeVisible(): boolean {
        if (this.getDepthState() !== 'PERISCOPE') {
            return false;
        }
        return this.getActiveStageConfig().periscopeWake && this.periscopeExtension >= 0.3;
    }

    // ---------------------------------------------------------------- Comandos

    public setThrottleStage(stage: ThrottleStage): void {
        this.throttleStage = stage;
    }

    public getThrottleStage(): ThrottleStage {
        return this.throttleStage;
    }

    public setRudderCommand(degrees: number): void {
        this.rudderCommandDeg = Phaser.Math.Clamp(
            degrees,
            -Submarine3D.MAX_RUDDER_DEG,
            Submarine3D.MAX_RUDDER_DEG
        );
    }

    public setDepthCommand(meters: number): void {
        if (this.emergencySurfacing || this.damage.pressureHull === SubsystemState.CRITICAL) {
            this.depthCommandM = 0;
            if (this.damage.pressureHull === SubsystemState.CRITICAL && meters > 0) {
                this.onCombatMessage?.({
                    title: getCrewDialogue('hullCriticalFlooding'),
                    color: CREW_DIALOGUE_COLORS.damageCrit
                });
            }
            return;
        }
        let snapped = Submarine3D.snapToFixedDepth(meters);
        if (
            snapped >= Submarine3D.DEEP_DEPTH_M &&
            (this.damage.pressureHull >= SubsystemState.DAMAGED ||
                this.damage.ballastHatch >= SubsystemState.DAMAGED)
        ) {
            snapped = Submarine3D.PERISCOPE_DEPTH_M;
            this.crashDiving = false;
            this.onCombatMessage?.({
                title:
                    this.damage.pressureHull >= SubsystemState.DAMAGED
                        ? getCrewDialogue('hullDamaged50mBlocked')
                        : getCrewDialogue('ballastDamaged'),
                color: CREW_DIALOGUE_COLORS.damageWarn
            });
            this.onDepthCommandForced?.(snapped);
        } else if (snapped < Submarine3D.DEEP_DEPTH_M) {
            this.crashDiving = false;
        }
        this.depthCommandM = snapped;
        if (
            snapped > 0 &&
            this.depthM <= Submarine3D.SURFACE_THRESHOLD_M &&
            (this.crewSystem.state === 'MANNED' || this.crewSystem.state === 'MANNING')
        ) {
            this.crewSystem.beginRetraction(false);
        }
    }

    public triggerCrashDive(): void {
        if (this.emergencySurfacing || this.damage.pressureHull === SubsystemState.CRITICAL) {
            return;
        }
        if (this.damage.ballastHatch >= SubsystemState.DAMAGED) {
            this.onCombatMessage?.({
                title: getCrewDialogue('ballastDamaged'),
                color: CREW_DIALOGUE_COLORS.damageWarn
            });
            return;
        }
        if (this.damage.pressureHull >= SubsystemState.DAMAGED) {
            this.setDepthCommand(Submarine3D.PERISCOPE_DEPTH_M);
            return;
        }
        const wasAlreadyCrashDiving = this.crashDiving && this.depthM > Submarine3D.DEEP_THRESHOLD_M;
        this.crashDiving = true;
        this.depthCommandM = Submarine3D.DEEP_DEPTH_M;
        if (!wasAlreadyCrashDiving) {
            this.onCrashDive?.();
        }
        if (
            this.depthM <= Submarine3D.SURFACE_THRESHOLD_M &&
            (this.crewSystem.state === 'MANNED' || this.crewSystem.state === 'MANNING')
        ) {
            this.crewSystem.beginRetraction(true);
        }
        this.onDepthCommandForced?.(Submarine3D.DEEP_DEPTH_M);

        // Jato visual imediato dos tanques de lastro abrindo em mergulho de emergência
        for (let i = 0; i < 16; i++) {
            const p = this.localToWorld(rnd(-2.2, 2.2), 1.4, rnd(-24, 24));
            if (this.depthM < 3) {
                this.fx.spawn('spray', {
                    x: p.x,
                    y: this.world.getWaveHeightAt(p.x, p.z) + 0.3,
                    z: p.z,
                    vx: rnd(-1.4, 1.4),
                    vy: rnd(4.5, 9),
                    vz: rnd(-1.4, 1.4),
                    gravity: -18,
                    life: rnd(0.8, 1.3),
                    s0: 0.38,
                    s1: 1.0,
                    a0: 0.88
                });
            } else {
                this.fx.spawn('bubble', {
                    x: p.x,
                    y: p.y,
                    z: p.z,
                    vy: rnd(1.5, 3.2),
                    life: rnd(1.2, 2.2),
                    s0: 0.18,
                    s1: 0.45,
                    a0: 0.8
                });
            }
        }

        if (this.batteryPct > 55) this.batteryWarningArmed = true;
        else if (this.batteryPct < 50 && this.batteryWarningArmed) {
            this.batteryWarningArmed = false;
            this.onCombatMessage?.({
                title: getCrewDialogue('batteryWarning'),
                color: CREW_DIALOGUE_COLORS.warning
            });
        }
        if (this.batteryPct > 15) this.batteryCriticalArmed = true;
        else if (this.batteryPct < 10 && this.batteryCriticalArmed) {
            this.batteryCriticalArmed = false;
            this.onCombatMessage?.({
                title: getCrewDialogue('batteryCritical'),
                color: CREW_DIALOGUE_COLORS.critical
            });
        }
    }

    public setDeckGunDesiredWorld(targetX: number, targetZ: number): void {
        this.deckGunTargetX = targetX;
        this.deckGunTargetZ = targetZ;
        this.hasCustomGunTarget = true;
    }

    public setDeckGunManualAim(relativeBearingDeg: number, rangeM: number): void {
        if (this.getActiveGunnerCount() <= 0 || this.getDepthState() !== 'SURFACE') {
            return;
        }
        const relativeBearing = Phaser.Math.Clamp(
            Phaser.Math.DegToRad(relativeBearingDeg),
            -Submarine3D.GUN_MAX_ARC_RAD,
            Submarine3D.GUN_MAX_ARC_RAD
        );
        const distance = Phaser.Math.Clamp(
            rangeM,
            BALANCE_CONFIG.submarine.deckGun88.minRangeM,
            BALANCE_CONFIG.submarine.deckGun88.maxRangeM
        );
        const worldBearing = this.headingRad + relativeBearing;
        const mountLocalZ =
            Submarine3D.GUN_MOUNT_Z +
            Submarine3D.GUN_TRUNNION_LOCAL_Z * Submarine3D.DECK_GUN_MODEL_SCALE;
        const mountX =
            this.x - Math.sin(this.headingRad) * mountLocalZ * Submarine3D.SCALE_Z;
        const mountZ =
            this.z + Math.cos(this.headingRad) * mountLocalZ * Submarine3D.SCALE_Z;
        this.setDeckGunDesiredWorld(
            mountX + Math.sin(worldBearing) * distance,
            mountZ - Math.cos(worldBearing) * distance
        );
    }

    public getDeckGunDesiredWorld(): { x: number; z: number } {
        if (!this.hasCustomGunTarget) {
            const sinH = Math.sin(this.headingRad);
            const cosH = Math.cos(this.headingRad);
            return {
                x: this.x + sinH * 210,
                z: this.z - cosH * 210
            };
        }
        return { x: this.deckGunTargetX, z: this.deckGunTargetZ };
    }

    public getDeckGunAimWorld(): { x: number; z: number } {
        const mount = this.getDeckGunMountWorld();
        const actualBearing = this.headingRad - this.gunGroup.rotationY;
        return {
            x: mount.x + Math.sin(actualBearing) * this.deckGunActualDistance,
            z: mount.z - Math.cos(actualBearing) * this.deckGunActualDistance
        };
    }

    public getDeckGunTrajectoryPose(out: {
        muzzleX: number;
        muzzleY: number;
        muzzleZ: number;
        targetX: number;
        targetZ: number;
        elevationRad: number;
    }): void {
        const muzzle = this.getDeckGunMuzzleWorld();
        const sinHeading = Math.sin(this.headingRad);
        const cosHeading = Math.cos(this.headingRad);
        const mountLocalZ =
            Submarine3D.GUN_MOUNT_Z +
            Submarine3D.GUN_TRUNNION_LOCAL_Z * Submarine3D.DECK_GUN_MODEL_SCALE;
        const mountX =
            this.x - sinHeading * mountLocalZ * Submarine3D.SCALE_Z;
        const mountZ =
            this.z + cosHeading * mountLocalZ * Submarine3D.SCALE_Z;
        const worldBearing = this.headingRad - this.gunGroup.rotationY;

        out.muzzleX = muzzle.x;
        out.muzzleY = muzzle.y;
        out.muzzleZ = muzzle.z;
        out.targetX = mountX + Math.sin(worldBearing) * this.deckGunActualDistance;
        out.targetZ = mountZ - Math.cos(worldBearing) * this.deckGunActualDistance;
        out.elevationRad = this.deckGunElevationRad;
    }

    public getDeckGunMountWorld(): { x: number; y: number; z: number } {
        return this.localToWorld(
            0,
            Submarine3D.GUN_MOUNT_Y +
                Submarine3D.GUN_TRUNNION_LOCAL_Y * Submarine3D.DECK_GUN_MODEL_SCALE,
            Submarine3D.GUN_MOUNT_Z +
                Submarine3D.GUN_TRUNNION_LOCAL_Z * Submarine3D.DECK_GUN_MODEL_SCALE
        );
    }

    public getDeckGunOpticPose(eye: Phaser.Math.Vector3, target: Phaser.Math.Vector3): void {
        const sinHeading = Math.sin(this.headingRad);
        const cosHeading = Math.cos(this.headingRad);
        const mountLocalZ = Submarine3D.GUN_MOUNT_Z * Submarine3D.SCALE_Z;
        const mountX = this.x - sinHeading * mountLocalZ;
        const mountZ = this.z + cosHeading * mountLocalZ;
        const worldBearing = this.headingRad - this.gunGroup.rotationY;
        const rearOffset = 1.65 * Submarine3D.SCALE_Z;
        const portOffset = -0.32 * Submarine3D.SCALE_X;
        eye.set(
            mountX + Math.cos(worldBearing) * portOffset - Math.sin(worldBearing) * rearOffset,
            this.y +
                (Submarine3D.GUN_MOUNT_Y +
                    Submarine3D.GUN_TRUNNION_LOCAL_Y * Submarine3D.DECK_GUN_MODEL_SCALE +
                    0.28) *
                    Submarine3D.SCALE_Y,
            mountZ + Math.sin(worldBearing) * portOffset + Math.cos(worldBearing) * rearOffset
        );

        const levelPitch = Phaser.Math.DegToRad(-0.5);
        const cosPitch = Math.cos(levelPitch);
        target.set(
            eye.x + Math.sin(worldBearing) * cosPitch * 120,
            eye.y + Math.sin(levelPitch) * 120,
            eye.z - Math.cos(worldBearing) * cosPitch * 120
        );
    }

    public setGunnerPointerVisible(visible: boolean): void {
        this.crewSystem.setGunnerPointerVisible(visible);
    }

    /** Posição exata da boca do cano 88mm no mundo considerando azimute, elevação e recuo atual. */
    private getDeckGunMuzzleWorld(): {
        x: number;
        y: number;
        z: number;
        dirX: number;
        dirY: number;
        dirZ: number;
    } {
        const relBearing = -this.gunGroup.rotationY;
        const elev = this.deckGunElevationRad;
        const barrelReach =
            Math.max(2.2, Submarine3D.GUN_MUZZLE_LENGTH - this.deckGunRecoilOffset) *
            Submarine3D.DECK_GUN_MODEL_SCALE;
        const horizReach = barrelReach * Math.cos(elev);
        const vertReach = barrelReach * Math.sin(elev);

        const lx = Math.sin(relBearing) * horizReach;
        const ly =
            Submarine3D.GUN_MOUNT_Y +
            (Submarine3D.GUN_TRUNNION_LOCAL_Y + 0.02) * Submarine3D.DECK_GUN_MODEL_SCALE +
            vertReach;
        const lz =
            Submarine3D.GUN_MOUNT_Z +
            Submarine3D.GUN_TRUNNION_LOCAL_Z * Submarine3D.DECK_GUN_MODEL_SCALE -
            Math.cos(relBearing) * horizReach;

        const localX = lx * Submarine3D.SCALE_X;
        const localY = ly * Submarine3D.SCALE_Y;
        const localZ = lz * Submarine3D.SCALE_Z;
        const sinHeading = Math.sin(this.headingRad);
        const cosHeading = Math.cos(this.headingRad);
        const worldBearing = this.headingRad + relBearing;
        const cosE = Math.cos(elev);
        const muzzle = this.deckGunMuzzleScratch;
        muzzle.x = this.x + cosHeading * localX - sinHeading * localZ;
        muzzle.y = this.y + localY;
        muzzle.z = this.z + sinHeading * localX + cosHeading * localZ;
        muzzle.dirX = Math.sin(worldBearing) * cosE;
        muzzle.dirY = Math.sin(elev);
        muzzle.dirZ = -Math.cos(worldBearing) * cosE;
        return muzzle;
    }

    /** Dados dos seis postos de combate ativos. */
    public getCrewStations(): CrewStationStatus[] {
        return this.crewSystem.getCrewStations();
    }

    public isCrewStationActive(id: CrewStationId): boolean {
        return this.crewSystem.isCrewStationActive(id);
    }

    public getActiveLookoutCount(): number {
        return this.crewSystem.getActiveCount('lookout');
    }

    public getActiveGunnerCount(): number {
        return this.crewSystem.getActiveCount('gunner');
    }

    public getActiveFlakCount(): number {
        return this.crewSystem.getActiveCount('flak');
    }

    public setFlakManualAim(relativeAzimuthDeg: number, elevationDeg: number): void {
        const config = BALANCE_CONFIG.submarine.flak20;
        this.flakDesiredAzimuthRad = Phaser.Math.Angle.Wrap(
            Phaser.Math.DegToRad(Phaser.Math.Angle.WrapDegrees(relativeAzimuthDeg))
        );
        this.flakDesiredElevationRad = Phaser.Math.DegToRad(
            Phaser.Math.Clamp(elevationDeg, config.minElevDeg, config.maxElevDeg)
        );
    }

    public setFlakTrigger(held: boolean): void {
        this.flakTriggerHeld = held;
    }

    public setFlakDesiredWorldTarget(targetX: number, targetY: number, targetZ: number): void {
        const dx = targetX - this.x;
        const dz = targetZ - this.z;
        const worldBearing = Math.atan2(dx, -dz);
        this.flakDesiredAzimuthRad = Phaser.Math.Angle.Wrap(worldBearing - this.headingRad);

        const horizontalDistance = Math.max(1, Math.hypot(dx, dz));
        const muzzleBaseY =
            this.y + (3.58 + 0.91) * Submarine3D.SCALE_Y;
        const elevation = Math.atan2(targetY - muzzleBaseY, horizontalDistance);
        this.flakDesiredElevationRad = Phaser.Math.DegToRad(
            Phaser.Math.Clamp(
                Phaser.Math.RadToDeg(elevation),
                BALANCE_CONFIG.submarine.flak20.minElevDeg,
                BALANCE_CONFIG.submarine.flak20.maxElevDeg
            )
        );
    }

    public setFlakGunnerVisible(visible: boolean): void {
        this.crewSystem.setFlakGunnerVisible(visible);
    }

    public updateFlakGun(dt: number, allowAutomaticSweep: boolean, hasAutomaticTarget: boolean): void {
        if (dt <= 0) return;
        const config = BALANCE_CONFIG.submarine.flak20;
        const activeFlak = this.getActiveFlakCount();
        const operable =
            this.getDepthState() === 'SURFACE' &&
            this.crewSystem.state === 'MANNED' &&
            activeFlak > 0;

        if (allowAutomaticSweep && operable && !hasAutomaticTarget) {
            this.flakScanTimer -= dt;
            if (this.flakScanTimer <= 0) {
                const broadSweep = Math.random() < 0.3;
                const sweepDeg = broadSweep
                    ? Phaser.Math.FloatBetween(110, 180)
                    : Phaser.Math.FloatBetween(25, 65);
                const direction = Math.random() < 0.5 ? -1 : 1;
                this.flakDesiredAzimuthRad = Phaser.Math.Angle.Wrap(
                    this.flakAzimuthRad + Phaser.Math.DegToRad(sweepDeg * direction)
                );
                this.flakDesiredElevationRad = Phaser.Math.DegToRad(
                    Phaser.Math.FloatBetween(22, 62)
                );
                this.flakScanTimer = Phaser.Math.FloatBetween(2.2, 5.5);
            }
        }

        const crewRate = activeFlak === 1 ? 0.75 : 1;
        if (operable) {
            this.flakAzimuthRad = moveAngleTowards(
                this.flakAzimuthRad,
                this.flakDesiredAzimuthRad,
                Phaser.Math.DegToRad(config.slewRateDegPerSec * crewRate) * dt
            );
            this.flakElevationRad = moveTowards(
                this.flakElevationRad,
                this.flakDesiredElevationRad,
                Phaser.Math.DegToRad(config.elevRateDegPerSec * crewRate) * dt
            );
        }
        this.flakMountGroup.rotationY = Math.PI - this.flakAzimuthRad;
        this.flakBarrelPivot.rotationX = -this.flakElevationRad;

        if (this.flakRecoilOffset > 0) {
            this.flakRecoilAgeSec += dt;
            this.flakRecoilOffset = Math.max(0, 0.34 * Math.exp(-19 * this.flakRecoilAgeSec));
        } else {
            this.flakRecoilAgeSec = 0;
        }
        this.flakBarrelPivot.z = -this.flakRecoilOffset;
        this.flakMuzzleFlashRemainingSec = Math.max(0, this.flakMuzzleFlashRemainingSec - dt);
        this.flakMuzzleFlashNode.visible = this.flakMuzzleFlashRemainingSec > 0;

        this.flakFireCooldown = Math.max(0, this.flakFireCooldown - dt);
        if (this.flakReloading && operable) {
            this.flakReloadCooldown = Math.max(0, this.flakReloadCooldown - dt);
            if (this.flakReloadCooldown <= 0) {
                this.flakMagAmmo = Math.min(Submarine3D.FLAK_MAGAZINE_SIZE, this.flakAmmo);
                this.flakReloading = false;
                this.onFlakReloaded?.();
            }
        }

        if (!this.flakTriggerHeld || !operable || this.flakReloading) return;
        if (this.flakAmmo <= 0 || this.flakMagAmmo <= 0) {
            this.beginFlakReload(activeFlak);
            return;
        }
        if (this.flakFireCooldown > 0 || this.isFlakBlockedByTower()) return;

        this.flakAmmo--;
        this.flakMagAmmo--;
        if (this.flakAmmo === 0) {
            this.onCombatMessage?.({
                title: getCrewDialogue('flakAmmoEmpty'),
                color: CREW_DIALOGUE_COLORS.casualty
            });
        }
        this.flakFireCooldown = config.fireIntervalSec;
        this.flakRecoilAgeSec = 0;
        this.flakRecoilOffset = 0.34;
        this.flakMuzzleFlashRemainingSec = 0.055;
        this.flakMuzzleFlashNode.visible = true;
        this.getFlakMuzzleWorld(this.flakMuzzleScratch);
        this.onFlakFire?.(this.flakMuzzleScratch);
        if (this.flakMagAmmo <= 0 && this.flakAmmo > 0) {
            this.beginFlakReload(activeFlak);
        }
    }

    public getFlakStatus(): FlakGunStatus {
        const out = this.flakStatusBuffer;
        const activeGunners = this.getActiveFlakCount();
        const allowedByDepth =
            this.getDepthState() === 'SURFACE' &&
            this.crewSystem.state === 'MANNED' &&
            activeGunners > 0 &&
            this.damage.deckGun88Mech < SubsystemState.CRITICAL;
        const reloadDuration =
            activeGunners === 1
                ? BALANCE_CONFIG.submarine.flak20.reloadSecOneCrew
                : BALANCE_CONFIG.submarine.flak20.reloadSecTwoCrew;
        out.ammoRemaining = this.flakAmmo;
        out.magazineAmmo = this.flakMagAmmo;
        out.reloadProgress = this.flakReloading
            ? Phaser.Math.Clamp(1 - this.flakReloadCooldown / reloadDuration, 0, 1)
            : this.flakAmmo > 0
              ? 1
              : 0;
        out.reloadRemainingSec = this.flakReloading ? this.flakReloadCooldown : 0;
        out.canFire =
            allowedByDepth &&
            this.flakAmmo > 0 &&
            this.flakMagAmmo > 0 &&
            !this.flakReloading &&
            this.flakFireCooldown <= 0 &&
            !this.isFlakBlockedByTower();
        out.allowedByDepth = allowedByDepth;
        out.crewState = this.crewSystem.state;
        out.activeGunners = activeGunners;
        out.isReloading = this.flakReloading;
        out.isBlockedByTower = this.isFlakBlockedByTower();
        out.actualAzimuthDeg = Phaser.Math.Angle.WrapDegrees(
            Phaser.Math.RadToDeg(this.flakAzimuthRad)
        );
        out.desiredAzimuthDeg = Phaser.Math.Angle.WrapDegrees(
            Phaser.Math.RadToDeg(this.flakDesiredAzimuthRad)
        );
        out.actualElevationDeg = Phaser.Math.RadToDeg(this.flakElevationRad);
        out.desiredElevationDeg = Phaser.Math.RadToDeg(this.flakDesiredElevationRad);
        return out;
    }

    public getFlakOpticPose(eye: Phaser.Math.Vector3, target: Phaser.Math.Vector3): void {
        const sinHeading = Math.sin(this.headingRad);
        const cosHeading = Math.cos(this.headingRad);
        const mountLocalZ = 6.05 * Submarine3D.SCALE_Z;
        const mountX = this.x - sinHeading * mountLocalZ;
        const mountY = this.y + 4.49 * Submarine3D.SCALE_Y;
        const mountZ = this.z + cosHeading * mountLocalZ;
        const bearing = this.headingRad + this.flakAzimuthRad;
        const sinBearing = Math.sin(bearing);
        const cosBearing = Math.cos(bearing);
        const cosElevation = Math.cos(this.flakElevationRad);
        const sinElevation = Math.sin(this.flakElevationRad);
        eye.set(
            mountX - sinBearing * 1.18 - cosBearing * 0.34,
            mountY + 0.1,
            mountZ + cosBearing * 1.18 - sinBearing * 0.34
        );
        target.set(
            eye.x + sinBearing * cosElevation * 140,
            eye.y + sinElevation * 140,
            eye.z - cosBearing * cosElevation * 140
        );
    }

    public isFlakBlockedByTower(): boolean {
        return (
            Math.abs(Phaser.Math.Angle.WrapDegrees(Phaser.Math.RadToDeg(this.flakAzimuthRad))) <
                BALANCE_CONFIG.submarine.flak20.towerBlockAzimuthDeg &&
            Phaser.Math.RadToDeg(this.flakElevationRad) <
                BALANCE_CONFIG.submarine.flak20.towerBlockMaxElevDeg
        );
    }

    private getFlakMuzzleWorld(out: FlakFireRequest): FlakFireRequest {
        const azimuth = this.flakAzimuthRad;
        const elevation = this.flakElevationRad;
        const reach = 2.02 - this.flakRecoilOffset;
        const cosElevation = Math.cos(elevation);
        const localX = Math.sin(azimuth) * reach * cosElevation;
        const localY = 3.58 + 0.91 + Math.sin(elevation) * reach;
        const localZ = 6.05 - this.flakRecoilOffset - Math.cos(azimuth) * reach * cosElevation;
        const sinHeading = Math.sin(this.headingRad);
        const cosHeading = Math.cos(this.headingRad);
        const scaledX = localX * Submarine3D.SCALE_X;
        const scaledZ = localZ * Submarine3D.SCALE_Z;
        const worldBearing = this.headingRad + azimuth;
        out.x = this.x + cosHeading * scaledX - sinHeading * scaledZ;
        out.y = this.y + localY * Submarine3D.SCALE_Y;
        out.z = this.z + sinHeading * scaledX + cosHeading * scaledZ;
        out.dirX = Math.sin(worldBearing) * cosElevation;
        out.dirY = Math.sin(elevation);
        out.dirZ = -Math.cos(worldBearing) * cosElevation;
        return out;
    }

    private beginFlakReload(activeGunners: number): void {
        if (this.flakAmmo <= 0 || activeGunners <= 0 || this.flakReloading) return;
        this.flakReloading = true;
        this.flakReloadCooldown =
            activeGunners === 1
                ? BALANCE_CONFIG.submarine.flak20.reloadSecOneCrew
                : BALANCE_CONFIG.submarine.flak20.reloadSecTwoCrew;
        this.onCombatMessage?.({
            title: getCrewDialogue('flakReload'),
            color: CREW_DIALOGUE_COLORS.routine
        });
    }

    private getFlakReloadProgress(): number {
        if (!this.flakReloading) return 1;
        const activeGunners = this.getActiveFlakCount();
        const duration =
            activeGunners === 1
                ? BALANCE_CONFIG.submarine.flak20.reloadSecOneCrew
                : BALANCE_CONFIG.submarine.flak20.reloadSecTwoCrew;
        return Phaser.Math.Clamp(1 - this.flakReloadCooldown / duration, 0, 1);
    }

    public getLookoutRangeMultiplier(): number {
        const count = this.getActiveLookoutCount();
        return count >= 2 ? 1 : count === 1 ? 0.5 : 0;
    }

    public getExposedCrewCount(): number {
        return this.crewSystem.getExposedCount(this.getDepthState());
    }

    public inflictExposedCrewCasualty(
        impactWorldX?: number,
        impactWorldZ?: number,
        preferredRole?: 'lookout' | 'gunner' | 'flak'
    ): { id: CrewStationId; role: 'lookout' | 'gunner' | 'flak'; remainingInRole: number } | null {
        return this.crewSystem.inflictExposedCasualty(impactWorldX, impactWorldZ, preferredRole);
    }

    /**
     * Checa impacto de projétil naval ou estilhaços próximos contra a caixa orientada do casco do U-Boat.
     */
    public testHullShellImpact(
        wx: number,
        wz: number,
        nearSplashRadius = 6.8
    ): { directHit: boolean; nearMiss: boolean; localZ: number; distToHull: number } {
        if (this.depthM > 5.2) {
            return { directHit: false, nearMiss: false, localZ: 0, distToHull: 999 };
        }
        const dx = wx - this.x;
        const dz = wz - this.z;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const lx = cosH * dx + sinH * dz;
        const lz = -sinH * dx + cosH * dz;

        const halfBeam = 2.25 * (Submarine3D.SCALE_X / Submarine3D.BASE_MODEL_SCALE);
        const halfLength = 14.0 * (Submarine3D.SCALE_Z / Submarine3D.BASE_MODEL_SCALE);
        const overX = Math.max(0, Math.abs(lx) - halfBeam);
        const overZ = Math.max(0, Math.abs(lz) - halfLength);
        const distToHull = Math.hypot(overX, overZ);

        const directHit = this.depthM <= 4.2 && distToHull <= 0.65;
        const nearMiss = !directHit && distToHull <= nearSplashRadius;
        return { directHit, nearMiss, localZ: lz, distToHull };
    }

    public getAerialBombDamageAt(wx: number, wz: number): number {
        if (this.depthM > 15.5) {
            return 0;
        }

        const dx = wx - this.x;
        const dz = wz - this.z;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        const lx = cosH * dx + sinH * dz;
        const lz = -sinH * dx + cosH * dz;
        const halfBeam = 2.25 * (Submarine3D.SCALE_X / Submarine3D.BASE_MODEL_SCALE);
        const halfLength = 14.0 * (Submarine3D.SCALE_Z / Submarine3D.BASE_MODEL_SCALE);
        const overX = Math.max(0, Math.abs(lx) - halfBeam);
        const overZ = Math.max(0, Math.abs(lz) - halfLength);
        const distToHull = Math.hypot(overX, overZ);
        const blastRadius = this.depthM <= 2 ? 19 : 16;

        if (distToHull >= blastRadius) {
            return 0;
        }

        const maxDamage = this.depthM <= 2 ? 22 : 13;
        return Math.max(1, Math.round(maxDamage * (1 - distToHull / blastRadius)));
    }

    public setCrewStationActive(id: CrewStationId, active: boolean): void {
        this.crewSystem.setCrewStationActive(id, active);
    }

    private hasActiveGunCrew(): boolean {
        return this.getActiveGunnerCount() > 0;
    }

    public fireDeckGun(): boolean {
        if (
            this.getDepthState() !== 'SURFACE' ||
            this.crewSystem.state !== 'MANNED' ||
            !this.hasActiveGunCrew() ||
            this.deckGunAmmo <= 0 ||
            this.deckGunReloading ||
            this.deckGunCooldown > 0
        ) {
            return false;
        }

        this.deckGunAmmo = Math.max(0, this.deckGunAmmo - 1);
        if (this.deckGunAmmo === 0) {
            this.onCombatMessage?.({
                title: getCrewDialogue('deckGunAmmoEmpty'),
                color: CREW_DIALOGUE_COLORS.casualty
            });
        }
        // Trava novo disparo até o carregador concluir 100% da animação de recarga (se ainda houver munição)
        if (this.deckGunAmmo > 0) {
            this.deckGunCooldown = Submarine3D.DECK_GUN_RELOAD_SEC;
            this.deckGunReloading = true;
        } else {
            this.deckGunCooldown = 0;
            this.deckGunReloading = false;
        }

        // Inicia recuo físico rápido do cano seguido de retorno hidráulico amortecido
        this.deckGunRecoilActive = true;
        this.deckGunRecoilAgeSec = 0;

        const aim = this.getDeckGunAimWorld();
        const muzzle = this.getDeckGunMuzzleWorld();
        const { x: muzzleX, y: muzzleY, z: muzzleZ, dirX, dirY, dirZ } = muzzle;
        const rightX = -dirZ;
        const rightZ = dirX;

        // 1. Clarão curto na boca do cano
        for (let i = 0; i < 5; i++) {
            this.fx.spawn('fire', {
                x: muzzleX + dirX * rnd(0.05, 0.55),
                y: muzzleY + dirY * 0.2 + rnd(-0.1, 0.14),
                z: muzzleZ + dirZ * rnd(0.05, 0.55),
                vx: dirX * rnd(5, 11) + rnd(-0.8, 0.8),
                vy: dirY * rnd(3, 6) + rnd(0.4, 1.8),
                vz: dirZ * rnd(5, 11) + rnd(-0.8, 0.8),
                drag: 5.5,
                life: rnd(0.11, 0.20),
                s0: 0.34,
                s1: 0.96,
                a0: 0.94,
                color: 0xfff3b8,
                colorEnd: 0xd9581e
            });
        }

        // 2. Nuvem de fumaça de propelente na boca do cano: expande rápido e dissipa em < 1s
        for (let i = 0; i < 7; i++) {
            const fwdSpd = rnd(6.5, 14.5);
            this.fx.spawn('smoke', {
                x: muzzleX + dirX * rnd(0.1, 0.6),
                y: muzzleY + rnd(-0.08, 0.12),
                z: muzzleZ + dirZ * rnd(0.1, 0.6),
                vx: dirX * fwdSpd + rightX * rnd(-1.6, 1.6),
                vy: dirY * fwdSpd + rnd(0.5, 2.0),
                vz: dirZ * fwdSpd + rightZ * rnd(-1.6, 1.6),
                drag: 5.2,
                life: rnd(0.52, 0.92),
                s0: rnd(0.30, 0.46),
                s1: rnd(1.85, 2.65),
                a0: 0.68,
                fadeIn: 0.05,
                color: 0xdce4ec,
                colorEnd: 0x76828c
            });
        }
        for (let i = 0; i < 6; i++) {
            const ringAng = (i / 6) * Math.PI * 2 + rnd(-0.25, 0.25);
            const lat = Math.cos(ringAng) * rnd(2.2, 4.0);
            const up = Math.sin(ringAng) * rnd(1.4, 2.8) + 0.6;
            this.fx.spawn('smoke', {
                x: muzzleX + dirX * 0.2,
                y: muzzleY,
                z: muzzleZ + dirZ * 0.2,
                vx: dirX * rnd(1.8, 3.6) + rightX * lat,
                vy: up,
                vz: dirZ * rnd(1.8, 3.6) + rightZ * lat,
                drag: 4.6,
                life: rnd(0.45, 0.78),
                s0: rnd(0.24, 0.38),
                s1: rnd(1.35, 1.95),
                a0: 0.52,
                fadeIn: 0.04,
                color: 0xcfd8e2,
                colorEnd: 0x6c7780
            });
        }

        this.onDeckGunFire?.({
            muzzleX,
            muzzleY,
            muzzleZ,
            targetX: aim.x,
            targetZ: aim.z,
            elevationRad: this.deckGunElevationRad
        });

        return true;
    }

    public fireTorpedo(): boolean {
        // Matriz de Estados: em DEEP o armamento fica desativado (modo evasão/rastreamento)
        if (this.getDepthState() === 'DEEP') {
            return false;
        }
        if (this.fireCooldown > 0) {
            return false;
        }
        const opTubes = this.damage.operationalTubes;
        let tube = -1;
        for (let i = 0; i < opTubes; i++) {
            if (this.tubeLoaded[i] && this.tubeReload[i] <= 0) {
                tube = i;
                break;
            }
        }
        if (tube === -1) {
            return false;
        }

        if (this.torpedoReserveCount > 0) {
            this.torpedoReserveCount--;
            this.tubeLoaded[tube] = true;
            this.tubeReload[tube] = Submarine3D.TUBE_RELOAD_SEC;
        } else {
            this.tubeLoaded[tube] = false;
            this.tubeReload[tube] = Submarine3D.TUBE_RELOAD_SEC;
        }
        this.fireCooldown = Submarine3D.FIRE_INTERVAL_SEC;

        // Tubos 1-2 superiores, 3-4 inferiores; alternando bombordo/boreste
        const lx = tube % 2 === 0 ? -0.55 : 0.55;
        const ly = tube < 2 ? -0.35 : -1.05;
        const pos = this.localToWorld(lx, ly, Submarine3D.BOW_Z);

        this.onTorpedoLaunch?.({
            x: pos.x,
            y: pos.y,
            z: pos.z,
            heading: this.headingRad,
            speed: Math.max(0, this.forwardSpeed)
        });

        if (this.depthM <= Submarine3D.SURFACE_THRESHOLD_M + 1) {
            this.fx.splash(pos.x, pos.z, 0.45);
        } else {
            this.fx.bubbleBurst(pos.x, pos.y, pos.z, 14, 0.55);
        }
        return true;
    }

    public getDamageReport(): DamageReport {
        return this.damage;
    }

    public applySubsystemDamage(
        zone: HullImpactZone,
        _source: 'corvette' | 'catalina' | 'grounding'
    ): { subsystem: SubsystemId; newState: SubsystemState; secondaryFlood: boolean } {
        this.fx.bubbleBurst(this.x, this.y, this.z, 22, 1.8);

        const r = Math.random();
        let sub: SubsystemId;
        if (zone === HullImpactZone.BOW) {
            sub = r < 0.48 ? SubsystemId.TORPEDO_TUBES : r < 0.8 ? SubsystemId.DECK_GUN_88 : SubsystemId.PRESSURE_HULL;
        } else if (zone === HullImpactZone.TOWER) {
            sub = r < 0.38 ? SubsystemId.PERISCOPE : r < 0.72 ? SubsystemId.FLAK_20 : SubsystemId.BALLAST_HATCH;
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
            sub = r < 0.52 ? SubsystemId.ENGINES : r < 0.86 ? SubsystemId.RUDDER_PROPELLERS : SubsystemId.PRESSURE_HULL;
        }

        const prev = this.getSubsystemState(sub);
        let secondaryFlood = false;
        if (prev === SubsystemState.CRITICAL) {
            const floodAdd = Phaser.Math.FloatBetween(
                BALANCE_CONFIG.damage.repeatCriticalFloodMin,
                BALANCE_CONFIG.damage.repeatCriticalFloodMax
            );
            this.damage.floodingPct = Math.min(100, this.damage.floodingPct + floodAdd);
            secondaryFlood = true;
            const adj: SubsystemId =
                sub === SubsystemId.PRESSURE_HULL
                    ? SubsystemId.DIESEL_TANKS
                    : SubsystemId.PRESSURE_HULL;
            if (this.getSubsystemState(adj) < SubsystemState.CRITICAL) {
                this.setSubsystemState(adj, (this.getSubsystemState(adj) + 1) as SubsystemState);
            }
            return { subsystem: sub, newState: SubsystemState.CRITICAL, secondaryFlood };
        }

        const next = (prev + 1) as SubsystemState;
        this.setSubsystemState(sub, next);
        return { subsystem: sub, newState: next, secondaryFlood };
    }

    private getSubsystemState(id: SubsystemId): SubsystemState {
        switch (id) {
            case SubsystemId.DIESEL_TANKS:
                return this.damage.dieselTanks;
            case SubsystemId.BATTERY_BANKS:
                return this.damage.batteryBanks;
            case SubsystemId.PRESSURE_HULL:
                return this.damage.pressureHull;
            case SubsystemId.BALLAST_HATCH:
                return this.damage.ballastHatch;
            case SubsystemId.ENGINES:
                return this.damage.engines;
            case SubsystemId.RUDDER_PROPELLERS:
                return this.damage.rudderPropellers;
            case SubsystemId.PERISCOPE:
                return this.damage.periscope;
            case SubsystemId.HYDROPHONE:
                return this.damage.hydrophone;
            case SubsystemId.TORPEDO_TUBES:
                return this.damage.torpedoTubes;
            case SubsystemId.DECK_GUN_88:
                return this.damage.deckGun88Mech;
            case SubsystemId.FLAK_20:
                return this.damage.flak20Mech;
        }
    }

    private setSubsystemState(id: SubsystemId, state: SubsystemState): void {
        switch (id) {
            case SubsystemId.DIESEL_TANKS:
                this.damage.dieselTanks = state;
                this.damage.hasFuelLeak = state >= SubsystemState.DAMAGED;
                break;
            case SubsystemId.BATTERY_BANKS:
                this.damage.batteryBanks = state;
                this.batteryPct = Math.min(
                    this.batteryPct,
                    BALANCE_CONFIG.damage.batteryCeilingPct[state]
                );
                break;
            case SubsystemId.PRESSURE_HULL:
                this.damage.pressureHull = state;
                if (state >= SubsystemState.DAMAGED && this.depthCommandM >= Submarine3D.DEEP_DEPTH_M) {
                    this.depthCommandM = Submarine3D.PERISCOPE_DEPTH_M;
                    this.crashDiving = false;
                    this.onDepthCommandForced?.(Submarine3D.PERISCOPE_DEPTH_M);
                }
                if (state === SubsystemState.CRITICAL && this.depthCommandM > 0) {
                    this.depthCommandM = 0;
                    this.crashDiving = false;
                    this.onDepthCommandForced?.(0);
                }
                break;
            case SubsystemId.BALLAST_HATCH:
                this.damage.ballastHatch = state;
                if (state >= SubsystemState.DAMAGED) {
                    this.crashDiving = false;
                }
                break;
            case SubsystemId.ENGINES:
                this.damage.engines = state;
                break;
            case SubsystemId.RUDDER_PROPELLERS:
                this.damage.rudderPropellers = state;
                if (state === SubsystemState.OK) {
                    this.damage.rudderBiasDeg = 0;
                } else {
                    const sign =
                        this.damage.rudderBiasDeg !== 0
                            ? Math.sign(this.damage.rudderBiasDeg)
                            : Math.random() < 0.5
                              ? -1
                              : 1;
                    this.damage.rudderBiasDeg =
                        sign *
                        (state === SubsystemState.DAMAGED
                            ? BALANCE_CONFIG.damage.rudderDamagedBiasDeg
                            : BALANCE_CONFIG.damage.rudderCriticalBiasDeg);
                }
                break;
            case SubsystemId.PERISCOPE:
                this.damage.periscope = state;
                break;
            case SubsystemId.HYDROPHONE:
                this.damage.hydrophone = state;
                break;
            case SubsystemId.TORPEDO_TUBES:
                this.damage.torpedoTubes = state;
                this.damage.operationalTubes =
                    state === SubsystemState.OK ? 4 : state === SubsystemState.DAMAGED ? 2 : 1;
                break;
            case SubsystemId.DECK_GUN_88:
                this.damage.deckGun88Mech = state;
                break;
            case SubsystemId.FLAK_20:
                this.damage.flak20Mech = state;
                break;
        }
    }

    public resetAfterCriticalDamage(): void {
        this.batteryPct = 100;
        this.emergencySurfacing = false;
        this.crashDiving = false;
        this.depthM = 0;
        this.depthCommandM = 0;
        this.verticalSpeed = 0;
        this.sinkingResetTimer = 0;
        this.completeLorientResupply();
        this.onDepthCommandForced?.(0);
    }

    /** Total de torpedos restantes a bordo (tubos carregados/recarregando + reserva interna). */
    public getTotalTorpedoesRemaining(): number {
        let inTubes = 0;
        for (let i = 0; i < this.tubeLoaded.length; i++) {
            if (this.tubeLoaded[i]) inTubes++;
        }
        return inTubes + this.torpedoReserveCount;
    }

    /** Quantidade de postos de combate perdidos (0..6). */
    public getLostCombatCrewCount(): number {
        return Math.max(
            0,
            6 -
                this.getActiveLookoutCount() -
                this.getActiveGunnerCount() -
                this.getActiveFlakCount()
        );
    }

    /** Verdadeiro se o U-Boot tiver qualquer dano, combustível/bateria gastos, munição gasta ou tripulante perdido. */
    public needsLorientResupply(): boolean {
        const d = this.damage;
        const anySysDamaged =
            d.dieselTanks > 0 ||
            d.batteryBanks > 0 ||
            d.pressureHull > 0 ||
            d.ballastHatch > 0 ||
            d.engines > 0 ||
            d.rudderPropellers > 0 ||
            d.periscope > 0 ||
            d.hydrophone > 0 ||
            d.torpedoTubes > 0 ||
            d.deckGun88Mech > 0 ||
            d.flak20Mech > 0;
        return (
            anySysDamaged ||
            d.fuelPct < 99.0 ||
            d.floodingPct > 0.1 ||
            this.batteryPct < 99.0 ||
            this.getTotalTorpedoesRemaining() < Submarine3D.MAX_TORPEDO_TOTAL ||
            this.deckGunAmmo < Submarine3D.MAX_DECK_GUN_AMMO ||
            this.flakAmmo < Submarine3D.MAX_FLAK_AMMO ||
            this.getLostCombatCrewCount() > 0
        );
    }

    /** Destaca o marcador de Lorient na bússola quando há avaria grave, combustível baixo, sem torpedos ou baixas. */
    public shouldHighlightLorientMarker(): boolean {
        const d = this.damage;
        return (
            d.hasFuelLeak ||
            d.fuelPct <= 30 ||
            d.pressureHull >= SubsystemState.DAMAGED ||
            d.engines >= SubsystemState.DAMAGED ||
            this.getTotalTorpedoesRemaining() <= 0 ||
            this.flakAmmo < Submarine3D.MAX_FLAK_AMMO ||
            this.getLostCombatCrewCount() > 0
        );
    }

    /** Conclui o reabastecimento em Lorient: todos os subsistemas OK, combustível/bateria 100%, torpedos, 88mm/20mm e tripulação 2+2+2. */
    public completeLorientResupply(): void {
        const d = this.damage;
        d.dieselTanks = SubsystemState.OK;
        d.fuelPct = 100;
        d.hasFuelLeak = false;
        d.batteryBanks = SubsystemState.OK;
        d.pressureHull = SubsystemState.OK;
        d.floodingPct = 0;
        d.ballastHatch = SubsystemState.OK;
        d.engines = SubsystemState.OK;
        d.rudderPropellers = SubsystemState.OK;
        d.rudderBiasDeg = 0;
        d.periscope = SubsystemState.OK;
        d.hydrophone = SubsystemState.OK;
        d.torpedoTubes = SubsystemState.OK;
        d.operationalTubes = 4;
        d.deckGun88Mech = SubsystemState.OK;
        d.flak20Mech = SubsystemState.OK;
        d.activeRepairSubsystem = -1;
        d.repairProgress01 = 0;
        d.isSinkingByFlooding = false;
        this.repairElapsedSec = 0;
        this.repairHalfAnnounced = false;
        this.lastFloodMilestone = 0;
        this.fuelEmptyAnnounced = false;
        this.batteryPct = 100;
        this.emergencySurfacing = false;
        this.torpedoReserveCount = Submarine3D.MAX_TORPEDO_TOTAL - Submarine3D.TUBE_COUNT;
        for (let i = 0; i < Submarine3D.TUBE_COUNT; i++) {
            this.tubeLoaded[i] = true;
            this.tubeReload[i] = 0;
        }
        this.fireCooldown = 0;
        this.deckGunAmmo = Submarine3D.MAX_DECK_GUN_AMMO;
        this.deckGunCooldown = 0;
        this.deckGunReloading = false;
        this.flakAmmo = Submarine3D.MAX_FLAK_AMMO;
        this.flakMagAmmo = Submarine3D.FLAK_MAGAZINE_SIZE;
        this.flakReloading = false;
        this.flakReloadCooldown = 0;
        this.flakFireCooldown = 0;
        this.flakTriggerHeld = false;
        this.flakAzimuthRad = Math.PI;
        this.flakDesiredAzimuthRad = Math.PI;
        this.flakElevationRad = Phaser.Math.DegToRad(35);
        this.flakDesiredElevationRad = Phaser.Math.DegToRad(35);
        this.flakMountGroup.rotationY = 0;
        this.flakBarrelPivot.rotationX = -this.flakElevationRad;
        this.flakBarrelPivot.z = 0;
        this.flakMuzzleFlashRemainingSec = 0;
        this.flakMuzzleFlashNode.visible = false;

        this.crewSystem.restoreAll();
    }

    /** Freia o U-Boot ao tocar uma massa costeira e retorna a velocidade de impacto contra a costa (m/s). */
    public handleCoastalGrounding(normalX: number, normalZ: number): number {
        const vel = this.getVelocityXZ();
        const intoCoastSpeed = -(vel.vx * normalX + vel.vz * normalZ);
        if (intoCoastSpeed > 0.05) {
            this.forwardSpeed *= 0.12;
            if (Math.abs(this.forwardSpeed) < 0.45) {
                this.forwardSpeed = 0;
            }
        }
        this.lateralSpeed = 0;
        return Math.max(0, intoCoastSpeed);
    }

    // ---------------------------------------------------------------- Leitura

    public getTelemetry(): SubmarineTelemetry3D {
        return {
            throttleStage: this.throttleStage,
            stageConfig: this.getActiveStageConfig(),
            enginePower: this.enginePower,
            rudderCommandDeg: this.rudderCommandDeg,
            rudderAngleDeg: this.rudderAngleDeg,
            speedKnots: this.forwardSpeed * Submarine3D.KNOTS_PER_MPS,
            headingDeg: Phaser.Math.Wrap(Phaser.Math.RadToDeg(this.headingRad), 0, 360),
            depthM: this.depthM,
            depthCommandM: this.depthCommandM,
            verticalSpeed: this.verticalSpeed,
            depthState: this.getDepthState(),
            propulsionMode: this.getPropulsionMode(),
            batteryPct: this.batteryPct,
            batteryNetRate: this.batteryNetRate,
            emergencySurfacing: this.emergencySurfacing,
            damage: this.damage,
            crashDiving: this.crashDiving,
            periscopeWakeVis: this.isPeriscopeWakeVisible(),
            periscopeExtension: this.periscopeExtension
        };
    }

    public getTorpedoStatus(): TorpedoTubeStatus {
        const tubes = this.tubeReload.map((r, idx) =>
            this.tubeLoaded[idx]
                ? Phaser.Math.Clamp(1 - r / Submarine3D.TUBE_RELOAD_SEC, 0, 1)
                : 0
        );
        const opTubes = this.damage.operationalTubes;
        const readyCount = this.tubeReload.filter(
            (r, idx) => idx < opTubes && this.tubeLoaded[idx] && r <= 0
        ).length;
        const totalRemaining = this.getTotalTorpedoesRemaining();
        const allowedByDepth = this.getDepthState() !== 'DEEP';
        return {
            tubes,
            readyCount,
            reserveCount: this.torpedoReserveCount,
            totalRemaining,
            maxTotal: Submarine3D.MAX_TORPEDO_TOTAL,
            canFire: allowedByDepth && readyCount > 0 && this.fireCooldown <= 0,
            allowedByDepth,
            operationalTubes: opTubes
        };
    }

    public getDeckGunStatus(): DeckGunStatus {
        const activeGunners = this.getActiveGunnerCount();
        const allowedByDepth =
            this.getDepthState() === 'SURFACE' &&
            this.crewSystem.state === 'MANNED' &&
            activeGunners > 0 &&
            this.damage.deckGun88Mech < SubsystemState.CRITICAL;
        const reloadRate = activeGunners >= 2 ? 1.0 : activeGunners === 1 ? 0.5 : 0;
        const reloadDuration =
            activeGunners === 1
                ? Submarine3D.DECK_GUN_RELOAD_SEC / reloadRate
                : Submarine3D.DECK_GUN_RELOAD_SEC;
        const reloadProgress =
            this.deckGunAmmo <= 0
                ? 0
                : this.deckGunReloading
                  ? Phaser.Math.Clamp(1 - this.deckGunCooldown / reloadDuration, 0, 1)
                  : 1;
        const reloadRemainingSec =
            this.deckGunReloading && reloadRate > 0 ? this.deckGunCooldown / reloadRate : 0;
        return {
            reloadProgress,
            reloadRemainingSec,
            ammoRemaining: this.deckGunAmmo,
            maxAmmo: Submarine3D.MAX_DECK_GUN_AMMO,
            canFire:
                allowedByDepth &&
                this.deckGunAmmo > 0 &&
                !this.deckGunReloading &&
                this.deckGunCooldown <= 0,
            allowedByDepth,
            crewState: this.crewSystem.state,
            activeGunners,
            isSlewing: this.gunIsSlewing,
            actualBearingDeg: Phaser.Math.RadToDeg(-this.gunGroup.rotationY),
            desiredBearingDeg: Phaser.Math.RadToDeg(this.deckGunDesiredBearingRad),
            rangeM: this.deckGunDesiredDistance
        };
    }

    /** Posição da proa no mundo (origem visual da linha de tiro). */
    public getBowWorld(): { x: number; y: number; z: number } {
        return this.localToWorld(0, 0, Submarine3D.BOW_Z);
    }

    /** Posição da torre/periscópio no mundo (origem do feixe de periscópio e binóculo). */
    public getTowerWorld(): { x: number; y: number; z: number } {
        return this.localToWorld(0, 5.5, -1.6);
    }

    /** Velocidade horizontal atual no plano XZ (usada para taxa de aproximação do hidrofone). */
    public getVelocityXZ(): { vx: number; vz: number } {
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        return {
            vx: sinH * this.forwardSpeed + cosH * this.lateralSpeed,
            vz: -cosH * this.forwardSpeed + sinH * this.lateralSpeed
        };
    }

    // ---------------------------------------------------------------- Simulação arcade

    public update(deltaMs: number): void {
        const dt = Math.min(deltaMs / 1000, 0.05);

        if (this.damage.isSinkingByFlooding) {
            this.sinkingResetTimer += dt;
            this.depthM = Math.min(60, this.depthM + 4.2 * dt);
            this.currentRollRad = Phaser.Math.Linear(this.currentRollRad, 0.55, 2.5 * dt);
            this.currentPitchRad = Phaser.Math.Linear(this.currentPitchRad, 0.35, 2.5 * dt);
            this.y = -this.depthM;
            this.rootNode.setPosition(this.x, this.y, this.z);
            this.hullTiltNode.rotationX = this.currentPitchRad;
            this.hullTiltNode.rotationZ = this.currentRollRad;
            return;
        }

        // 0. Combustível Diesel, Alagamento e Controle de Avarias no Mar
        this.updateFuelAndFlooding(dt);
        this.updateSeaDamageControl(dt);

        // 1. Matriz de propulsão: motor, bateria e tetos conforme profundidade + estágio
        const preCfg = this.getActiveStageConfig();
        const isElectric = this.getPropulsionMode() === 'ELECTRIC';
        const batCeiling = BALANCE_CONFIG.damage.batteryCeilingPct[this.damage.batteryBanks];
        const batDrainMult = BALANCE_CONFIG.damage.batteryDrainMult[this.damage.batteryBanks];
        if (isElectric) {
            const baseRate = preCfg.batteryRatePctPerSec < 0 ? preCfg.batteryRatePctPerSec : -0.22;
            const drainRate = baseRate * batDrainMult;
            this.batteryNetRate = drainRate;
            this.batteryPct = Math.max(0, this.batteryPct + drainRate * dt);

            if (this.batteryPct <= 0 && !this.emergencySurfacing) {
                this.triggerEmergencyBlow();
            }
        } else {
            // Na superfície (DIESEL): recarrega continuamente até o teto das baterias
            const chargeRate = preCfg.batteryRatePctPerSec;
            this.batteryNetRate = this.batteryPct >= batCeiling - 0.05 ? 0 : chargeRate;
            this.batteryPct = Math.min(batCeiling, this.batteryPct + chargeRate * dt);

            if (
                this.emergencySurfacing &&
                this.batteryPct >= Submarine3D.MIN_EMERGENCY_RECHARGE_PCT
            ) {
                this.emergencySurfacing = false;
            }
        }

        // Se bateria esgotada debaixo d'água, perde propulsão elétrica
        const electricDead = isElectric && (this.batteryPct <= 0 || this.emergencySurfacing);
        const effectiveThrottleCmd = electricDead
            ? 0
            : this.getActiveStageConfig().speedCeilingFactor;

        // 2. Interpola suavemente a potência para o teto do estágio no patamar atual
        this.enginePower = moveTowards(this.enginePower, effectiveThrottleCmd, 0.4 * dt);
        const biasedRudderCmd = Phaser.Math.Clamp(
            this.rudderCommandDeg + this.damage.rudderBiasDeg,
            -Submarine3D.MAX_RUDDER_DEG,
            Submarine3D.MAX_RUDDER_DEG
        );
        this.rudderAngleDeg = moveTowards(this.rudderAngleDeg, biasedRudderCmd, 28 * dt);
        this.rudderPivot.rotationY = Phaser.Math.DegToRad(this.rudderAngleDeg);

        // 3. Controle vertical / Profundidade (suporta Crash Dive e Emersão de Emergência)
        if (this.emergencySurfacing) {
            this.depthCommandM = 0;
        }
        const speedRatio = Phaser.Math.Clamp(
            Math.abs(this.forwardSpeed) / Submarine3D.MAX_AHEAD_MPS,
            0,
            1
        );
        const crewTransitionHoldingSurface =
            this.crewSystem.state === 'RETRACTING' || this.crewSystem.state === 'MANNING';
        const diveAuthority = this.emergencySurfacing || this.crashDiving
            ? 1.0
            : 0.65 + 0.35 * speedRatio;
        const maxVerticalRate = this.emergencySurfacing
            ? BALANCE_CONFIG.submarine.emergencySurfacingVerticalRateMps
            : this.crashDiving
              ? BALANCE_CONFIG.submarine.crashDiveVerticalRateMps
              : BALANCE_CONFIG.submarine.normalVerticalRateMps;
        const depthTarget = crewTransitionHoldingSurface ? 0 : this.depthCommandM;
        const depthError = depthTarget - this.depthM;
        const targetVs =
            Phaser.Math.Clamp(depthError * 0.95, -maxVerticalRate, maxVerticalRate) * diveAuthority;
        this.verticalSpeed = Phaser.Math.Linear(
            this.verticalSpeed,
            targetVs,
            1 - Math.exp(-2.6 * dt)
        );
        if (crewTransitionHoldingSurface) {
            this.depthM = 0;
            this.verticalSpeed = 0;
        } else {
            this.depthM = Phaser.Math.Clamp(
                this.depthM + this.verticalSpeed * dt,
                0,
                Submarine3D.MAX_DEPTH_M
            );
        }
        if (this.depthM <= 0 && this.verticalSpeed < 0) {
            this.verticalSpeed = 0;
        }
        if (this.crashDiving && Math.abs(this.depthM - this.depthCommandM) < 1.5) {
            this.crashDiving = false;
        }

        // 4. Velocidade alvo = potência interpolada (já limitada pelo teto da matriz)
        const speedLimitFactor = 1;
        const baseDrag = 0.46;
        const rudderRatio = Math.abs(this.rudderAngleDeg) / Submarine3D.MAX_RUDDER_DEG;
        const effectiveDrag = baseDrag * (1 + 0.2 * rudderRatio * rudderRatio);
        const targetMaxSpeed = this.enginePower * Submarine3D.MAX_AHEAD_MPS * speedLimitFactor;

        this.forwardSpeed += (targetMaxSpeed * baseDrag - this.forwardSpeed * effectiveDrag) * dt;
        if (Math.abs(this.enginePower) < 0.005 && Math.abs(this.forwardSpeed) < 0.04) {
            this.forwardSpeed = 0;
        }

        // 5. Giro hidrodinâmico
        const propWash = Math.max(0, this.enginePower) * 5.2;
        const flowAuthority = Phaser.Math.Clamp(
            (this.forwardSpeed + propWash) / (Submarine3D.MAX_AHEAD_MPS * 0.5),
            -0.65,
            1.0
        );
        const maxTurnRate = Phaser.Math.DegToRad(
            BALANCE_CONFIG.submarine.maxTurnRateDegPerSec
        );
        const targetTurnRate =
            (this.rudderAngleDeg / Submarine3D.MAX_RUDDER_DEG) * flowAuthority * maxTurnRate;
        this.angularVelocityRad = Phaser.Math.Linear(
            this.angularVelocityRad,
            targetTurnRate,
            1 - Math.exp(-3.1 * dt)
        );
        this.headingRad = Phaser.Math.Angle.Wrap(this.headingRad + this.angularVelocityRad * dt);

        const targetLeeway = -this.angularVelocityRad * this.forwardSpeed * 0.14;
        this.lateralSpeed = Phaser.Math.Linear(
            this.lateralSpeed,
            targetLeeway,
            1 - Math.exp(-3.5 * dt)
        );

        // 6. Posição horizontal
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        this.x += (sinH * this.forwardSpeed + cosH * this.lateralSpeed) * dt;
        this.z += (-cosH * this.forwardSpeed + sinH * this.lateralSpeed) * dt;

        // 7. Posição vertical 3D calibrada com a escala 0.48:
        // Em 12m (PERISCOPE), y ≈ -3.15 coloca o casco sob a água semitransparente e a ponta do periscópio na superfície.
        // Em 50m (DEEP), y ≈ -36.3 leva o U-Boat para as profundezas abissais.
        const surfaceFactor = 1 - Phaser.Math.Clamp(this.depthM / 5, 0, 1);
        const sampleOffset = 22 * Submarine3D.SCALE_Z;
        const waveCenter = this.world.getWaveHeightAt(this.x, this.z);
        const waveBow = this.world.getWaveHeightAt(
            this.x + sinH * sampleOffset,
            this.z - cosH * sampleOffset
        );
        const waveStern = this.world.getWaveHeightAt(
            this.x - sinH * sampleOffset,
            this.z + cosH * sampleOffset
        );
        const mappedWorldY = Submarine3D.depthMetersToWorldY(this.depthM);
        const targetY = mappedWorldY + waveCenter * 0.48 * surfaceFactor;
        this.y = Phaser.Math.Linear(this.y, targetY, 1 - Math.exp(-6.5 * dt));

        // 8. Atitude 3D (pitch, roll, lemes horizontais e orientação do canhão 88mm)
        const wavePitch = Math.atan2(waveBow - waveStern, sampleOffset * 2) * 0.55 * surfaceFactor;
        const thrustPitch = this.enginePower * Phaser.Math.DegToRad(1.3) * surfaceFactor;
        const divePitch = -Phaser.Math.Clamp(
            Math.atan2(this.verticalSpeed, Math.max(4.5, Math.abs(this.forwardSpeed))) * 0.85,
            -0.22,
            0.22
        );
        const floodRollRad = (this.damage.floodingPct / 100) * Phaser.Math.DegToRad(24);
        const targetRoll =
            -(this.angularVelocityRad / maxTurnRate) * Phaser.Math.DegToRad(7.5) + floodRollRad;

        this.currentPitchRad = Phaser.Math.Linear(
            this.currentPitchRad,
            wavePitch + thrustPitch + divePitch,
            1 - Math.exp(-4.0 * dt)
        );
        this.currentRollRad = Phaser.Math.Linear(
            this.currentRollRad,
            targetRoll,
            1 - Math.exp(-4.0 * dt)
        );

        this.rootNode.setPosition(this.x, this.y, this.z);
        this.rootNode.rotationY = -this.headingRad;
        this.hullTiltNode.rotationX = this.currentPitchRad;
        this.hullTiltNode.rotationZ = this.currentRollRad;

        this.forePlanes.rotationX = Phaser.Math.Clamp(divePitch * 2.4, -0.45, 0.45);
        this.aftPlanes.rotationX = Phaser.Math.Clamp(-divePitch * 1.6, -0.35, 0.35);

        this.updateDeckGunTurret(dt);
        const crewWasManning = this.crewSystem.state === 'MANNING';
        this.crewSystem.update(dt);
        if (
            crewWasManning &&
            this.crewSystem.state === 'MANNED' &&
            this.depthCommandM > 0
        ) {
            this.crewSystem.beginRetraction(this.crashDiving);
        }
        if (
            this.crewSystem.state === 'STOWED' &&
            this.depthCommandM === 0 &&
            this.depthM === 0 &&
            Math.abs(this.verticalSpeed) < 0.18
        ) {
            this.crewSystem.beginManning();
        }
        this.updatePeriscopeMastAnimation(dt);

        // 9. Hélices e recargas
        const spin = this.enginePower * 22 + this.forwardSpeed * 0.45;
        this.portProp.rotationZ += spin * dt;
        this.stbdProp.rotationZ -= spin * dt;

        for (let i = 0; i < this.tubeReload.length; i++) {
            if (this.tubeLoaded[i] && this.tubeReload[i] > 0) {
                this.tubeReload[i] = Math.max(0, this.tubeReload[i] - dt);
            }
        }
        this.fireCooldown = Math.max(0, this.fireCooldown - dt);

        // 10. Partículas e efeitos visuais
        this.emitDiveTransitionFx();
        this.emitWakeAndExhaustFx(dt);
        this.prevDepthM = this.depthM;
    }

    public static depthMetersToWorldY(depthM: number): number {
        // Com MODEL_SCALE = 0.408:
        // - Topo da torre (y_local = 4.55) fica +1.86 acima do centro do casco
        // - Cabeça do periscópio erguido (y_local = 7.90) fica +3.22 acima do centro do casco
        // Em 15m (PERISCOPE), y = -2.85 mantém casco e torre ~1m submersos enquanto a lente erguida aflora (+0.37)!
        const periWorldY =
            -2.85 * (Submarine3D.SCALE_Y / Submarine3D.BASE_MODEL_SCALE);
        if (depthM <= Submarine3D.PERISCOPE_DEPTH_M) {
            return (depthM / Submarine3D.PERISCOPE_DEPTH_M) * periWorldY;
        }
        const extra = depthM - Submarine3D.PERISCOPE_DEPTH_M;
        const span = Submarine3D.MAX_DEPTH_M - Submarine3D.PERISCOPE_DEPTH_M;
        return periWorldY - (extra / Math.max(1, span)) * (37.5 + periWorldY);
    }

    private updatePeriscopeMastAnimation(dt: number): void {
        this.prevPeriscopeExtension = this.periscopeExtension;
        const periBroken = this.damage.periscope === SubsystemState.CRITICAL;
        this.periscopeMastNode.visible = !periBroken;
        this.obsPeriscopeNode.visible = !periBroken;
        const shouldExtend = !periBroken && this.isPeriscopeAdequateDepth();
        const targetExt = shouldExtend ? 1 : 0;
        const rate = shouldExtend ? 0.92 : 1.25;
        this.periscopeExtension = moveTowards(this.periscopeExtension, targetExt, rate * dt);

        // Posição telescópica vertical do mastro principal e do mastro secundário
        this.periscopeMastNode.y = Phaser.Math.Linear(
            Submarine3D.PERI_MAST_RETRACTED_Y,
            Submarine3D.PERI_MAST_EXTENDED_Y,
            this.periscopeExtension
        );
        this.obsPeriscopeNode.y = Phaser.Math.Linear(3.2, 5.05, this.periscopeExtension);

        // Rotaciona a cabeça óptica do periscópio na direção do feixe TDC
        if (this.periscopeExtension > 0.1) {
            const relYaw = Phaser.Math.Angle.Wrap(this.periscopeWorldYawRad - this.headingRad);
            this.periscopeHeadPivot.rotationY = -relYaw;
        } else {
            this.periscopeHeadPivot.rotationY = 0;
        }

        // Pequeno anel de espuma/borrifo quando a cabeça do periscópio rompe a lâmina d'água ao subir ou recolher
        if (
            (this.prevPeriscopeExtension < 0.65 && this.periscopeExtension >= 0.65) ||
            (this.prevPeriscopeExtension > 0.65 && this.periscopeExtension <= 0.65)
        ) {
            const tip = this.localToWorld(0, 7.6, -1.5);
            this.fx.spawn('foam', {
                x: tip.x,
                y: 0,
                z: tip.z,
                life: 1.3,
                s0: 0.25,
                s1: 0.95,
                a0: 0.55,
                color: 0xeefbff
            });
        }
    }

    private triggerEmergencyBlow(): void {
        this.emergencySurfacing = true;
        this.crashDiving = false;
        this.depthCommandM = 0;
        this.onDepthCommandForced?.(0);
        this.onEmergencySurface?.();

        for (let i = 0; i < 24; i++) {
            const p = this.localToWorld(rnd(-3, 3), rnd(-1, 1), rnd(-28, 28));
            this.fx.spawn('bubble', {
                x: p.x,
                y: p.y,
                z: p.z,
                vx: rnd(-1.4, 1.4),
                vy: rnd(2.2, 4.5),
                vz: rnd(-1.4, 1.4),
                life: rnd(1.6, 3.0),
                s0: 0.22,
                s1: 0.65,
                a0: 0.85
            });
        }
    }

    private updateDeckGunTurret(dt: number): void {
        // 1. Animação física de recuo do cano (impulso rápido para trás + retorno hidráulico amortecido)
        if (this.deckGunRecoilActive) {
            this.deckGunRecoilAgeSec += dt;
            const kickDuration = 0.055;
            const peakRecoil = 0.94;
            if (this.deckGunRecoilAgeSec <= kickDuration) {
                const u = this.deckGunRecoilAgeSec / kickDuration;
                this.deckGunRecoilOffset = peakRecoil * (1 - (1 - u) * (1 - u));
            } else {
                const tRet = this.deckGunRecoilAgeSec - kickDuration;
                const k = 6.2;
                const damped = Math.exp(-k * tRet) * (1 + k * tRet);
                this.deckGunRecoilOffset = peakRecoil * damped;
                if (this.deckGunRecoilOffset < 0.004 || tRet > 1.05) {
                    this.deckGunRecoilOffset = 0;
                    this.deckGunRecoilActive = false;
                }
            }
        } else {
            this.deckGunRecoilOffset = 0;
        }
        this.gunBarrelNode.z = this.deckGunRecoilOffset;

        // 2. Giro deliberado do reparo: com 1 artilheiro sobrevivente gira à metade; com 0 fica inoperante
        const activeGunners = this.getActiveGunnerCount();
        const canOperateGun =
            this.getDepthState() === 'SURFACE' &&
            this.crewSystem.state === 'MANNED' &&
            activeGunners > 0;
        const slewMult = activeGunners >= 2 ? 1.0 : activeGunners === 1 ? 0.5 : 0;

        const currentRelBearing = -this.gunGroup.rotationY;
        let desiredRelBearing = 0;
        let desiredDist = 210;

        if (canOperateGun) {
            const mount = this.getDeckGunMountWorld();
            const desired = this.getDeckGunDesiredWorld();
            const worldBearing = Math.atan2(desired.x - mount.x, -(desired.z - mount.z));
            desiredRelBearing = Phaser.Math.Clamp(
                Phaser.Math.Angle.Wrap(worldBearing - this.headingRad),
                -Phaser.Math.DegToRad(142),
                Phaser.Math.DegToRad(142)
            );
            desiredDist = Phaser.Math.Clamp(
                Math.hypot(desired.x - mount.x, desired.z - mount.z),
                38,
                860
            );
        }
        this.deckGunDesiredDistance = desiredDist;

        const angDiff = Phaser.Math.Angle.Wrap(desiredRelBearing - currentRelBearing);
        const distDiff = desiredDist - this.deckGunActualDistance;
        this.deckGunDesiredBearingRad = desiredRelBearing;

        const nextRelBearing = moveAngleTowards(
            currentRelBearing,
            desiredRelBearing,
            Submarine3D.GUN_SLEW_RATE_RAD * slewMult * dt
        );
        this.gunGroup.rotationY = -nextRelBearing;

        this.deckGunActualDistance = moveTowards(
            this.deckGunActualDistance,
            desiredDist,
            Submarine3D.GUN_RANGE_SLEW_MPS * slewMult * dt
        );

        let targetElev = 0.025;
        if (canOperateGun) {
            const barrelReach =
                Math.max(2.2, Submarine3D.GUN_MUZZLE_LENGTH - this.deckGunRecoilOffset) *
                Submarine3D.DECK_GUN_MODEL_SCALE *
                Submarine3D.SCALE_Z;
            const muzzleBaseY =
                this.y +
                (Submarine3D.GUN_MOUNT_Y +
                    (Submarine3D.GUN_TRUNNION_LOCAL_Y + 0.02) *
                        Submarine3D.DECK_GUN_MODEL_SCALE) *
                    Submarine3D.SCALE_Y;
            for (let i = 0; i < 3; i++) {
                const muzzleY = muzzleBaseY + barrelReach * Math.sin(targetElev);
                const muzzleRange = Math.max(
                    1,
                    this.deckGunActualDistance - barrelReach * Math.cos(targetElev)
                );
                targetElev = DeckGunSystem.getElevationForRange(muzzleRange, muzzleY);
            }
        }
        this.deckGunElevationRad = moveTowards(this.deckGunElevationRad, targetElev, 0.35 * dt);
        this.gunElevationPivot.rotationX = this.deckGunElevationRad;

        this.gunIsSlewing =
            canOperateGun &&
            (Math.abs(angDiff) > Phaser.Math.DegToRad(0.42) || Math.abs(distDiff) > 2.5);
        if (this.gunIsSlewing) {
            const crankDir =
                Math.abs(angDiff) > Phaser.Math.DegToRad(0.42)
                    ? Math.sign(angDiff)
                    : Math.sign(distDiff);
            this.gunCrankPhase += (crankDir || 1) * dt * (10.5 * slewMult);
            this.gunCrankWheelNode.rotationX = this.gunCrankPhase;
        }
    }

    // ---------------------------------------------------------------- Efeitos

    private emitDiveTransitionFx(): void {
        if (this.prevDepthM < 1.5 && this.depthM >= 1.5) {
            for (let i = 0; i < 12; i++) {
                const p = this.localToWorld(rnd(-2.2, 2.2), 1.2, rnd(-22, 22));
                this.fx.spawn('spray', {
                    x: p.x,
                    y: this.world.getWaveHeightAt(p.x, p.z) + 0.25,
                    z: p.z,
                    vx: rnd(-1.0, 1.0),
                    vy: rnd(3.2, 6.5),
                    vz: rnd(-1.0, 1.0),
                    gravity: -18,
                    life: rnd(0.8, 1.25),
                    s0: 0.35,
                    s1: 0.95,
                    a0: 0.85
                });
            }
        }

        if (this.prevDepthM > 2.2 && this.depthM <= 2.2) {
            for (let i = 0; i < 16; i++) {
                const p = this.localToWorld(rnd(-3.5, 3.5), 0, rnd(-28, 28));
                this.fx.spawn('foam', {
                    x: p.x,
                    y: 0,
                    z: p.z,
                    vx: rnd(-1.6, 1.6),
                    vz: rnd(-1.6, 1.6),
                    drag: 0.85,
                    life: rnd(1.8, 2.8),
                    s0: 0.8,
                    s1: 2.5,
                    a0: 0.7
                });
            }
        }
    }

    private emitWakeAndExhaustFx(dt: number): void {
        const state = this.getDepthState();
        const cfg = this.getActiveStageConfig();
        const wake = cfg.surfaceWake;
        const smoke =
            this.damage.engines >= SubsystemState.DAMAGED && state === 'SURFACE'
                ? Math.max(cfg.dieselSmoke, 0.85)
                : cfg.dieselSmoke;
        const cav =
            this.damage.rudderPropellers === SubsystemState.CRITICAL &&
            state !== 'SURFACE' &&
            this.throttleStage !== 'STOPP'
                ? Math.max(cfg.cavitationBubbles, 0.65)
                : cfg.cavitationBubbles;

        this.wakeTimer += dt;
        if (this.wakeTimer >= 0.065) {
            this.wakeTimer = 0;

            if (state === 'SURFACE') {
                // Esteira branca proporcional ao estágio (mínima em STOPP/ZURÜCK, densa em HF/AK)
                if (wake > 0.04) {
                    const stern = this.localToWorld(rnd(-0.9, 0.9), 0.1, 32.6);
                    this.fx.spawn('foam', {
                        x: stern.x,
                        y: 0,
                        z: stern.z,
                        vx: rnd(-0.35, 0.35),
                        vz: rnd(-0.35, 0.35),
                        life: rnd(1.8, 3.2) * (0.7 + wake * 0.5),
                        s0: 0.3 + wake * 0.5,
                        s1: 1.2 + wake * 1.8,
                        a0: 0.16 + wake * 0.56
                    });
                }

                // Bigode em "V" na proa
                if (this.forwardSpeed > 2.4 && wake > 0.2 && this.depthM < 1.6) {
                    const sinH = Math.sin(this.headingRad);
                    const cosH = Math.cos(this.headingRad);
                    const spread = 0.6 + wake * 0.95;
                    for (const side of [-1, 1]) {
                        const bow = this.localToWorld(side * 0.85, 0.12, -30.5);
                        this.fx.spawn('foam', {
                            x: bow.x,
                            y: 0,
                            z: bow.z,
                            vx: side * cosH * spread,
                            vz: side * sinH * spread,
                            life: 1.4,
                            s0: 0.32,
                            s1: 1.28,
                            a0: 0.48,
                            color: 0xf0fbff
                        });
                    }
                }
            } else {
                // PERISCOPE: STOPP/ZURÜCK/KF sem rastro; HF e AK geram esteira branca denunciadora
                if (this.isPeriscopeWakeVisible()) {
                    const isAk = this.throttleStage === 'AK';
                    const peri = this.localToWorld(0, 0, -2.1);
                    this.fx.spawn('foam', {
                        x: peri.x,
                        y: 0,
                        z: peri.z,
                        vx: rnd(-0.35, 0.35),
                        vz: rnd(-0.35, 0.35),
                        life: isAk ? 2.2 : 1.7,
                        s0: isAk ? 0.5 : 0.36,
                        s1: isAk ? 2.0 : 1.4,
                        a0: isAk ? 0.72 : 0.56,
                        color: 0xf2fcff
                    });
                }

                // Bolhas de cavação nas hélices (intensas em HF/AK, quase nulas em STOPP/KF)
                if (cav > 0.05) {
                    for (const side of [-1.12, 1.12]) {
                        const prop = this.localToWorld(side, -0.78, 32);
                        for (let b = 0; b < (cav > 0.8 ? 2 : 1); b++) {
                            this.fx.spawn('bubble', {
                                x: prop.x + rnd(-0.25, 0.25),
                                y: prop.y + rnd(-0.15, 0.15),
                                z: prop.z + rnd(-0.25, 0.25),
                                vy: rnd(0.35, 1.15),
                                drag: 1,
                                life: rnd(1.0, 2.1) * (0.65 + cav * 0.55),
                                s0: 0.07 + cav * 0.12,
                                s1: 0.18 + cav * 0.3,
                                a0: 0.3 + cav * 0.52
                            });
                        }
                    }
                }
            }

            if (state === 'SURFACE' && (this.damage.hasFuelLeak || this.damage.floodingPct > 0)) {
                const leakPos = this.localToWorld(rnd(-1.1, 1.1), 0.05, rnd(6, 20));
                this.fx.spawn('foam', {
                    x: leakPos.x,
                    y: 0.04,
                    z: leakPos.z,
                    vx: rnd(-0.2, 0.2),
                    vz: rnd(-0.2, 0.2),
                    life: rnd(2.0, 3.6),
                    s0: 0.4,
                    s1: 1.5,
                    a0: this.damage.hasFuelLeak ? 0.42 : 0.28,
                    color: this.damage.hasFuelLeak ? 0x1b1e22 : 0xc8ebff
                });
            }
        }

        // Fumaça diesel: cortada ao passar para motor elétrico; proporcional ao estágio em 0m
        if (cfg.propulsion === 'DIESEL' && smoke > 0) {
            this.smokeTimer += dt;
            const smokeInterval = Phaser.Math.Linear(0.36, 0.075, smoke);
            if (this.smokeTimer >= smokeInterval) {
                this.smokeTimer = 0;
                const side = Math.random() > 0.5 ? 1.85 : -1.85;
                const ex = this.localToWorld(side, 1.05, 11.5);
                this.fx.spawn('smoke', {
                    x: ex.x,
                    y: ex.y,
                    z: ex.z,
                    vx: rnd(-0.45, 0.45),
                    vy: rnd(0.9, 1.6 + smoke * 0.9),
                    vz: rnd(-0.45, 0.45),
                    life: rnd(1.2, 1.8 + smoke),
                    s0: 0.2 + smoke * 0.24,
                    s1: 0.78 + smoke * 0.95,
                    a0: 0.18 + smoke * 0.4,
                    color: smoke > 0.65 ? 0x202529 : 0x3b4349
                });
            }
        } else {
            this.smokeTimer = 0;
        }
    }

    private localToWorld(lx: number, ly: number, lz: number): { x: number; y: number; z: number } {
        const sx = lx * Submarine3D.SCALE_X;
        const sy = ly * Submarine3D.SCALE_Y;
        const sz = lz * Submarine3D.SCALE_Z;
        const sinH = Math.sin(this.headingRad);
        const cosH = Math.cos(this.headingRad);
        return {
            x: this.x + cosH * sx - sinH * sz,
            y: this.y + sy,
            z: this.z + sinH * sx + cosH * sz
        };
    }

    private updateFuelAndFlooding(dt: number): void {
        const d = this.damage;
        const depthState = this.getDepthState();
        const effectiveStage = this.getEffectiveThrottleStage();

        if (depthState === 'SURFACE' && d.fuelPct > 0) {
            const baseBurn = BALANCE_CONFIG.damage.fuelBurnPctPerSec[effectiveStage];
            const burnMult = d.dieselTanks >= SubsystemState.DAMAGED ? 2.0 : 1.0;
            d.fuelPct = Math.max(0, d.fuelPct - baseBurn * burnMult * dt);
        }

        if (d.hasFuelLeak && d.fuelPct > 0) {
            const leakRate =
                d.dieselTanks === SubsystemState.CRITICAL
                    ? BALANCE_CONFIG.damage.criticalLeakPctPerSec
                    : BALANCE_CONFIG.damage.damagedLeakPctPerSec;
            d.fuelPct = Math.max(0, d.fuelPct - leakRate * dt);
        }

        if (d.fuelPct <= 0 && !this.fuelEmptyAnnounced) {
            this.fuelEmptyAnnounced = true;
            this.onCombatMessage?.({
                title: getCrewDialogue('fuelEmpty'),
                color: CREW_DIALOGUE_COLORS.damageCrit
            });
        }

        if (d.pressureHull === SubsystemState.CRITICAL) {
            const isContainingHull =
                d.activeRepairSubsystem === SubsystemId.PRESSURE_HULL && d.repairProgress01 > 0;
            if (!isContainingHull) {
                d.floodingPct = Math.min(
                    100,
                    d.floodingPct + BALANCE_CONFIG.damage.criticalFloodPctPerSec * dt
                );
                const milestone =
                    d.floodingPct >= 90
                        ? 90
                        : d.floodingPct >= 75
                          ? 75
                          : d.floodingPct >= 50
                            ? 50
                            : d.floodingPct >= 25
                              ? 25
                              : 0;
                if (milestone > this.lastFloodMilestone) {
                    this.lastFloodMilestone = milestone;
                    this.onCombatMessage?.({
                        title: `ENG: Alagamento em ${milestone}%!`,
                        color: CREW_DIALOGUE_COLORS.damageCrit
                    });
                }
                if (d.floodingPct >= 100 && !d.isSinkingByFlooding) {
                    d.isSinkingByFlooding = true;
                    this.sinkingResetTimer = 0;
                    this.onCombatMessage?.({
                        title: getCrewDialogue('sinkingByFlooding'),
                        color: CREW_DIALOGUE_COLORS.damageCrit
                    });
                }
            }
        } else if (d.floodingPct > 0) {
            d.floodingPct = Math.max(
                0,
                d.floodingPct - BALANCE_CONFIG.damage.containmentDrainPctPerSec * dt
            );
        }
    }

    private updateSeaDamageControl(dt: number): void {
        const d = this.damage;
        const canRepair = this.throttleStage === 'STOPP' || this.throttleStage === 'KF';
        if (!canRepair) {
            d.activeRepairSubsystem = -1;
            d.repairProgress01 = 0;
            this.repairElapsedSec = 0;
            return;
        }

        const isSurface = this.getDepthState() === 'SURFACE';
        if (d.activeRepairSubsystem === -1) {
            const nextSub = this.pickNextCriticalSubsystem(isSurface);
            if (nextSub !== -1) {
                d.activeRepairSubsystem = nextSub;
                d.repairProgress01 = 0;
                this.repairElapsedSec = 0;
                this.repairHalfAnnounced = false;
                this.repairDurationSec = Phaser.Math.FloatBetween(
                    BALANCE_CONFIG.damage.containmentRepairMinSec,
                    BALANCE_CONFIG.damage.containmentRepairMaxSec
                );
                this.onCombatMessage?.({
                    title: `ENG: Containing ${this.getSubsystemLabel(nextSub as SubsystemId)}...`,
                    color: CREW_DIALOGUE_COLORS.damageRepaired
                });
            }
            return;
        }

        const activeSub = d.activeRepairSubsystem as SubsystemId;
        const isExternal =
            activeSub === SubsystemId.PERISCOPE ||
            activeSub === SubsystemId.DECK_GUN_88 ||
            activeSub === SubsystemId.FLAK_20;
        if (isExternal && !isSurface) {
            d.activeRepairSubsystem = -1;
            d.repairProgress01 = 0;
            this.repairElapsedSec = 0;
            return;
        }

        this.repairElapsedSec += dt;
        d.repairProgress01 = Phaser.Math.Clamp(this.repairElapsedSec / this.repairDurationSec, 0, 1);
        if (d.repairProgress01 >= 0.5 && !this.repairHalfAnnounced) {
            this.repairHalfAnnounced = true;
            this.onCombatMessage?.({
                title: `ENG: ${this.getSubsystemLabel(activeSub)} 50% contained`,
                color: CREW_DIALOGUE_COLORS.damageRepaired
            });
        }
        if (d.repairProgress01 >= 1) {
            this.setSubsystemState(activeSub, SubsystemState.DAMAGED);
            d.activeRepairSubsystem = -1;
            d.repairProgress01 = 0;
            this.repairElapsedSec = 0;
            this.onCombatMessage?.({
                title: `ENG: ${this.getSubsystemLabel(activeSub)} contained!`,
                color: CREW_DIALOGUE_COLORS.damageRepaired
            });
        }
    }

    private getSubsystemLabel(id: SubsystemId): string {
        switch (id) {
            case SubsystemId.PRESSURE_HULL:
                return 'Pressure hull';
            case SubsystemId.DIESEL_TANKS:
                return 'Diesel tanks';
            case SubsystemId.ENGINES:
                return 'Engines';
            case SubsystemId.RUDDER_PROPELLERS:
                return 'Rudder/propellers';
            case SubsystemId.BATTERY_BANKS:
                return 'Battery banks';
            case SubsystemId.BALLAST_HATCH:
                return 'Ballast/hatch';
            case SubsystemId.HYDROPHONE:
                return 'Hydrophone';
            case SubsystemId.TORPEDO_TUBES:
                return 'Torpedo tubes';
            case SubsystemId.PERISCOPE:
                return 'Periscope';
            case SubsystemId.DECK_GUN_88:
                return '88mm deck gun';
            case SubsystemId.FLAK_20:
                return '20mm FlaK';
        }
    }

    private pickNextCriticalSubsystem(isSurface: boolean): number {
        const d = this.damage;
        if (d.pressureHull === SubsystemState.CRITICAL) return SubsystemId.PRESSURE_HULL;
        if (d.dieselTanks === SubsystemState.CRITICAL) return SubsystemId.DIESEL_TANKS;
        if (d.engines === SubsystemState.CRITICAL) return SubsystemId.ENGINES;
        if (d.rudderPropellers === SubsystemState.CRITICAL) return SubsystemId.RUDDER_PROPELLERS;
        if (d.batteryBanks === SubsystemState.CRITICAL) return SubsystemId.BATTERY_BANKS;
        if (d.ballastHatch === SubsystemState.CRITICAL) return SubsystemId.BALLAST_HATCH;
        if (d.hydrophone === SubsystemState.CRITICAL) return SubsystemId.HYDROPHONE;
        if (d.torpedoTubes === SubsystemState.CRITICAL) return SubsystemId.TORPEDO_TUBES;
        if (isSurface) {
            if (d.periscope === SubsystemState.CRITICAL) return SubsystemId.PERISCOPE;
            if (d.deckGun88Mech === SubsystemState.CRITICAL) return SubsystemId.DECK_GUN_88;
            if (d.flak20Mech === SubsystemState.CRITICAL) return SubsystemId.FLAK_20;
        }
        return -1;
    }
}

function moveTowards(current: number, target: number, maxStep: number): number {
    const diff = target - current;
    if (Math.abs(diff) <= maxStep) {
        return target;
    }
    return current + Math.sign(diff) * maxStep;
}

function moveAngleTowards(current: number, target: number, maxStep: number): number {
    const diff = Phaser.Math.Angle.Wrap(target - current);
    if (Math.abs(diff) <= maxStep) {
        return Phaser.Math.Angle.Wrap(target);
    }
    return Phaser.Math.Angle.Wrap(current + Math.sign(diff) * maxStep);
}
