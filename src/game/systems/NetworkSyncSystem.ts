import { BALANCE_CONFIG } from '../config/balanceConfig';
import { ENTITY_SCALE_CONFIG } from '../config/entityScaleConfig';
import type { DeckGunSystem } from '../entities/DeckGunSystem';
import type { FlakGunSystem } from '../entities/FlakGunSystem';
import type { RemoteSubmarine3D } from '../entities/RemoteSubmarine3D';
import type { Submarine3D } from '../entities/Submarine3D';
import type { ShipHitResult } from '../entities/TargetShip3D';
import { applyRemoteSubState, packLocalSubState } from '../entities/SubmarineNetState';
import type { TorpedoSystem } from '../entities/TorpedoSystem';
import {
    CombatMessage,
    SUB_FLAG_HOST,
    SUB_FLAG_HUNTED,
    SUB_FLAG_RENEGADE,
    SUB_FLAG_SPAWN_PROTECTED,
    SubmarineTelemetry3D
} from '../GameTypes';
import { CREW_DIALOGUE_COLORS } from '../config/crewDialogueConfig';
import { netSession } from '../net/NetSession';
import { FF_SUB_HIT_RADIUS_M, MULTIPLAYER_SPAWN_PROTECTION_SEC } from '../net/MultiplayerRules';
import {
    AI_HIT_VALIDATE_CATALINA_RADIUS_M,
    AI_HIT_VALIDATE_SHIP_RADIUS_M,
    AI_IMPACT_NOTIFY_BOMB_M,
    AI_IMPACT_NOTIFY_CORVETTE_M,
    AI_IMPACT_NOTIFY_STRAFE_M,
    DMG_WEAPON_CATALINA_BOMB,
    DMG_WEAPON_CATALINA_STRAFE,
    DMG_WEAPON_CORVETTE_SHELL,
    EVT_CATALINA_DOWN,
    EVT_CORVETTE_SUNK,
    EVT_FF_WARNING,
    EVT_HUNT_ON,
    EVT_PLAYER_RESPAWN,
    EVT_RENEGADE_ON,
    EVT_SHIP_SUNK,
    EVT_SUB_DAMAGE,
    HIT_KIND_CATALINA,
    HIT_KIND_CORVETTE,
    HIT_KIND_FREIGHTER,
    HIT_KIND_SUB
} from '../net/sharedConstants';
import {
    FIRE_PROXIMITY_RADIUS_M,
    FIRE_WEAPON_CATALINA_BOMB,
    FIRE_WEAPON_CATALINA_STRAFE,
    FIRE_WEAPON_CORVETTE_SHELL,
    FIRE_WEAPON_FLAK_START,
    FIRE_WEAPON_FLAK_STOP,
    FIRE_WEAPON_GUN88,
    FIRE_WEAPON_TORPEDO,
    type FireMsg,
    type PlayerMetaMsg,
    type SubNetState
} from '../net/protocol';
import { session } from '../net/SessionContext';
import { proceduralAudio } from '../ProceduralAudio';
import type { AtlanticEncounterDirector } from './AtlanticEncounterDirector';
import type { CombatAndAudioBridge } from './CombatAndAudioBridge';
import type { PatrolLogbookSystem } from './PatrolLogbookSystem';



/**
 * Sincroniza o submarino local (10 Hz) e o pool fixo de 4 `RemoteSubmarine3D`
 * via `netSession` (Zero-GC).
 */
export class NetworkSyncSystem {
    private static readonly SEND_INTERVAL_SEC = 0.1;
    private static readonly SNAP_INTERVAL_SEC = 0.2;
    private static readonly KEYFRAME_INTERVAL_SEC = 2.0;

