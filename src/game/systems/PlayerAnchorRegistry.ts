import type { RemoteSubmarine3D } from '../entities/RemoteSubmarine3D';
import type { Submarine3D } from '../entities/Submarine3D';
import {
    SUB_FLAG_HUNTED,
    SUB_FLAG_SPAWN_PROTECTED,
    type DepthState,
    type SubmarineTelemetry3D
} from '../GameTypes';

/**
 * Representação leve de um jogador (local ou remoto) consumida pela IA
 * (`AtlanticEncounterDirector`), sensores e serviço de Lorient.
 */
export interface SubmarineAnchor {
    slotId: number;
    alive: boolean;
    x: number;
    y: number;
    z: number;
    headingRad: number;
    vx: number;
    vz: number;
    depthState: DepthState;
    depthM: number;
    lookoutRangeMult: number;
    exposedCrewCount: number;
    periscopeWakeVis: boolean;
    periscopeExtension: number;
    flags: number;
}

/**
 * Registro fixo e Zero-GC de até 5 âncoras de jogadores.
 * No Singleplayer, apenas o slot 0 é mantido ativo e sincronizado com o U-Boot local.
 */
export class PlayerAnchorRegistry {
    public static readonly MAX_PLAYERS = 5;
    public readonly anchors: SubmarineAnchor[];

    constructor() {
        this.anchors = [];
        for (let i = 0; i < PlayerAnchorRegistry.MAX_PLAYERS; i++) {
            this.anchors.push({
                slotId: i,
                alive: false,
                x: 0,
                y: 0,
                z: 0,
                headingRad: 0,
                vx: 0,
                vz: 0,
                depthState: 'SURFACE',
                depthM: 0,
                lookoutRangeMult: 1,
                exposedCrewCount: 0,
                periscopeWakeVis: false,
                periscopeExtension: 0,
                flags: 0
            });
        }
    }

    public syncFromSubmarine(
        slotId: number,
        sub: Submarine3D,
        subTel: SubmarineTelemetry3D,
        flags = 0
    ): SubmarineAnchor {
        const a = this.anchors[slotId];
        const vel = sub.getVelocityXZ();
        a.slotId = slotId;
        a.alive = !subTel.damage.isSinkingByFlooding;
        a.x = sub.x;
        a.y = sub.y;
        a.z = sub.z;
        a.headingRad = sub.headingRad;
        a.vx = vel.vx;
        a.vz = vel.vz;
        a.depthState = subTel.depthState;
        a.depthM = subTel.depthM;
        a.lookoutRangeMult = sub.getLookoutRangeMultiplier();
        a.exposedCrewCount = sub.getExposedCrewCount();
        a.periscopeWakeVis = subTel.periscopeWakeVis;
        a.periscopeExtension = subTel.periscopeExtension;
        a.flags = flags;
        return a;
    }

    public syncFromRemote(slotId: number, remote: RemoteSubmarine3D): SubmarineAnchor | null {
        if (slotId < 0 || slotId >= PlayerAnchorRegistry.MAX_PLAYERS) return null;
        const a = this.anchors[slotId];
        a.slotId = slotId;
        a.alive = remote.active && remote.hullPct > 0;
        if (!a.alive) return a;
        a.x = remote.x;
        a.y = remote.y;
        a.z = remote.z;
        a.headingRad = remote.headingRad;
        a.vx = Math.sin(remote.headingRad) * remote.speedMps;
        a.vz = -Math.cos(remote.headingRad) * remote.speedMps;
        a.depthState = remote.depthState;
        a.depthM = remote.depthState === 'DEEP' ? 50 : remote.depthState === 'PERISCOPE' ? 15 : 0;
        a.lookoutRangeMult = 1;
        a.exposedCrewCount = 4;
        a.periscopeWakeVis = remote.depthState === 'PERISCOPE';
        a.periscopeExtension = remote.depthState === 'PERISCOPE' ? 1 : 0;
        a.flags = remote.flags;
        return a;
    }

    public setSlotInactive(slotId: number): void {
        if (slotId >= 0 && slotId < PlayerAnchorRegistry.MAX_PLAYERS) {
            this.anchors[slotId].alive = false;
        }
    }

    public getNearestAlive(
        x: number,
        z: number,
        requireSurface = false,
        ignoreSpawnProtected = false
    ): SubmarineAnchor | null {
        let best: SubmarineAnchor | null = null;
        let bestDistSq = Infinity;
        for (let i = 0; i < this.anchors.length; i++) {
            const a = this.anchors[i];
            if (!a.alive) continue;
            if (requireSurface && a.depthState !== 'SURFACE') continue;
            if (ignoreSpawnProtected && (a.flags & SUB_FLAG_SPAWN_PROTECTED) !== 0) continue;
            const dx = a.x - x;
            const dz = a.z - z;
            const dSq = dx * dx + dz * dz;
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                best = a;
            }
        }
        return best;
    }

    public getMinDistToAnyAlive(x: number, z: number): number {
        let bestDistSq = Infinity;
        for (let i = 0; i < this.anchors.length; i++) {
            const a = this.anchors[i];
            if (!a.alive) continue;
            const dx = a.x - x;
            const dz = a.z - z;
            const dSq = dx * dx + dz * dz;
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
            }
        }
        return bestDistSq === Infinity ? Infinity : Math.sqrt(bestDistSq);
    }

    public hasAnyHunted(): boolean {
        for (let i = 0; i < this.anchors.length; i++) {
            const a = this.anchors[i];
            if (a.alive && (a.flags & SUB_FLAG_HUNTED) !== 0) return true;
        }
        return false;
    }
}
