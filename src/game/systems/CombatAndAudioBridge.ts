import Phaser from 'phaser';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import { ArcadeWorld3D } from '../engine3d/ArcadeWorld3D';
import { Effects3D } from '../engine3d/Effects3D';
import { Catalina3D } from '../entities/Catalina3D';
import { Corvette3D } from '../entities/Corvette3D';
import { NorthAtlanticMap3D } from '../entities/NorthAtlanticMap3D';
import { resolveSubHullSeparation, type SeparationDeltaOut } from '../net/MultiplayerRules';
import {
    RemoteSubmarine3D
} from '../entities/RemoteSubmarine3D';
import { Submarine3D } from '../entities/Submarine3D';
import { ShipHitResult, TargetShip3D } from '../entities/TargetShip3D';
import {
    CREW_DIALOGUE_COLORS,
    getCrewDialogue
} from '../config/crewDialogueConfig';
import {
    CombatMessage,
    FlakHitResult,
    HullImpactZone,
    KillWeaponKind,
    SUB_FLAG_SPAWN_PROTECTED,
    SubmarineTelemetry3D,
    SubsystemId,
    SubsystemState
} from '../GameTypes';
import type { IAudioSink } from '../core/IAudioSink';
import { GameplayAudioTelemetry, proceduralAudio } from '../ProceduralAudio';
import { PatrolLogbookSystem, formatTonnage } from './PatrolLogbookSystem';
import { computeTrueBearingDeg } from './TacticalSensorsSystem';

/**
 * Resolução de combate naval, colisões (corredor/costa/casco), placar de tonelagem,
 * baixas na tripulação externa e ponte de telemetria para o áudio procedural + pings ASDIC.
 */
export class CombatAndAudioBridge {
    public shipsSunk = 0;
    public tonnage = 0;
    public patrolBoundaryWarning = false;

    private readonly world3d: ArcadeWorld3D;
    private readonly fx: Effects3D;
    private readonly atlanticMap: NorthAtlanticMap3D;
    private readonly logbook: PatrolLogbookSystem;
    private readonly onCombatMessage: (msg: CombatMessage) => void;
    private readonly onCameraShake: (amount: number) => void;
    private readonly audio: IAudioSink;

    private groundingDamageCooldown = 0;
    private corvetteSonarTimer = 2.8;
    private flakHitMessageCooldown = 0;
    private patrolLossRecorded = false;

    private readonly audioTelemetryBuffer: GameplayAudioTelemetry = {
        depthM: 0,
        depthState: 'SURFACE',
        throttleStage: 'KF',
        enginePower: 0,
        catalinaInScene: false,
        catalinaDistanceM: 9999,
        corvetteActive: false,
        corvetteDistanceM: 9999,
        corvetteInHydrophone: false,
        corvetteHydroSignal: 0
    };

    constructor(
        world3d: ArcadeWorld3D,
        fx: Effects3D,
        atlanticMap: NorthAtlanticMap3D,
        logbook: PatrolLogbookSystem,
        onCombatMessage: (msg: CombatMessage) => void,
        onCameraShake: (amount: number) => void,
        audio: IAudioSink = proceduralAudio
    ) {
        this.world3d = world3d;
        this.fx = fx;
        this.atlanticMap = atlanticMap;
        this.logbook = logbook;
        this.onCombatMessage = onCombatMessage;
        this.onCameraShake = onCameraShake;
        this.audio = audio;
    }