    private readonly remotes: readonly RemoteSubmarine3D[];
    private director?: AtlanticEncounterDirector;
    private logbook?: PatrolLogbookSystem;
    private combatBridge?: CombatAndAudioBridge;
    private torpedoes?: TorpedoSystem;
    private deckGun?: DeckGunSystem;
    private flakGun?: FlakGunSystem;
    private localSubRef?: Submarine3D;
    private onCombatMessage?: (msg: CombatMessage) => void;
    private readonly slotToRemoteIndex = new Int8Array(5).fill(-1);
    private readonly slotCallsigns: string[] = ['', '', '', '', ''];
    private readonly ffPoints = new Uint8Array(5);
    private readonly slotFlags = new Uint8Array(5);
    private readonly pendingStates: SubNetState[];
    private readonly hasPending = new Uint8Array(4);
    private readonly remoteSinceLastStateSec = new Float32Array(4);
    private readonly remoteFlakCooldown = new Float32Array(4);
    private readonly recentProjIds = new Uint32Array(16);
    private recentProjHead = 0;
    private localProjSeq = 1;
    private readonly muzzleScratch = { x: 0, y: 0, z: 0, dirX: 0, dirY: 0, dirZ: 0 };
    private readonly sunkHitBuf: ShipHitResult = {
        hit: true,
        sunkNow: true,
        remainingHp: 0,
        maxHp: 100,
        shipName: '',
        tonnage: 0
    };
    private localFlakFiringSent = false;
    private localFlakActiveTimer = 0;

    private sendAccumSec = 0;
    private snapAccumSec = 0;
    private keyframeAccumSec = 0;
    private localSpawnProtectionSec = 0;
    private readonly ffResetTimerSec = new Float32Array(5);
    private readonly localStateBuf: SubNetState = {
        x: 0,
        z: 0,
        yCm: 0,
        headingRad: 0,
        speedCmS: 0,
        rudderDeg: 0,
        throttleIdx: 2,
        depthState: 0,
        flags: 0,
        hullPct: 100,
        crewMask: 0x3f,
        flakAzRad: 0,
        flakElDeg: 0,
        gunAzRad: 0,
        periscopeExt: 0
    };

    constructor(remotes: readonly RemoteSubmarine3D[]) {
        this.remotes = remotes;
        this.pendingStates = [];
        for (let i = 0; i < 4; i++) {
            this.pendingStates.push({
                x: 0,
                z: 0,
                yCm: 0,
                headingRad: 0,
                speedCmS: 0,
                rudderDeg: 0,
                throttleIdx: 2,
                depthState: 0,
                flags: 0,
                hullPct: 100,
                crewMask: 0x3f,
                flakAzRad: 0,
                flakElDeg: 0,
                gunAzRad: 0,
                periscopeExt: 0
            });
        }
    }

    public setDirector(
        director: AtlanticEncounterDirector,
        onCombatMessage: (msg: CombatMessage) => void,
        logbook?: PatrolLogbookSystem
    ): void {
        this.director = director;
        this.onCombatMessage = onCombatMessage;
        this.logbook = logbook;
    }

    public setCombatSystems(
        torpedoes: TorpedoSystem,
        deckGun: DeckGunSystem,
        flakGun: FlakGunSystem,
        combatBridge?: CombatAndAudioBridge
    ): void {
        this.torpedoes = torpedoes;
        this.deckGun = deckGun;
        this.flakGun = flakGun;
        this.combatBridge = combatBridge;
    }

    public activateSpawnProtection(sec = MULTIPLAYER_SPAWN_PROTECTION_SEC): void {
        this.localSpawnProtectionSec = Math.max(0, sec);
        const s = session.localSlot;
        if (s >= 0 && s < this.slotFlags.length) {
            if (this.localSpawnProtectionSec > 0) {
                this.slotFlags[s] |= SUB_FLAG_SPAWN_PROTECTED;
            } else {
                this.slotFlags[s] &= ~SUB_FLAG_SPAWN_PROTECTED;
            }
        }
    }

    public clearLocalRenegadeOnRespawn(): void {
        const s = session.localSlot;
        this.slotFlags[s] &= ~(SUB_FLAG_RENEGADE | SUB_FLAG_HUNTED);
        this.ffPoints[s] = Math.min(
            this.ffPoints[s],
            BALANCE_CONFIG.multiplayer.friendlyFire.rehabilitatedPoints
        );
        this.ffResetTimerSec[s] = 0;
        if (this.director) {
            this.director.localIsRenegade = false;
        }
        this.activateSpawnProtection(MULTIPLAYER_SPAWN_PROTECTION_SEC);
        if (session.mode === 'MULTI' && !session.mpMock) {
            netSession.sendStateEvent(EVT_PLAYER_RESPAWN, s, 0, 0, 0, 0);
        }
    }

