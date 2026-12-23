export type GameMode = 'SINGLE' | 'MULTI';

export interface SessionContext {
    mode: GameMode;
    localSlot: number;
    isHost: boolean;
    callsign: string;
    emblemId: number;
    mpMock: boolean;
}

function detectMpMockFlag(): boolean {
    try {
        if (typeof window === 'undefined' || !window.location) return false;
        const params = new URLSearchParams(window.location.search);
        return params.get('mpMock') === '1';
    } catch {
        return false;
    }
}

/**
 * Contexto singleton da sessão fora das cenas Phaser.
 * Sobrevive a `scene.restart` e será estendido na Fase 2 com o `NetSession`.
 */
export const session: SessionContext = {
    mode: detectMpMockFlag() ? 'MULTI' : 'SINGLE',
    localSlot: 0,
    isHost: true,
    callsign: 'U96',
    emblemId: 1,
    mpMock: detectMpMockFlag()
};
