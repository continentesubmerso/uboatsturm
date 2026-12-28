import { BALANCE_CONFIG } from '../config/balanceConfig';
import { linear } from '../core/MathUtil';
import { Node3D } from '../engine3d/ArcadeWorld3D';
import { CrewStationId, CrewStationStatus, DepthState } from '../GameTypes';
import {
    CREW_ANIM_MANNED,
    CREW_ANIM_MANNING,
    CREW_ANIM_RETRACTING,
    CREW_ANIM_SUBMERGED
} from '../net/protocol';
import { buildDeckCrewRig, CREW_SCALE } from './DeckCrewSystem';

type CrewRole = CrewStationStatus['role'];

interface ProxyMember {
    root: Node3D;
    upperBody: Node3D;
    homeParent: Node3D;
    stationX: number;
    stationY: number;
    stationZ: number;
    stationYaw: number;
    homeScale: number;
    kind: 'lookout' | 'gun88' | 'flak20';
    staggerIdx: number;
}

const MAX_CREW_DRAW_DIST_M = 300;
const HATCH_Z = -0.3;
const DECK_GUN_MODEL_SCALE = 1.15;

/**
 * Proxy visual leve (Zero-GC) da tripulação externa (2+2+2) para U-Boots remotos.
 * Reutiliza `buildDeckCrewRig` de `DeckCrewSystem` com culling rígido em `<= 300 m` / `DEEP`.
 */
export class DeckCrewVisualProxy {
    private readonly members: ProxyMember[] = [];
    private readonly hullTiltNode: Node3D;
    private readonly flakMuzzleFlashNode: Node3D;

    private lastAnimState = CREW_ANIM_MANNED;
    private lastDepthState: DepthState = 'SURFACE';
    private transitionTimer = 0;
    private transitioning = false;
    private retracting = false;

    private gunReloadTimer = 0;
    private flakFiring = false;
    private animPhase = 0;
    private allHidden = false;

    constructor(
        hullTiltNode: Node3D,
        gunGroup: Node3D,
        flakMountGroup: Node3D,
        flakMuzzleFlashNode: Node3D
    ) {
        this.hullTiltNode = hullTiltNode;
        this.flakMuzzleFlashNode = flakMuzzleFlashNode;

        const defs: ReadonlyArray<
            readonly [
                CrewStationId,
                CrewRole,
                number,
                Node3D,
                number,
                number,
                number,
                number,
                number,
                number,
                'lookout' | 'gun88' | 'flak20',
                number
            ]
        > = [
            ['lookout_port', 'lookout', 0, hullTiltNode, -0.55, 4.32, -0.45, 0.35, CREW_SCALE, 2.15, 'lookout', 0],
            ['lookout_starboard', 'lookout', 1, hullTiltNode, 0.55, 4.32, 0.35, -2.35, CREW_SCALE, 2.15, 'lookout', 1],
            ['gunner_pointer', 'gunner', 0, gunGroup, -0.68, 0, 0.16, -0.58, CREW_SCALE / DECK_GUN_MODEL_SCALE, 1.38, 'gun88', 2],
            ['gunner_loader', 'gunner', 1, gunGroup, 0.28, 0, 0.94, 0.22, CREW_SCALE / DECK_GUN_MODEL_SCALE, 1.32, 'gun88', 3],
            ['flak_gunner', 'flak', 0, flakMountGroup, -0.06, -0.36, -0.88, Math.PI, CREW_SCALE, 1.42, 'flak20', 4],
            ['flak_loader', 'flak', 1, flakMountGroup, 0.78, -0.36, -0.35, 2.0, CREW_SCALE, 1.42, 'flak20', 5]
        ];

        for (let i = 0; i < defs.length; i++) {
            const [id, role, roleIndex, homeParent, x, y, z, yaw, homeScale, armRotX, kind, staggerIdx] = defs[i];
            const rig = buildDeckCrewRig(id, role, roleIndex, MAX_CREW_DRAW_DIST_M, false);
            rig.root.setPosition(x, y, z);
            rig.root.rotationY = yaw;
            rig.root.setScale(homeScale);
            rig.leftArm.rotationX = armRotX;
            rig.rightArm.rotationX = armRotX;
            homeParent.add(rig.root);
            this.members.push({
                root: rig.root,
                upperBody: rig.upperBody,
                homeParent,
                stationX: x,
                stationY: y,
                stationZ: z,
                stationYaw: yaw,
                homeScale,
                kind,
                staggerIdx
            });
        }
    }

    public triggerGun88Reload(): void {
        this.gunReloadTimer = 1.8;
    }

    public setFlakFiring(firing: boolean): void {
        this.flakFiring = firing;
        if (!firing) {
            this.flakMuzzleFlashNode.visible = false;
        }
    }