    public bind(): void {
        netSession.onPlayerMeta = (meta) => this.handlePlayerMeta(meta);
        netSession.onSubState = (senderSlot, state) => this.handleSubState(senderSlot, state);
        netSession.onFire = (senderSlot, msg) => this.handleFire(senderSlot, msg);
        netSession.onHit = (senderSlot, kind, targetIdx, weapon, projectileId, x, z, _damageQ) => {
            if (!session.isHost) return;
            if (kind === HIT_KIND_SUB) {
                this.validateFriendlyFireHit(senderSlot, targetIdx, weapon, projectileId, x, z);
            } else if (
                kind === HIT_KIND_FREIGHTER ||
                kind === HIT_KIND_CORVETTE ||
                kind === HIT_KIND_CATALINA
            ) {
                this.validateAiHit(senderSlot, kind, targetIdx, weapon, projectileId, x, z);
            }
        };
        netSession.onStateEvent = (eventCode, a, b, c, x, z) => {
            this.handleStateEvent(eventCode, a, b, c, x, z);
        };
        netSession.onWorldSnapshot = (snap, isKeyframe) => {
            if (!this.director) return;
            if (!session.isHost || isKeyframe) {
                this.director.applyWorldSnapshot(snap, isKeyframe);
            }
        };
        netSession.onHostTransfer = (evt) => {
            if (this.director) {
                this.director.replicaMode = !session.isHost;
                if (session.isHost) {
                    this.director.onPromoteToHost();
                }
            }
            const name = this.slotCallsigns[evt.newHostSlot] || `P${evt.newHostSlot + 1}`;
            this.onCombatMessage?.({
                title: `HOST TRANSFERRED TO ${name}`,
                color: CREW_DIALOGUE_COLORS.warning
            });
        };
        netSession.replayCachedPlayerMeta((meta) => this.handlePlayerMeta(meta));
    }

    public unbind(): void {
        netSession.onPlayerMeta = undefined;
        netSession.onSubState = undefined;
        netSession.onFire = undefined;
        netSession.onHit = undefined;
        netSession.onStateEvent = undefined;
        netSession.onWorldSnapshot = undefined;
        netSession.onHostTransfer = undefined;
    }

    public submitFriendlyFireClaim(
        victimSlot: number,
        weapon: number,
        x: number,
        z: number,
        damageQ: number
    ): void {
        if (session.mode !== 'MULTI' || session.mpMock) return;
        if (session.isHost) {
            this.localProjSeq = ((this.localProjSeq + 1) & 0xffff) || 1;
            this.validateFriendlyFireHit(
                session.localSlot,
                victimSlot,
                weapon,
                this.localProjSeq,
                x,
                z
            );
            return;
        }
        netSession.sendHitClaim(HIT_KIND_SUB, victimSlot, weapon, x, z, damageQ);
    }

    public notifyHostAiImpact(
        kind: 'corvette_shell' | 'catalina_bomb' | 'catalina_strafe',
        x: number,
        z: number
    ): boolean {
        if (session.mode !== 'MULTI' || !session.isHost || session.mpMock) return false;
        const weapon =
            kind === 'corvette_shell'
                ? DMG_WEAPON_CORVETTE_SHELL
                : kind === 'catalina_bomb'
                  ? DMG_WEAPON_CATALINA_BOMB
                  : DMG_WEAPON_CATALINA_STRAFE;
        const radius =
            kind === 'corvette_shell'
                ? AI_IMPACT_NOTIFY_CORVETTE_M
                : kind === 'catalina_bomb'
                  ? AI_IMPACT_NOTIFY_BOMB_M
                  : AI_IMPACT_NOTIFY_STRAFE_M;
        let notified = false;
        for (let i = 0; i < this.remotes.length; i++) {
            const remote = this.remotes[i];
            if (!remote.active) continue;
            if ((this.slotFlags[remote.slotId] & SUB_FLAG_SPAWN_PROTECTED) !== 0) continue;
            if (
                (kind === 'corvette_shell' || kind === 'catalina_strafe') &&
                remote.depthState !== 'SURFACE'
            ) {
                continue;
            }
            if (Math.hypot(remote.x - x, remote.z - z) <= radius) {
                netSession.sendStateEvent(EVT_SUB_DAMAGE, remote.slotId, 0xff, weapon, x, z);
                notified = true;
            }
        }
        return notified;
    }

    public notifyLocalFlakShot(localSub: Submarine3D): void {
        if (session.mode !== 'MULTI' || session.mpMock) return;
        this.localFlakActiveTimer = 0.28;
        if (!this.localFlakFiringSent) {
            this.localFlakFiringSent = true;
            netSession.sendFire(
                FIRE_WEAPON_FLAK_START,
                0xff,
                localSub.x,
                localSub.y,
                localSub.z,
                localSub.flakMountGroup.rotationY,
                0
            );
        }
    }

