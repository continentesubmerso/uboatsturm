import {
    CREW_DIALOGUE_COLORS,
    getCrewDialogue
} from '../config/crewDialogueConfig';
import type {
    CombatStatus,
    DepthState,
    SubmarineTelemetry3D
} from '../GameTypes';
import type { StatusPanels } from './StatusPanels';

/**
 * Roteador de falas contínuas da tripulação (limites de patrulha, periscópio,
 * TDC, contatos de hidrofone e aproximação/doca de Lorient).
 * Extraído de `HudScene` para facilitar a adição de falas de multiplayer
 * (friendly-fire, migração de host e entrada/saída de jogadores).
 */
export class CrewDialogueRouter {
    private readonly statusPanels: StatusPanels;

    private readonly hydrophoneContactIds: string[] = new Array(6).fill('');
    private readonly hydrophoneContactSeen: boolean[] = new Array(6).fill(false);
    private readonly hydrophoneApproachAnnounced: boolean[] = new Array(6).fill(false);
    private lastPatrolBoundaryWarning = false;
    private lastPeriscopeRising = false;
    private lastPeriscopeWake = false;
    private lastTdcLocked = false;
    private lastLorientApproach = true;
    private lastLorientDockPrompt = false;

    constructor(statusPanels: StatusPanels) {
        this.statusPanels = statusPanels;
    }

    public update(
        depthState: DepthState,
        periscopeExtension: number,
        throttleStage: SubmarineTelemetry3D['throttleStage'],
        cs: CombatStatus
    ): void {
        if (cs.patrolBoundaryWarning && !this.lastPatrolBoundaryWarning) {
            this.statusPanels.pushCrewMessage(
                getCrewDialogue('patrolBoundary'),
                CREW_DIALOGUE_COLORS.warning
            );
        }
        this.lastPatrolBoundaryWarning = cs.patrolBoundaryWarning;

        const periscopeRising = depthState === 'PERISCOPE' && periscopeExtension < 0.65;
        if (periscopeRising && !this.lastPeriscopeRising) {
            this.statusPanels.pushCrewMessage(
                getCrewDialogue('periscopeRising'),
                CREW_DIALOGUE_COLORS.acoustic
            );
        }
        this.lastPeriscopeRising = periscopeRising;

        const wakeVisible = depthState === 'PERISCOPE' && cs.tdc.wakeVisible;
        if (wakeVisible && !this.lastPeriscopeWake) {
            this.statusPanels.pushCrewMessage(
                getCrewDialogue('periscopeWake'),
                CREW_DIALOGUE_COLORS.warning
            );
        }
        this.lastPeriscopeWake = wakeVisible;

        const tdcLocked = cs.tdc.active && cs.tdc.isLocked;
        if (tdcLocked && !this.lastTdcLocked) {
            this.statusPanels.pushCrewMessage(
                getCrewDialogue('tdcLocked'),
                CREW_DIALOGUE_COLORS.success
            );
        }
        this.lastTdcLocked = tdcLocked;

        for (let i = 0; i < this.hydrophoneContactSeen.length; i++) {
            this.hydrophoneContactSeen[i] = false;
        }
        for (let i = 0; i < cs.hydrophone.contacts.length; i++) {
            const contact = cs.hydrophone.contacts[i];
            let slot = -1;
            for (let j = 0; j < this.hydrophoneContactIds.length; j++) {
                if (this.hydrophoneContactIds[j] === contact.id) {
                    slot = j;
                    break;
                }
                if (slot < 0 && this.hydrophoneContactIds[j].length === 0) slot = j;
            }
            if (slot < 0) continue;

            const isNew = this.hydrophoneContactIds[slot] !== contact.id;
            if (isNew) {
                this.hydrophoneContactIds[slot] = contact.id;
                this.hydrophoneApproachAnnounced[slot] = false;
                this.statusPanels.pushCrewMessage(
                    getCrewDialogue(
                        contact.kind === 'corvette'
                            ? 'hydrophoneCorvette'
                            : 'hydrophoneMerchant'
                    ),
                    CREW_DIALOGUE_COLORS.acoustic
                );
            }
            if (
                contact.closingLabel === 'APROXIMANDO' &&
                !this.hydrophoneApproachAnnounced[slot]
            ) {
                this.statusPanels.pushCrewMessage(
                    getCrewDialogue('hydrophoneClosing'),
                    CREW_DIALOGUE_COLORS.acoustic
                );
                this.hydrophoneApproachAnnounced[slot] = true;
            }
            this.hydrophoneContactSeen[slot] = true;
        }
        for (let i = 0; i < this.hydrophoneContactIds.length; i++) {
            if (!this.hydrophoneContactSeen[i]) {
                this.hydrophoneContactIds[i] = '';
                this.hydrophoneApproachAnnounced[i] = false;
            }
        }

        const lorientApproach = cs.lorient.distanceM <= 650;
        if (lorientApproach && !this.lastLorientApproach) {
            this.statusPanels.pushCrewMessage(
                getCrewDialogue('lorientApproach'),
                CREW_DIALOGUE_COLORS.acoustic
            );
        }
        this.lastLorientApproach = cs.lorient.distanceM <= 700;

        const dockPrompt =
            cs.lorient.inDockRing &&
            cs.lorient.needsResupply &&
            !cs.lorient.resupplyActive;
        if (dockPrompt && !this.lastLorientDockPrompt) {
            const line =
                depthState !== 'SURFACE'
                    ? getCrewDialogue('lorientSurface')
                    : throttleStage !== 'STOPP' && throttleStage !== 'KF'
                      ? getCrewDialogue('lorientSlow')
                      : getCrewDialogue('lorientResupplying');
            this.statusPanels.pushCrewMessage(line, CREW_DIALOGUE_COLORS.acoustic);
        }
        this.lastLorientDockPrompt = dockPrompt;
    }
}
