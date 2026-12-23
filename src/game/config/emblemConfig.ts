import type { Node3D } from '../engine3d/Node3D';

export const MAX_EMBLEM_PRIMS = 6;

export interface EmblemPrimitive {
    shape: 'box' | 'cyl8';
    x: number;
    y: number;
    w: number;
    h: number;
    rotZ: number;
    color: number;
}

export interface EmblemDef {
    id: number;
    name: string;
    plateColor: number;
    prims: readonly EmblemPrimitive[];
}

/**
 * Registro procedural (zero imagens externas) de emblemas de torre (*Turmzeichen*).
 * Apenas geometrias simples e motivos náuticos/genéricos.
 */
export const EMBLEM_REGISTRY: readonly EmblemDef[] = [
    {
        id: 0,
        name: 'None',
        plateColor: 0x5c6872,
        prims: []
    },
    {
        id: 1,
        name: 'Hufeisen',
        plateColor: 0x26323c,
        prims: [
            { shape: 'box', x: -0.45, y: 0.05, w: 0.2, h: 0.72, rotZ: 0.08, color: 0xe6c35a },
            { shape: 'box', x: 0.45, y: 0.05, w: 0.2, h: 0.72, rotZ: -0.08, color: 0xe6c35a },
            { shape: 'box', x: 0, y: 0.42, w: 0.75, h: 0.2, rotZ: 0, color: 0xe6c35a },
            { shape: 'box', x: -0.35, y: -0.35, w: 0.24, h: 0.16, rotZ: 0.4, color: 0xe6c35a },
            { shape: 'box', x: 0.35, y: -0.35, w: 0.24, h: 0.16, rotZ: -0.4, color: 0xe6c35a }
        ]
    },
    {
        id: 2,
        name: 'Kleeblatt',
        plateColor: 0x20332b,
        prims: [
            { shape: 'box', x: 0, y: 0.32, w: 0.38, h: 0.38, rotZ: 0.785, color: 0x52d67c },
            { shape: 'box', x: -0.34, y: 0.0, w: 0.38, h: 0.38, rotZ: 0.785, color: 0x52d67c },
            { shape: 'box', x: 0.34, y: 0.0, w: 0.38, h: 0.38, rotZ: 0.785, color: 0x52d67c },
            { shape: 'box', x: 0, y: -0.36, w: 0.16, h: 0.42, rotZ: 0, color: 0x3aa85e }
        ]
    },
    {
        id: 3,
        name: 'Pik-As',
        plateColor: 0xe8edf0,
        prims: [
            { shape: 'box', x: 0, y: 0.16, w: 0.56, h: 0.56, rotZ: 0.785, color: 0x161b20 },
            { shape: 'box', x: 0, y: -0.28, w: 0.22, h: 0.38, rotZ: 0, color: 0x161b20 },
            { shape: 'box', x: 0, y: -0.46, w: 0.5, h: 0.14, rotZ: 0, color: 0x161b20 }
        ]
    },
    {
        id: 4,
        name: 'Stern',
        plateColor: 0x1d2b3a,
        prims: [
            { shape: 'box', x: 0, y: 0, w: 0.26, h: 0.92, rotZ: 0, color: 0xf5d68a },
            { shape: 'box', x: 0, y: 0, w: 0.92, h: 0.26, rotZ: 0, color: 0xf5d68a },
            { shape: 'box', x: 0, y: 0, w: 0.62, h: 0.2, rotZ: 0.785, color: 0xffe9b0 },
            { shape: 'box', x: 0, y: 0, w: 0.62, h: 0.2, rotZ: -0.785, color: 0xffe9b0 }
        ]
    },
    {
        id: 5,
        name: 'Sägefisch',
        plateColor: 0x203542,
        prims: [
            { shape: 'box', x: -0.05, y: 0, w: 0.9, h: 0.28, rotZ: 0, color: 0x8ad0e8 },
            { shape: 'box', x: 0.52, y: 0.02, w: 0.42, h: 0.09, rotZ: 0, color: 0xe6f2f5 },
            { shape: 'box', x: -0.52, y: 0, w: 0.24, h: 0.42, rotZ: 0, color: 0x62a8c2 },
            { shape: 'box', x: 0.0, y: 0.24, w: 0.28, h: 0.18, rotZ: -0.35, color: 0x8ad0e8 }
        ]
    },
    {
        id: 6,
        name: 'Edelweiss',
        plateColor: 0x1f3644,
        prims: [
            { shape: 'box', x: 0, y: 0, w: 0.95, h: 0.22, rotZ: 0, color: 0xf2f6f8 },
            { shape: 'box', x: 0, y: 0, w: 0.22, h: 0.95, rotZ: 0, color: 0xf2f6f8 },
            { shape: 'box', x: 0, y: 0, w: 0.85, h: 0.2, rotZ: 0.785, color: 0xf2f6f8 },
            { shape: 'box', x: 0, y: 0, w: 0.85, h: 0.2, rotZ: -0.785, color: 0xf2f6f8 },
            { shape: 'box', x: 0, y: 0, w: 0.28, h: 0.28, rotZ: 0, color: 0xf2c94c }
        ]
    },
    {
        id: 7,
        name: 'Würfel',
        plateColor: 0x2c2f36,
        prims: [
            { shape: 'box', x: 0, y: 0, w: 0.84, h: 0.84, rotZ: 0, color: 0xf0f4f7 },
            { shape: 'box', x: -0.22, y: 0.22, w: 0.16, h: 0.16, rotZ: 0, color: 0x181c20 },
            { shape: 'box', x: 0.22, y: -0.22, w: 0.16, h: 0.16, rotZ: 0, color: 0x181c20 },
            { shape: 'box', x: 0, y: 0, w: 0.16, h: 0.16, rotZ: 0, color: 0xc83e34 }
        ]
    }
];