    public update(dt: number, localSub: Submarine3D, tel: SubmarineTelemetry3D): void {
        if (session.mode !== 'MULTI' || session.mpMock) return;
        this.localSubRef = localSub;

        if (this.localFlakFiringSent) {
            this.localFlakActiveTimer -= dt;
            if (this.localFlakActiveTimer <= 0) {
                this.localFlakFiringSent = false;
                this.localFlakActiveTimer = 0;
                netSession.sendFire(
                    FIRE_WEAPON_FLAK_STOP,
                    0xff,
                    localSub.x,
                    localSub.y,
                    localSub.z,
                    localSub.flakMountGroup.rotationY,
                    0
                );
            }
        }

        if (this.localSpawnProtectionSec > 0) {
            this.localSpawnProtectionSec = Math.max(0, this.localSpawnProtectionSec - dt);
            if (this.localSpawnProtectionSec <= 0) {
                this.slotFlags[session.localSlot] &= ~SUB_FLAG_SPAWN_PROTECTED;
            } else {
                this.slotFlags[session.localSlot] |= SUB_FLAG_SPAWN_PROTECTED;
            }
        }

        this.sendAccumSec += dt;
        if (this.sendAccumSec >= NetworkSyncSystem.SEND_INTERVAL_SEC) {
            this.sendAccumSec = 0;
            const flags =
                (session.isHost ? SUB_FLAG_HOST : 0) |
                this.slotFlags[session.localSlot];
            packLocalSubState(localSub, tel, flags, this.localStateBuf);
            netSession.sendSubState(this.localStateBuf);
        }

        if (session.isHost) {
            const resetSec = BALANCE_CONFIG.multiplayer.friendlyFire.resetIntervalSec;
            for (let i = 0; i < this.ffPoints.length; i++) {
                if (this.ffPoints[i] > 0) {
                    this.ffResetTimerSec[i] += dt;
                    if (this.ffResetTimerSec[i] >= resetSec) {
                        this.ffPoints[i] = 0;
                        this.ffResetTimerSec[i] = 0;
                    }
                }
            }
        }

        if (session.isHost && this.director) {
            for (let i = 0; i < this.remotes.length; i++) {
                const r = this.remotes[i];
                if (r.active && r.slotId >= 0 && r.slotId < 5) {
                    this.director.anchorRegistry.syncFromRemote(r.slotId, r);
                } else if (r.slotId >= 0 && r.slotId < 5) {
                    this.director.anchorRegistry.setSlotInactive(r.slotId);
                }
            }
            this.snapAccumSec += dt;
            if (this.snapAccumSec >= NetworkSyncSystem.SNAP_INTERVAL_SEC) {
                this.snapAccumSec = 0;
                netSession.sendWorldSnapshot(this.director, false);
            }
            this.keyframeAccumSec += dt;
            if (this.keyframeAccumSec >= NetworkSyncSystem.KEYFRAME_INTERVAL_SEC) {
                this.keyframeAccumSec = 0;
                netSession.sendWorldSnapshot(this.director, true);
            }
        }

        const localIsDeep = tel.depthState === 'DEEP';
        const flakInterval = BALANCE_CONFIG.submarine.flak20.fireIntervalSec;

        for (let i = 0; i < this.remotes.length; i++) {
            const remote = this.remotes[i];
            if (!remote.active) continue;
            if (this.hasPending[i] !== 0) {
                this.remoteSinceLastStateSec[i] += dt;
                const st = this.pendingStates[i];
                if (
                    this.hasPending[i] === 2 &&
                    this.remoteSinceLastStateSec[i] > 0.15 &&
                    this.remoteSinceLastStateSec[i] <= 15
                ) {
                    const speedMps = st.speedCmS * 0.01;
                    if (Math.abs(speedMps) > 0.05) {
                        st.x += Math.sin(st.headingRad) * speedMps * dt;
                        st.z -= Math.cos(st.headingRad) * speedMps * dt;
                    }
                }
                applyRemoteSubState(remote, st, dt, this.hasPending[i] === 1);
                this.hasPending[i] = 2;
            }
            const distM = Math.hypot(remote.x - localSub.x, remote.z - localSub.z);
            remote.updateVisuals(dt, distM, localIsDeep);

            if (
                this.flakGun &&
                remote.isFlakFiring &&
                remote.depthState === 'SURFACE' &&
                !localIsDeep &&
                distM <= 1600
            ) {
                this.remoteFlakCooldown[i] -= dt;
                if (this.remoteFlakCooldown[i] <= 0) {
                    this.remoteFlakCooldown[i] = flakInterval;
                    remote.getFlakMuzzleWorld(this.muzzleScratch);
                    const m = this.muzzleScratch;
                    this.flakGun.fireVisual(m.x, m.y, m.z, m.dirX, m.dirY, m.dirZ);
                }
            } else {
                this.remoteFlakCooldown[i] = 0;
            }
        }
    }

