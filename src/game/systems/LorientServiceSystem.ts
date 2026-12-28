import { BALANCE_CONFIG } from '../config/balanceConfig';
import {
    CREW_DIALOGUE_COLORS,
    getCrewDialogue
} from '../config/crewDialogueConfig';
import { clamp } from '../core/MathUtil';
import type { IAudioSink } from '../core/IAudioSink';
import type { NorthAtlanticMap3D } from '../entities/NorthAtlanticMap3D';
import type { Submarine3D } from '../entities/Submarine3D';
import type {
    CombatMessage,
    LorientBaseStatus,
    SubmarineTelemetry3D
} from '../GameTypes';

/**
 * Gerencia o anel de doca, progresso de reparo/reabastecimento e telemetria
 * da base de Lorient (Bunkers Keroman). Extraído de `AtlanticEncounterDirector`
 * para preparar o bloqueio por status `RENEGADE` no multiplayer.
 */
export class LorientServiceSystem {
    private readonly atlanticMap: NorthAtlanticMap3D;
    private readonly audio: IAudioSink;
    private readonly onCombatMessage: (msg: CombatMessage) => void;
    private readonly onResupplyComplete?: () => void;

    private resupplyActive = false;
    private resupplyElapsedSec = 0;
    private resupplyCompletedLatch = false;

    private readonly statusBuffer: LorientBaseStatus = {
        bearingDeg: 0,
        distanceM: 0,
        inSafeZone: false,
        inDockRing: false,
        resupplyActive: false,
        resupplyProgress: 0,
        needsResupply: false
    };

    constructor(
        atlanticMap: NorthAtlanticMap3D,
        audio: IAudioSink,
        onCombatMessage: (msg: CombatMessage) => void,
        onResupplyComplete?: () => void
    ) {
        this.atlanticMap = atlanticMap;
        this.audio = audio;
        this.onCombatMessage = onCombatMessage;
        this.onResupplyComplete = onResupplyComplete;
    }

    public isResupplyActive(): boolean {
        return this.resupplyActive;
    }

    public buildStatus(submarine: Submarine3D, isRenegade = false): LorientBaseStatus {
        const dist = this.atlanticMap.getDistanceToLorient(submarine.x, submarine.z);
        const brg = this.atlanticMap.getBearingToLorientDeg(submarine.x, submarine.z);
        const inSafe =
            !isRenegade &&
            this.atlanticMap.isInsideLorientSafeZone(submarine.x, submarine.z);
        const inDock = this.atlanticMap.isInsideLorientDock(
            submarine.x,
            submarine.z
        );
        const prog =
            !isRenegade && this.resupplyActive
                ? clamp(
                      this.resupplyElapsedSec / BALANCE_CONFIG.lorient.resupplyDurationSec,
                      0,
                      1
                  )
                : 0;

        const out = this.statusBuffer;
        out.bearingDeg = brg;
        out.distanceM = dist;
        out.inSafeZone = inSafe;
        out.inDockRing = inDock;
        out.resupplyActive = !isRenegade && this.resupplyActive;
        out.resupplyProgress = prog;
        out.needsResupply = !isRenegade && submarine.needsLorientResupply();
        return out;
    }

    public update(
        dt: number,
        submarine: Submarine3D,
        subTel: SubmarineTelemetry3D,
        isRenegade = false
    ): void {
        if (isRenegade) {
            this.resupplyActive = false;
            this.resupplyElapsedSec = 0;
            return;
        }
        const inDock = this.atlanticMap.isInsideLorientDock(submarine.x, submarine.z);
        if (!inDock) {
            this.resupplyActive = false;
            this.resupplyElapsedSec = 0;
            this.resupplyCompletedLatch = false;
            return;
        }

        const slowOrStoppedOnSurface =
            subTel.depthState === 'SURFACE' &&
            (subTel.throttleStage === 'STOPP' || subTel.throttleStage === 'KF');
        const needsWork = submarine.needsLorientResupply();
        if (this.resupplyCompletedLatch && needsWork) {
            this.resupplyCompletedLatch = false;
        }

        if (!slowOrStoppedOnSurface) {
            this.resupplyActive = false;
            this.resupplyElapsedSec = 0;
            return;
        }

        if (!this.resupplyActive && needsWork && !this.resupplyCompletedLatch) {
            this.resupplyActive = true;
            this.resupplyElapsedSec = 0;
            this.onCombatMessage({
                title: getCrewDialogue('lorientResupplying'),
                color: CREW_DIALOGUE_COLORS.acoustic
            });
        }

        if (this.resupplyActive) {
            this.resupplyElapsedSec += dt;
            if (this.resupplyElapsedSec >= BALANCE_CONFIG.lorient.resupplyDurationSec) {
                this.resupplyActive = false;
                this.resupplyElapsedSec = BALANCE_CONFIG.lorient.resupplyDurationSec;
                this.resupplyCompletedLatch = true;
                this.onResupplyComplete?.();
                submarine.completeLorientResupply();
                this.audio.playResupplyComplete();
                this.onCombatMessage({
                    title: getCrewDialogue('lorientResupplyComplete'),
                    color: CREW_DIALOGUE_COLORS.success
                });
            }
        }
    }
}