    public update(
        dt: number,
        distToLocalSubM: number,
        localIsDeep: boolean,
        aliveMask: number,
        crewAnimState: number,
        depthState: DepthState
    ): void {
        const shouldHide =
            localIsDeep ||
            distToLocalSubM > MAX_CREW_DRAW_DIST_M ||
            (crewAnimState === CREW_ANIM_SUBMERGED && depthState !== 'SURFACE');

        if (shouldHide) {
            if (!this.allHidden) {
                for (let i = 0; i < this.members.length; i++) {
                    this.members[i].root.visible = false;
                }
                this.flakMuzzleFlashNode.visible = false;
                this.allHidden = true;
            }
            this.lastAnimState = crewAnimState;
            this.lastDepthState = depthState;
            return;
        }
        this.allHidden = false;

        // Detecta início de transição pela escotilha
        if (crewAnimState !== this.lastAnimState || depthState !== this.lastDepthState) {
            if (
                crewAnimState === CREW_ANIM_RETRACTING ||
                (depthState !== 'SURFACE' && this.lastDepthState === 'SURFACE')
            ) {
                this.startTransition(true);
            } else if (
                crewAnimState === CREW_ANIM_MANNING ||
                (depthState === 'SURFACE' && this.lastDepthState !== 'SURFACE')
            ) {
                this.startTransition(false);
            }
            this.lastAnimState = crewAnimState;
            this.lastDepthState = depthState;
        }

        if (this.transitioning) {
            this.updateTransition(dt, aliveMask);
            return;
        }

        if (crewAnimState === CREW_ANIM_SUBMERGED) {
            for (let i = 0; i < this.members.length; i++) {
                this.members[i].root.visible = false;
            }
            this.flakMuzzleFlashNode.visible = false;
            return;
        }

        this.animPhase += dt;
        if (this.gunReloadTimer > 0) {
            this.gunReloadTimer = Math.max(0, this.gunReloadTimer - dt);
        }

        if (this.flakFiring) {
            this.flakMuzzleFlashNode.visible = Math.floor(this.animPhase * 22) % 2 === 0;
        } else {
            this.flakMuzzleFlashNode.visible = false;
        }

        const gunReloadPulse = this.gunReloadTimer > 0 ? Math.sin(this.gunReloadTimer * 7.5) * 0.24 : 0;
        const flakRecoil = this.flakFiring ? Math.sin(this.animPhase * 34) * 0.08 : 0;

        for (let i = 0; i < this.members.length; i++) {
            const m = this.members[i];
            const alive = (aliveMask & (1 << i)) !== 0;
            m.root.visible = alive;
            if (!alive) continue;

            if (m.root.parent !== m.homeParent) {
                m.homeParent.add(m.root);
            }
            m.root.setPosition(m.stationX, m.stationY, m.stationZ);
            m.root.rotationY = m.stationYaw;
            m.root.setScale(m.homeScale);

            if (m.kind === 'gun88') {
                m.upperBody.rotationX = i === 3 ? gunReloadPulse : 0;
            } else if (m.kind === 'flak20') {
                m.upperBody.rotationX = flakRecoil;
            } else {
                m.upperBody.rotationX = 0;
            }
        }
    }

    private startTransition(retracting: boolean): void {
        this.transitioning = true;
        this.retracting = retracting;
        this.transitionTimer = 0;
        for (let i = 0; i < this.members.length; i++) {
            const m = this.members[i];
            if (m.root.parent !== this.hullTiltNode) {
                this.hullTiltNode.add(m.root);
            }
            m.root.setScale(CREW_SCALE);
        }
    }

    private updateTransition(dt: number, aliveMask: number): void {
        const cfg = BALANCE_CONFIG.crew.hatchTransition.normal;
        this.transitionTimer += dt;
        let allDone = true;

        for (let i = 0; i < this.members.length; i++) {
            const m = this.members[i];
            const alive = (aliveMask & (1 << i)) !== 0;
            if (!alive) {
                m.root.visible = false;
                continue;
            }
            const delay = m.staggerIdx * cfg.staggerSec;
            const raw = (this.transitionTimer - delay) / cfg.durationSec;
            if (raw < 1) allDone = false;

            const t = Math.max(0, Math.min(1, raw));
            const u = this.retracting ? t : 1 - t;
            const startY = m.kind === 'lookout' ? 4.32 : m.kind === 'gun88' ? 1.55 : 3.22;
            const startZ = m.kind === 'lookout' ? m.stationZ : m.kind === 'gun88' ? -10.6 : 5.8;

            m.root.visible = this.retracting ? t < 1 : t > 0;
            m.root.setPosition(
                linear(m.stationX, 0, u),
                u < 0.6 ? linear(startY, 4.45, u / 0.6) : linear(4.45, 3.35, (u - 0.6) / 0.4),
                linear(startZ, HATCH_Z, u)
            );
            m.upperBody.rotationX = 0.18 * Math.sin(u * Math.PI);
        }

        if (allDone) {
            this.transitioning = false;
            if (!this.retracting) {
                for (let i = 0; i < this.members.length; i++) {
                    const m = this.members[i];
                    if (m.root.parent !== m.homeParent) {
                        m.homeParent.add(m.root);
                    }
                    m.root.setPosition(m.stationX, m.stationY, m.stationZ);
                    m.root.rotationY = m.stationYaw;
                    m.root.setScale(m.homeScale);
                    m.upperBody.rotationX = 0;
                }
            }
        }
    }
}