    private handleFire(senderSlot: number, msg: FireMsg): void {
        if (senderSlot === session.localSlot) return;
        const localSub = this.localSubRef;
        if (!localSub || localSub.getTelemetry().depthState === 'DEEP') return;

        const distM = Math.hypot(msg.x - localSub.x, msg.z - localSub.z);
        if (distM > FIRE_PROXIMITY_RADIUS_M) return;

        const rIdx =
            senderSlot >= 0 && senderSlot < this.slotToRemoteIndex.length
                ? this.slotToRemoteIndex[senderSlot]
                : -1;
        const remote = rIdx >= 0 ? this.remotes[rIdx] : undefined;

        switch (msg.weapon) {
            case FIRE_WEAPON_TORPEDO:
                this.torpedoes?.launchVisual(msg.x, msg.y, msg.z, msg.azRad, msg.elOrParam);
                break;
            case FIRE_WEAPON_GUN88:
                this.deckGun?.fireVisual(msg.x, msg.y, msg.z, msg.azRad, msg.elOrParam);
                remote?.triggerGun88Fire();
                if (distM <= 1400) {
                    proceduralAudio.playCannonFire(true, distM);
                }
                break;
            case FIRE_WEAPON_FLAK_START:
                remote?.setFlakFiring(true);
                break;
            case FIRE_WEAPON_FLAK_STOP:
                remote?.setFlakFiring(false);
                break;
            case FIRE_WEAPON_CORVETTE_SHELL:
                if (!session.isHost && this.director) {
                    const cv = this.director.corvettes[msg.sourceIdx];
                    if (cv) {
                        cv.spawnVisualShell(msg.x, msg.y, msg.z, msg.azRad, msg.elOrParam);
                        if (distM <= 1400) {
                            proceduralAudio.playCannonFire(false, distM);
                        }
                    }
                }
                break;
            case FIRE_WEAPON_CATALINA_BOMB:
                if (!session.isHost && this.director) {
                    const cat = this.director.catalinas[msg.sourceIdx];
                    if (cat) {
                        cat.spawnVisualBomb(msg.x, msg.y, msg.z, msg.azRad, msg.elOrParam);
                    }
                }
                break;
            case FIRE_WEAPON_CATALINA_STRAFE:
                if (!session.isHost && this.director) {
                    const cat = this.director.catalinas[msg.sourceIdx];
                    if (cat) {
                        cat.spawnVisualStrafeBurst(msg.x, msg.y, msg.z, msg.azRad, msg.elOrParam);
                        if (distM <= 1400) {
                            proceduralAudio.playMachineGunBurst(distM);
                        }
                    }
                }
                break;
        }
    }

    private handlePlayerMeta(meta: PlayerMetaMsg): void {
        if (meta.slotId >= 0 && meta.slotId < this.slotCallsigns.length) {
            this.slotCallsigns[meta.slotId] = meta.connected ? meta.callsign : '';
        }
        if (meta.slotId === session.localSlot) return;
        let idx = this.slotToRemoteIndex[meta.slotId];
        if (!meta.connected) {
            if (meta.slotId >= 0 && meta.slotId < 5) {
                this.slotFlags[meta.slotId] = 0;
                this.ffPoints[meta.slotId] = 0;
                this.ffResetTimerSec[meta.slotId] = 0;
            }
            if (idx >= 0) {
                this.remotes[idx].setActive(false);
                this.hasPending[idx] = 0;
                this.remoteSinceLastStateSec[idx] = 0;
                this.slotToRemoteIndex[meta.slotId] = -1;
            }
            return;
        }
        if (idx < 0) {
            for (let i = 0; i < this.remotes.length; i++) {
                if (!this.remotes[i].active) {
                    idx = i;
                    break;
                }
            }
            if (idx < 0) return;
            this.slotToRemoteIndex[meta.slotId] = idx;
            this.remotes[idx].setActive(true);
        }
        const flags = meta.slotId === netSession.hostSlot ? meta.flags | SUB_FLAG_HOST : meta.flags;
        this.remotes[idx].applyMeta(meta.slotId, meta.callsign, meta.emblemId, flags);
    }