export function getEmblemDef(id: number): EmblemDef {
    const idx = id >= 0 && id < EMBLEM_REGISTRY.length ? id : 0;
    return EMBLEM_REGISTRY[idx];
}

/**
 * Aplica um emblema nos nós pré-alocados dos dois lados da torre (Zero-GC).
 * Coordenadas locais da placa: `1.8 × 1.3 × 0.04` (eixo local X=largura, Y=altura, Z=normal).
 */
export function applyEmblemToAnchors(
    portPlate: Node3D,
    stbdPlate: Node3D,
    portPrims: Node3D[],
    stbdPrims: Node3D[],
    emblemId: number
): void {
    const def = getEmblemDef(emblemId);
    const hasEmblem = def.id !== 0 && def.prims.length > 0;
    portPlate.visible = hasEmblem;
    stbdPlate.visible = hasEmblem;
    portPlate.color = def.plateColor;
    stbdPlate.color = def.plateColor;

    for (let i = 0; i < MAX_EMBLEM_PRIMS; i++) {
        const pNode = portPrims[i];
        const sNode = stbdPrims[i];
        if (!hasEmblem || i >= def.prims.length) {
            pNode.visible = false;
            sNode.visible = false;
            continue;
        }
        const prim = def.prims[i];
        const px = prim.x * 0.72;
        const py = prim.y * 0.52;
        const sx = prim.w * 0.85;
        const sy = prim.h * 0.65;

        pNode.visible = true;
        pNode.color = prim.color;
        pNode.setPosition(px, py, 0.045);
        pNode.setScale(sx, sy, 0.03);
        pNode.setRotation(0, 0, prim.rotZ);

        sNode.visible = true;
        sNode.color = prim.color;
        sNode.setPosition(px, py, 0.045);
        sNode.setScale(sx, sy, 0.03);
        sNode.setRotation(0, 0, prim.rotZ);
    }
}