    public enforcePatrolCorridorAndCoasts(dt: number, submarine: Submarine3D): void {
        if (this.groundingDamageCooldown > 0) {
            this.groundingDamageCooldown = Math.max(0, this.groundingDamageCooldown - dt);
        }

        const subRadius = 8.5 * Submarine3D.MODEL_SCALE;

        // 1. Limite Norte–Sul confortável do corredor de patrulha (±35% de worldWidth)
        const maxZ = NorthAtlanticMap3D.PATROL_HALF_Z;
        const warnMargin = 34;
        if (Math.abs(submarine.z) >= maxZ - warnMargin) {
            const vel = submarine.getVelocityXZ();
            const movingFurtherOut =
                (submarine.z > 0 && vel.vz > 0.2) || (submarine.z < 0 && vel.vz < -0.2);
            this.patrolBoundaryWarning =
                movingFurtherOut || Math.abs(submarine.z) >= maxZ - 4;
            if (Math.abs(submarine.z) > maxZ) {
                submarine.z = Math.sign(submarine.z) * maxZ;
            }
        } else {
            this.patrolBoundaryWarning = false;
        }

        // Limite de segurança extremo Leste/Oeste atrás das massas continentais
        const maxAbsX = NorthAtlanticMap3D.HALF_WIDTH + 130;
        submarine.x = Phaser.Math.Clamp(submarine.x, -maxAbsX, maxAbsX);

        // 2. Colisão 2D contra massas costeiras (EUA, Grã-Bretanha, França/cais Keroman e bóias em < 6m)
        const col = this.atlanticMap.resolveCircleCollision(
            submarine.x,
            submarine.z,
            subRadius + 1.2,
            submarine.depthM < 6
        );
        if (col.collided) {
            submarine.x = col.x;
            submarine.z = col.z;
            const impactSpeed = submarine.handleCoastalGrounding(col.normalX, col.normalZ);
            if (impactSpeed > 2.35 && this.groundingDamageCooldown <= 0) {
                this.groundingDamageCooldown = 2.6;
                proceduralAudio.playExplosion(0.52, 0);
                this.applySystemicImpact(
                    submarine,
                    submarine.x,
                    submarine.z,
                    'grounding',
                    'ENCALHE COSTEIRO',
                    0.55
                );
            }
        }
    }

    public resolveVesselToSubCollisions(
        submarine: Submarine3D,
        freighters: readonly TargetShip3D[],
        corvettes: readonly Corvette3D[],
        remoteSubmarines: readonly RemoteSubmarine3D[] = []
    ): void {
        this.resolveRemoteSubCollisions(submarine, remoteSubmarines);
        if (submarine.depthM >= 11) {
            return;
        }
        const subRadius = 8.5 * Submarine3D.MODEL_SCALE;

        for (let i = 0; i < freighters.length; i++) {
            const f = freighters[i];
            if (f.isAlive) {
                this.pushOutFromCircle(
                    submarine,
                    f.x,
                    f.z,
                    TargetShip3D.COLLISION_RADIUS + subRadius * 0.7
                );
            }
        }

        for (let i = 0; i < corvettes.length; i++) {
            const cv = corvettes[i];
            if (cv.isAlive) {
                this.pushOutFromCircle(
                    submarine,
                    cv.x,
                    cv.z,
                    Corvette3D.COLLISION_RADIUS + subRadius * 0.7
                );
            }
        }
    }

    private readonly sepScratch: SeparationDeltaOut = { dx: 0, dz: 0, collided: false };