    private handleSubState(senderSlot: number, state: SubNetState): void {
        if (senderSlot === session.localSlot) return;
        const idx = this.slotToRemoteIndex[senderSlot];
        if (idx < 0) return;
        const dst = this.pendingStates[idx];
        dst.x = state.x;
        dst.z = state.z;
        dst.yCm = state.yCm;
        dst.headingRad = state.headingRad;
        dst.speedCmS = state.speedCmS;
        dst.rudderDeg = state.rudderDeg;
        dst.throttleIdx = state.throttleIdx;
        dst.depthState = state.depthState;
        dst.flags = state.flags;
        dst.hullPct = state.hullPct;
        dst.crewMask = state.crewMask;
        dst.flakAzRad = state.flakAzRad;
        dst.flakElDeg = state.flakElDeg;
        dst.gunAzRad = state.gunAzRad;
        dst.periscopeExt = state.periscopeExt;
        if (this.hasPending[idx] === 0) this.hasPending[idx] = 1;
        this.remoteSinceLastStateSec[idx] = 0;
        const hostAuthMask = SUB_FLAG_RENEGADE | SUB_FLAG_HUNTED;
        this.slotFlags[senderSlot] =
            (state.flags & ~hostAuthMask) | (this.slotFlags[senderSlot] & hostAuthMask);
    }

    private validateFriendlyFireHit(
        attackerSlot: number,
        victimSlot: number,
        weapon: number,
        projectileId: number,
        hitX: number,
        hitZ: number
    ): void {
        if (
            attackerSlot === victimSlot ||
            victimSlot < 0 ||
            victimSlot >= 5 ||
            attackerSlot < 0 ||
            attackerSlot >= 5
        ) {
            return;
        }
        // Dedupe por (attackerSlot, projectileId) (ring buffer fixo Zero-GC)
        const projKey = ((attackerSlot & 0xff) << 16) | (projectileId & 0xffff);
        for (let i = 0; i < this.recentProjIds.length; i++) {
            if (this.recentProjIds[i] === projKey && projectileId !== 0) return;
        }
        this.recentProjIds[this.recentProjHead] = projKey;
        this.recentProjHead = (this.recentProjHead + 1) & 15;

        const victimFlags = this.slotFlags[victimSlot];
        if ((victimFlags & SUB_FLAG_SPAWN_PROTECTED) !== 0) return;

        const rIdx = this.slotToRemoteIndex[victimSlot];
        const maxDist = Math.max(
            FF_SUB_HIT_RADIUS_M,
            13.5 * ENTITY_SCALE_CONFIG.submarine.x +
                9.0 +
                BALANCE_CONFIG.multiplayer.friendlyFire.hitToleranceExtraM
        );
        if (rIdx >= 0 && this.remotes[rIdx].active) {
            const sub = this.remotes[rIdx];
            if (Math.hypot(sub.x - hitX, sub.z - hitZ) > maxDist) return;
        } else if (victimSlot === session.localSlot && this.localSubRef) {
            if (Math.hypot(this.localSubRef.x - hitX, this.localSubRef.z - hitZ) > maxDist) return;
        } else {
            return;
        }

        // Confirma o impacto na vítima usando o pipeline de dano compartilhado do SP
        this.handleStateEvent(EVT_SUB_DAMAGE, victimSlot, attackerSlot, weapon, hitX, hitZ);
        netSession.sendStateEvent(EVT_SUB_DAMAGE, victimSlot, attackerSlot, weapon, hitX, hitZ);

        // Não aplica penalidade de friendly fire contra alvo já renegado
        if ((victimFlags & SUB_FLAG_RENEGADE) !== 0) return;

        const ffCfg = BALANCE_CONFIG.multiplayer.friendlyFire;
        this.ffPoints[attackerSlot] = Math.min(255, this.ffPoints[attackerSlot] + 1);
        this.ffResetTimerSec[attackerSlot] = 0;
        const pts = this.ffPoints[attackerSlot];

        this.handleStateEvent(EVT_FF_WARNING, attackerSlot, victimSlot, pts, hitX, hitZ);
        netSession.sendStateEvent(EVT_FF_WARNING, attackerSlot, victimSlot, pts, hitX, hitZ);

        if (pts >= ffCfg.renegadeThreshold && (this.slotFlags[attackerSlot] & SUB_FLAG_RENEGADE) === 0) {
            this.handleStateEvent(EVT_RENEGADE_ON, attackerSlot, 0, pts, hitX, hitZ);
            netSession.sendStateEvent(EVT_RENEGADE_ON, attackerSlot, 0, pts, hitX, hitZ);
        }
        if (pts >= ffCfg.huntedThreshold && (this.slotFlags[attackerSlot] & SUB_FLAG_HUNTED) === 0) {
            this.handleStateEvent(EVT_HUNT_ON, attackerSlot, 0, pts, hitX, hitZ);
            netSession.sendStateEvent(EVT_HUNT_ON, attackerSlot, 0, pts, hitX, hitZ);
        }
    }

