import { BALANCE_CONFIG } from '../config/balanceConfig';
import { linear } from '../core/MathUtil';
import { Node3D } from '../engine3d/ArcadeWorld3D';
import { DepthState } from '../GameTypes';
import {
    CREW_ANIM_MANNED,
    CREW_ANIM_MANNING,
    CREW_ANIM_RETRACTING,
    CREW_ANIM_SUBMERGED
} from '../net/protocol';

interface ProxyMember {
    root: Node3D;
    torso: Node3D;
    homeParent: Node3D;
    stationX: number;
    stationY: number;
    stationZ: number;
    kind: 'lookout' | 'gun88' | 'flak20';
    staggerIdx: number;
}

const MAX_CREW_DRAW_DIST_M = 300;
const HATCH_Z = -0.3;

/**
 * Proxy visual leve (Zero-GC) da tripulação externa (2+2+2) para U-Boots remotos.
 * Sem lógica de combate, sem baixas locais e com culling rígido em `<= 300 m` / `DEEP`.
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
            readonly [Node3D, number, number, number, number, 'lookout' | 'gun88' | 'flak20', number]
        > = [
            [hullTiltNode, -0.55, 4.32, -0.45, 0x3b4d5c, 'lookout', 0],
            [hullTiltNode, 0.55, 4.32, 0.35, 0x3b4d5c, 'lookout', 1],
            [gunGroup, -0.9, 0.03, 0.0, 0x4b5c49, 'gun88', 2],
            [gunGroup, 0.9, 0.03, 0.4, 0x4b5c49, 'gun88', 3],
            [flakMountGroup, -0.52, -0.2, -0.32, 0x46525c, 'flak20', 4],
            [flakMountGroup, 0.56, -0.2, 0.42, 0x46525c, 'flak20', 5]
        ];

        for (let i = 0; i < defs.length; i++) {
            const [homeParent, x, y, z, col, kind, staggerIdx] = defs[i];
            const root = new Node3D(null).setPosition(x, y, z);
            root.maxDrawDist = MAX_CREW_DRAW_DIST_M;
            const torso = new Node3D('viic-unit-box', col)
                .setPosition(0, 0.85, 0)
                .setScale(0.42, 0.9, 0.28);
            const head = new Node3D('viic-unit-box', 0xe2c4a8)
                .setPosition(0, 1.48, 0)
                .setScale(0.28, 0.28, 0.28);
            root.add([torso, head]);
            homeParent.add(root);
            this.members.push({
                root,
                torso,
                homeParent,
                stationX: x,
                stationY: y,
                stationZ: z,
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

            if (m.kind === 'gun88') {
                m.torso.rotationX = i === 3 ? gunReloadPulse : 0;
            } else if (m.kind === 'flak20') {
                m.torso.rotationX = flakRecoil;
            } else {
                m.torso.rotationX = 0;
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
            m.torso.rotationX = 0.18 * Math.sin(u * Math.PI);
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
                    m.torso.rotationX = 0;
                }
            }
        }
    }
}
