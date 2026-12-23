import type { Submarine3D } from '../entities/Submarine3D';
import type { DepthState, SubmarineTelemetry3D } from '../GameTypes';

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

    public setSlotInactive(slotId: number): void {
        if (slotId >= 0 && slotId < PlayerAnchorRegistry.MAX_PLAYERS) {
            this.anchors[slotId].alive = false;
        }
    }

    public getNearestAlive(x: number, z: number): SubmarineAnchor | null {
        let best: SubmarineAnchor | null = null;
        let bestDistSq = Infinity;
        for (let i = 0; i < this.anchors.length; i++) {
            const a = this.anchors[i];
            if (!a.alive) continue;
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
}