    private validateAiHit(
        attackerSlot: number,
        kind: number,
        targetIdx: number,
        weapon: number,
        projectileId: number,
        hitX: number,
        hitZ: number
    ): void {
        const dir = this.director;
        if (!dir || attackerSlot < 0 || attackerSlot >= 5) return;
        const projKey = ((attackerSlot & 0xff) << 16) | (projectileId & 0xffff);
        for (let i = 0; i < this.recentProjIds.length; i++) {
            if (this.recentProjIds[i] === projKey && projectileId !== 0) return;
        }
        this.recentProjIds[this.recentProjHead] = projKey;
        this.recentProjHead = (this.recentProjHead + 1) & 15;

        if (kind === HIT_KIND_FREIGHTER) {
            const f = dir.freighters[targetIdx];
            if (!f || !f.isAlive || Math.hypot(f.x - hitX, f.z - hitZ) > AI_HIT_VALIDATE_SHIP_RADIUS_M) return;
            const res = f.applyNetDamage(weapon, hitX, hitZ);
            if (res.sunkNow) {
                dir.syncPlayerSunkFreighters();
                this.handleStateEvent(EVT_SHIP_SUNK, attackerSlot, targetIdx, weapon, hitX, hitZ);
                netSession.sendStateEvent(EVT_SHIP_SUNK, attackerSlot, targetIdx, weapon, hitX, hitZ);
            }
        } else if (kind === HIT_KIND_CORVETTE) {
            const cv = dir.corvettes[targetIdx];
            if (!cv || !cv.isAlive || Math.hypot(cv.x - hitX, cv.z - hitZ) > AI_HIT_VALIDATE_SHIP_RADIUS_M) return;
            const res = cv.applyNetDamage(weapon, hitX, hitZ);
            if (res.sunkNow) {
                dir.syncPlayerSunkFreighters();
                this.handleStateEvent(EVT_CORVETTE_SUNK, attackerSlot, targetIdx, weapon, hitX, hitZ);
                netSession.sendStateEvent(EVT_CORVETTE_SUNK, attackerSlot, targetIdx, weapon, hitX, hitZ);
            }
        } else if (kind === HIT_KIND_CATALINA) {
            const cat = dir.catalinas[targetIdx];
            if (!cat || !cat.isInScene || Math.hypot(cat.x - hitX, cat.z - hitZ) > AI_HIT_VALIDATE_CATALINA_RADIUS_M) return;
            const res = cat.applyNetFlakHit(hitX, hitZ);
            if (res === 'shotDown') {
                dir.notifyCatalinaShotDown(targetIdx);
                this.handleStateEvent(EVT_CATALINA_DOWN, attackerSlot, targetIdx, weapon, hitX, hitZ);
                netSession.sendStateEvent(EVT_CATALINA_DOWN, attackerSlot, targetIdx, weapon, hitX, hitZ);
            }
        }
    }

