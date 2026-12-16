export interface Scale3D {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

export const ENTITY_SCALE_CONFIG = {
    /** Régua de referência do jogo (mantém 0.408 inicial; acoplado à cota 15m e câmeras) */
    submarine: { x: 0.408, y: 0.408, z: 0.408 },
    /** Cargueiro: +35% largura (0.48 * 1.35 = 0.648) e +25% comprimento/altura (0.48 * 1.25 = 0.600) */
    merchant:  { x: 1.148, y: 1.100, z: 1.100 },
    /** Corveta Classe Flower (preserva a escala absoluta atual) */
    corvette:  { x: 0.48, y: 0.48, z: 0.48 },
    /** PBY Catalina (preserva a escala absoluta atual) */
    catalina:  { x: 3.54, y: 3.54, z: 3.54 },
    /** Torpedo (preserva a escala absoluta atual) */
    torpedo:   { x: 0.56, y: 0.56, z: 0.56 }
} as const satisfies Record<'submarine' | 'merchant' | 'corvette' | 'catalina' | 'torpedo', Scale3D>;