    /** Colisão longitudinal 3×3 círculos (proa, centro, popa) entre cascos de submarinos. */
    private resolveRemoteSubCollisions(
        submarine: Submarine3D,
        remoteSubmarines: readonly RemoteSubmarine3D[]
    ): void {
        for (let i = 0; i < remoteSubmarines.length; i++) {
            const r = remoteSubmarines[i];
            if (!r.active) continue;
            if ((r.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0) continue;
            if (Math.abs(r.y - submarine.y) >= 4.5) continue;

            const sep = resolveSubHullSeparation(
                submarine.x,
                submarine.z,
                submarine.headingRad,
                r.x,
                r.z,
                r.headingRad,
                this.sepScratch
            );
            if (sep.collided) {
                submarine.x += sep.dx * 0.65;
                submarine.z += sep.dz * 0.65;
            }
        }
    }

    /**
     * Reaproveita o pipeline de dano do Singleplayer para impactos confirmados pelo host
     * vindos de outro submarino (`0 = TORPEDO`, `1 = GUN88`, `2 = FLAK20`).
     */
    public handleSubmarineWeaponHit(
        submarine: Submarine3D,
        weapon: number,
        x: number,
        z: number,
        attackerCallsign: string
    ): void {
        const cfg = BALANCE_CONFIG.multiplayer.friendlyFire.weaponDamage;
        if (weapon === 0) {
            // TORPEDO: dano muito grave
            this.fx.surfaceExplosion(x, z, 1.35);
            this.audio.playExplosion(1.3, 0);
            submarine.addDirectFlooding(cfg.torpedoFloodPct);
            for (let i = 0; i < cfg.torpedoSubsystemHits; i++) {
                this.applySystemicImpact(submarine, x, z, 'catalina', 'TORPEDO HIT', 2.2);
            }
            this.onCombatMessage({
                title: `TORPEDO HIT BY ${attackerCallsign}!`,
                color: CREW_DIALOGUE_COLORS.critical
            });
        } else if (weapon === 1) {
            // 88mm SK C/35: dano grave
            this.audio.playExplosion(0.95, 0);
            const waveY = this.world3d.getWaveHeightAt(x, z);
            this.fx.spawn('fire', {
                x,
                y: waveY + 1.0,
                z,
                vx: Phaser.Math.FloatBetween(-2.2, 2.2),
                vy: Phaser.Math.FloatBetween(2.5, 5.5),
                vz: Phaser.Math.FloatBetween(-2.2, 2.2),
                gravity: -15,
                life: 0.42,
                s0: 0.48,
                s1: 1.2,
                a0: 0.95,
                color: 0xffe6a3,
                colorEnd: 0xd94e27
            });
            submarine.addDirectFlooding(cfg.gun88FloodPct);
            this.applySystemicImpact(submarine, x, z, 'corvette', '88MM HIT', 0.95);
            if (submarine.getExposedCrewCount() > 0 && Math.random() < cfg.gun88CrewCasualtyChance) {
                this.inflictExposedCrewCasualty(submarine, x, z);
            }
            this.onCombatMessage({
                title: `88MM HIT BY ${attackerCallsign}!`,
                color: CREW_DIALOGUE_COLORS.critical
            });
        } else {
            // 20mm FlaK: dano leve no casco + risco concentrado na tripulação exposta
            this.audio.playFlakImpact();
            this.onCameraShake(0.22);
            submarine.addDirectFlooding(cfg.flak20FloodPct);
            if (submarine.getExposedCrewCount() > 0 && Math.random() < cfg.flak20CrewCasualtyChance) {
                this.inflictExposedCrewCasualty(submarine, x, z);
            }
        }
    }

    public applySystemicImpact(
        submarine: Submarine3D,
        impactX: number,
        impactZ: number,
        source: 'corvette' | 'catalina' | 'grounding',
        _title: string,
        shake: number
    ): void {
        this.onCameraShake(shake);

        // Determina zona longitudinal relativa à proa do submarino
        const dx = impactX - submarine.x;
        const dz = impactZ - submarine.z;
        const fwd = Math.sin(submarine.headingRad) * dx - Math.cos(submarine.headingRad) * dz;
        let zone: HullImpactZone;
        if (source === 'catalina') {
            const r = Math.random();
            zone = r < 0.48 ? HullImpactZone.TOWER : r < 0.85 ? HullImpactZone.AMIDSHIPS : HullImpactZone.STERN;
        } else if (source === 'grounding') {
            const r = Math.random();
            zone = r < 0.5 ? HullImpactZone.BOW : r < 0.82 ? HullImpactZone.AMIDSHIPS : HullImpactZone.STERN;
        } else {
            if (fwd > 8) zone = HullImpactZone.BOW;
            else if (fwd > -2) zone = HullImpactZone.TOWER;
            else if (fwd > -12) zone = HullImpactZone.AMIDSHIPS;
            else zone = HullImpactZone.STERN;
        }

        const res = submarine.applySubsystemDamage(zone, source);
        if (res.newState === SubsystemState.CRITICAL) {
            proceduralAudio.playDamageAlarm();
        }
        const msg = this.getDamageDialogue(res.subsystem, res.newState, res.secondaryFlood);
        this.onCombatMessage({
            title: msg,
            color:
                res.newState === SubsystemState.CRITICAL
                    ? CREW_DIALOGUE_COLORS.damageCrit
                    : CREW_DIALOGUE_COLORS.damageWarn
        });
    }

    private getDamageDialogue(
        sub: SubsystemId,
        state: SubsystemState,
        secondaryFlood: boolean
    ): string {
        if (secondaryFlood) return getCrewDialogue('hullCriticalFlooding');
        const crit = state === SubsystemState.CRITICAL;
        switch (sub) {
            case SubsystemId.DIESEL_TANKS:
                return getCrewDialogue(crit ? 'dieselLeakCritical' : 'dieselLeakDamaged');
            case SubsystemId.BATTERY_BANKS:
                return getCrewDialogue(crit ? 'batteryBankCritical' : 'batteryBankDamaged');
            case SubsystemId.PRESSURE_HULL:
                return getCrewDialogue(crit ? 'hullCriticalFlooding' : 'hullDamaged50mBlocked');
            case SubsystemId.BALLAST_HATCH:
                return getCrewDialogue(crit ? 'ballastCritical' : 'ballastDamaged');
            case SubsystemId.ENGINES:
                return getCrewDialogue(crit ? 'enginesCritical' : 'enginesDamaged');
            case SubsystemId.RUDDER_PROPELLERS:
                return getCrewDialogue(crit ? 'rudderCritical' : 'rudderDamaged');
            case SubsystemId.PERISCOPE:
                return getCrewDialogue(crit ? 'periscopeCritical' : 'periscopeDamaged');
            case SubsystemId.HYDROPHONE:
                return getCrewDialogue(crit ? 'hydrophoneCritical' : 'hydrophoneDamaged');
            case SubsystemId.TORPEDO_TUBES:
                return getCrewDialogue(crit ? 'torpedoTubesCritical' : 'torpedoTubesDamaged');
            case SubsystemId.DECK_GUN_88:
                return getCrewDialogue(crit ? 'deckGunMechCritical' : 'deckGunMechDamaged');
            case SubsystemId.FLAK_20:
                return getCrewDialogue(crit ? 'flakMechCritical' : 'flakMechDamaged');
        }
    }

    public inflictExposedCrewCasualty(
        submarine: Submarine3D,
        x: number,
        z: number
    ): boolean {
        const casualty = submarine.inflictExposedCrewCasualty(x, z);
        if (!casualty) {
            return false;
        }

        proceduralAudio.playCrewCasualtyAlert();
        const lastLookout =
            casualty.role === 'lookout' && submarine.getActiveLookoutCount() === 0;
        this.onCombatMessage({
            title: lastLookout
                ? getCrewDialogue('lastLookoutLost')
                : getCrewDialogue('crewLost'),
            color: CREW_DIALOGUE_COLORS.casualty
        });
        return true;
    }

    public handleCorvetteShellImpact(
        submarine: Submarine3D,
        x: number,
        z: number
    ): void {
        const dist = Math.hypot(x - submarine.x, z - submarine.z);
        const impact = submarine.testHullShellImpact(x, z, 8.5);
        if (!impact.directHit) {
            this.fx.tallWaterSplash(x, z, 0.9);
            proceduralAudio.playWaterSplash(0.95, dist);
            if (
                impact.nearMiss &&
                submarine.getExposedCrewCount() > 0 &&
                Math.random() < 0.14
            ) {
                this.inflictExposedCrewCasualty(submarine, x, z);
            }
            return;
        }

        proceduralAudio.playExplosion(0.95, 0);
        const waveY = this.world3d.getWaveHeightAt(x, z);
        this.fx.spawn('fire', {
            x,
            y: waveY + 1.0,
            z,
            vx: Phaser.Math.FloatBetween(-2.2, 2.2),
            vy: Phaser.Math.FloatBetween(2.5, 5.5),
            vz: Phaser.Math.FloatBetween(-2.2, 2.2),
            gravity: -15,
            life: 0.42,
            s0: 0.48,
            s1: 1.2,
            a0: 0.95,
            color: 0xffe6a3,
            colorEnd: 0xd94e27
        });
        this.applySystemicImpact(submarine, x, z, 'corvette', 'TIRO DA CORVETA', 0.95);
        if (submarine.getExposedCrewCount() > 0 && Math.random() < 0.36) {
            this.inflictExposedCrewCasualty(submarine, x, z);
        }
    }

    public handleAerialBombDetonated(
        submarine: Submarine3D,
        x: number,
        z: number
    ): void {
        const dist = Math.hypot(x - submarine.x, z - submarine.z);
        const damagePct = submarine.getAerialBombDamageAt(x, z);
        this.audio.playExplosion(damagePct > 0 ? 1.25 : 0.9, dist);
        this.audio.playWaterSplash(1.05, dist);
        if (damagePct <= 0) {
            return;
        }
        this.applySystemicImpact(submarine, x, z, 'catalina', 'AIR ATTACK', 2.0);
        if (submarine.getExposedCrewCount() > 0 && Math.random() < 0.4) {
            this.inflictExposedCrewCasualty(submarine, x, z);
        }
    }

    public handleCatalinaFlakHit(result: FlakHitResult): void {
        this.audio.playFlakImpact();
        if (result === 'hit' && this.flakHitMessageCooldown <= 0) {
            this.flakHitMessageCooldown = 2.5;
            this.onCombatMessage({
                title: getCrewDialogue('flakHit'),
                color: CREW_DIALOGUE_COLORS.success
            });
        }
    }

    public handleCatalinaSuppressed(): void {
        this.onCombatMessage({
            title: getCrewDialogue('catalinaSuppressed'),
            color: CREW_DIALOGUE_COLORS.warning
        });
    }

    public handleCatalinaShotDown(submarine: Submarine3D, x: number, z: number): void {
        const distance = Math.hypot(x - submarine.x, z - submarine.z);
        this.audio.playExplosion(1.3, distance);
        this.audio.playWaterSplash(1.2, distance);
        this.onCameraShake(0.72);
        const zone = this.atlanticMap.getZoneAt(x, z).id;
        const grt = this.logbook.recordCatalinaDowned(zone);
        this.shipsSunk++;
        this.tonnage += grt;
        this.onCombatMessage({
            title: `${getCrewDialogue('catalinaShotDown')} (+${formatTonnage(grt)})`,
            subtitle: 'compact',
            color: CREW_DIALOGUE_COLORS.success
        });
    }

    public resetForRespawn(): void {
        this.patrolLossRecorded = false;
        this.groundingDamageCooldown = 0;
        this.flakHitMessageCooldown = 0;
        this.corvetteSonarTimer = 0;
    }

    public handleSubmarineLoss(): void {
        if (this.patrolLossRecorded) return;
        this.patrolLossRecorded = true;
        this.logbook.recordPatrolLoss();
    }

    public handleShipHit(
        submarine: Submarine3D,
        hitRes: ShipHitResult,
        weapon: 'TORPEDO' | '88MM',
        hitX: number,
        hitZ: number,
        onSunkNow?: () => void
    ): void {
        const hitDist = Math.hypot(hitX - submarine.x, hitZ - submarine.z);
        proceduralAudio.playExplosion(
            hitRes.sunkNow ? 1.3 : weapon === 'TORPEDO' ? 1.15 : 0.8,
            hitDist
        );
        if (weapon === 'TORPEDO') {
            this.logbook.recordTorpedoHit();
        } else {
            this.logbook.recordShell88Hit();
        }
        if (hitRes.sunkNow) {
            const killWeapon: KillWeaponKind = weapon === 'TORPEDO' ? 'TORPEDO' : 'DECK_88';
            const zone = this.atlanticMap.getZoneAt(hitX, hitZ).id;
            const isCorvette = hitRes.tonnage > 0 && hitRes.tonnage <= 1500;
            const grt = isCorvette
                ? this.logbook.recordCorvetteSunk(zone, killWeapon)
                : this.logbook.recordMerchantSunk(zone, hitRes.tonnage, killWeapon);
            this.shipsSunk++;
            this.tonnage += grt;
            onSunkNow?.();
            this.onCameraShake(weapon === 'TORPEDO' ? 1.6 : 1.0);
            this.onCombatMessage({
                title: `${getCrewDialogue(isCorvette ? 'logbookEscortOrAirSunk' : 'logbookMerchantSunk')} (+${formatTonnage(grt)})`,
                color: CREW_DIALOGUE_COLORS.success
            });
        } else {
            this.onCameraShake(weapon === 'TORPEDO' ? 0.95 : 0.4);
            this.onCombatMessage({
                title: getCrewDialogue(weapon === '88MM' ? 'deckGunHit' : 'torpedoHit'),
                subtitle: 'compact',
                color: CREW_DIALOGUE_COLORS.success
            });
        }
    }

    public updateReactiveAudio(
        dt: number,
        submarine: Submarine3D,
        subTel: SubmarineTelemetry3D,
        corvettes: readonly Corvette3D[],
        catalinas: readonly Catalina3D[]
    ): void {
        this.flakHitMessageCooldown = Math.max(0, this.flakHitMessageCooldown - dt);
        let nearestCorvetteDist = 9999;
        let anyCorvetteAlive = false;
        let bestCorvetteHydroSignal = 0;
        let corvetteInHydrophone = false;

        for (let i = 0; i < corvettes.length; i++) {
            const cv = corvettes[i];
            if (!cv.isAlive) continue;
            anyCorvetteAlive = true;
            const d = Math.hypot(cv.x - submarine.x, cv.z - submarine.z);
            if (d < nearestCorvetteDist) {
                nearestCorvetteDist = d;
            }

            if (subTel.depthState === 'DEEP') {
                const maxHydroRange = subTel.stageConfig.hydrophoneRangeM;
                if (d <= maxHydroRange && d >= 1) {
                    const trueDeg = computeTrueBearingDeg(
                        submarine.x,
                        submarine.z,
                        cv.x,
                        cv.z
                    );
                    const relDeg = Phaser.Math.Wrap(trueDeg - subTel.headingDeg, 0, 360);
                    const hydroDamaged = subTel.damage.hydrophone >= SubsystemState.DAMAGED;
                    const blindStart = hydroDamaged
                        ? 115
                        : BALANCE_CONFIG.sensors.hydrophoneBlindZoneStartDeg;
                    const blindEnd = hydroDamaged
                        ? 245
                        : BALANCE_CONFIG.sensors.hydrophoneBlindZoneEndDeg;
                    if (relDeg < blindStart || relDeg > blindEnd) {
                        corvetteInHydrophone = true;
                        const sig = Phaser.Math.Clamp(
                            1 - (d / maxHydroRange) * 0.7,
                            0.25,
                            1
                        );
                        if (sig > bestCorvetteHydroSignal) {
                            bestCorvetteHydroSignal = sig;
                        }
                    }
                }
            }
        }

        // Ping metálico ASDIC/sonar (1350 Hz) quando corveta realiza busca ativa próxima (15m / 50m)
        if (
            anyCorvetteAlive &&
            (subTel.depthState === 'PERISCOPE' || subTel.depthState === 'DEEP') &&
            nearestCorvetteDist <= 660
        ) {
            this.corvetteSonarTimer -= dt;
            if (this.corvetteSonarTimer <= 0) {
                proceduralAudio.playSonarPing(nearestCorvetteDist);
                const distRatio = Phaser.Math.Clamp(nearestCorvetteDist / 660, 0, 1);
                this.corvetteSonarTimer = Phaser.Math.Linear(2.5, 4.8, distRatio);
            }
        } else {
            this.corvetteSonarTimer = Math.min(this.corvetteSonarTimer, 1.8);
        }

        let catalinaInScene = false;
        let catalinaDist = 9999;
        for (let i = 0; i < catalinas.length; i++) {
            const cat = catalinas[i];
            if (!cat.isInScene) continue;
            catalinaInScene = true;
            const d = Math.hypot(cat.x - submarine.x, cat.z - submarine.z);
            if (d < catalinaDist) {
                catalinaDist = d;
            }
        }

        const tel = this.audioTelemetryBuffer;
        tel.depthM = subTel.depthM;
        tel.depthState = subTel.depthState;
        tel.throttleStage = subTel.throttleStage;
        tel.enginePower = subTel.enginePower;
        tel.catalinaInScene = catalinaInScene;
        tel.catalinaDistanceM = catalinaDist;
        tel.corvetteActive = anyCorvetteAlive;
        tel.corvetteDistanceM = nearestCorvetteDist;
        tel.corvetteInHydrophone = corvetteInHydrophone;
        tel.corvetteHydroSignal = bestCorvetteHydroSignal;

        proceduralAudio.updateGameplay(dt, tel);
    }

    private pushOutFromCircle(
        submarine: Submarine3D,
        cx: number,
        cz: number,
        minDist: number
    ): void {
        const dx = submarine.x - cx;
        const dz = submarine.z - cz;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist || distSq < 1e-5) {
            return;
        }
        const dist = Math.sqrt(distSq);
        const overlap = minDist - dist;
        submarine.x += (dx / dist) * overlap;
        submarine.z += (dz / dist) * overlap;
    }
}