    private handleStateEvent(
        eventCode: number,
        a: number,
        b: number,
        c = 0,
        x = 0,
        z = 0
    ): void {
        if (
            eventCode === EVT_SHIP_SUNK ||
            eventCode === EVT_CORVETTE_SUNK ||
            eventCode === EVT_CATALINA_DOWN
        ) {
            if (!session.isHost && this.director) {
                if (eventCode === EVT_SHIP_SUNK) {
                    this.director.freighters[b]?.triggerReplicaSinking(x, z);
                } else if (eventCode === EVT_CORVETTE_SUNK) {
                    this.director.corvettes[b]?.triggerReplicaSinking(x, z);
                } else {
                    this.director.catalinas[b]?.triggerReplicaCrash();
                }
            }
            if (a === session.localSlot && this.localSubRef && this.combatBridge) {
                if (eventCode === EVT_CATALINA_DOWN) {
                    this.combatBridge.handleCatalinaShotDown(this.localSubRef, x, z);
                } else {
                    const ship =
                        eventCode === EVT_SHIP_SUNK
                            ? this.director?.freighters[b]
                            : this.director?.corvettes[b];
                    const buf = this.sunkHitBuf;
                    buf.hit = true;
                    buf.sunkNow = true;
                    buf.remainingHp = 0;
                    buf.shipName = ship?.name ?? '';
                    buf.tonnage =
                        ship?.tonnage ?? (eventCode === EVT_CORVETTE_SUNK ? 1450 : 5000);
                    this.combatBridge.handleShipHit(
                        this.localSubRef,
                        buf,
                        c === 0 ? 'TORPEDO' : '88MM',
                        x,
                        z
                    );
                }
            } else if (this.localSubRef) {
                proceduralAudio.playExplosion(
                    1.1,
                    Math.hypot(x - this.localSubRef.x, z - this.localSubRef.z)
                );
            }
            return;
        }
        if (eventCode === EVT_SUB_DAMAGE) {
            if (a === session.localSlot && this.localSubRef && this.combatBridge) {
                if (c === DMG_WEAPON_CORVETTE_SHELL) {
                    this.combatBridge.handleCorvetteShellImpact(this.localSubRef, x, z);
                } else if (c === DMG_WEAPON_CATALINA_BOMB) {
                    this.combatBridge.handleAerialBombDetonated(this.localSubRef, x, z);
                } else if (c === DMG_WEAPON_CATALINA_STRAFE) {
                    this.combatBridge.inflictExposedCrewCasualty(this.localSubRef, x, z);
                } else {
                    const attacker = this.slotCallsigns[b] || `P${b + 1}`;
                    this.combatBridge.handleSubmarineWeaponHit(this.localSubRef, c, x, z, attacker);
                }
            }
            return;
        }
        if (eventCode === EVT_PLAYER_RESPAWN) {
            if (a >= 0 && a < 5) {
                this.slotFlags[a] &= ~(SUB_FLAG_RENEGADE | SUB_FLAG_HUNTED);
                this.ffPoints[a] = Math.min(
                    this.ffPoints[a],
                    BALANCE_CONFIG.multiplayer.friendlyFire.rehabilitatedPoints
                );
                this.ffResetTimerSec[a] = 0;
            }
            return;
        }
        if (eventCode === EVT_FF_WARNING) {
            const attacker = this.slotCallsigns[a] || `P${a + 1}`;
            const victim = this.slotCallsigns[b] || `P${b + 1}`;
            this.onCombatMessage?.({
                title: `FRIENDLY FIRE: ${attacker} hit ${victim}`,
                color: CREW_DIALOGUE_COLORS.critical
            });
            if (a === session.localSlot) {
                this.logbook?.recordFriendlyFire(
                    BALANCE_CONFIG.multiplayer.friendlyFire.penaltyGrtPerHit,
                    victim
                );
            }
        } else if (eventCode === EVT_RENEGADE_ON) {
            if (a >= 0 && a < 5) this.slotFlags[a] |= SUB_FLAG_RENEGADE;
            const name = this.slotCallsigns[a] || `P${a + 1}`;
            if (a === session.localSlot && this.director) {
                this.director.localIsRenegade = true;
            }
            this.onCombatMessage?.({
                title: `RENEGADE: ${name} — LORIENT DOCK DENIED`,
                color: CREW_DIALOGUE_COLORS.critical
            });
        } else if (eventCode === EVT_HUNT_ON) {
            if (a >= 0 && a < 5) this.slotFlags[a] |= SUB_FLAG_HUNTED;
            const name = this.slotCallsigns[a] || `P${a + 1}`;
            this.onCombatMessage?.({
                title: `HUNTED: KRIEGSMARINE PURSUING ${name}`,
                color: CREW_DIALOGUE_COLORS.critical
            });
        }
    }
}
