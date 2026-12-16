/**
 * Dados de malha 3D low-poly com normais flat por face.
 * Layout intercalado por vértice: [x, y, z, nx, ny, nz] (6 floats por vértice).
 */
export interface MeshGeometryData {
    vertices: Float32Array;
    vertexCount: number;
}

class TriangleAccumulator {
    private data: number[] = [];

    public addTriangle(
        ax: number,
        ay: number,
        az: number,
        bx: number,
        by: number,
        bz: number,
        cx: number,
        cy: number,
        cz: number
    ): void {
        const ux = bx - ax;
        const uy = by - ay;
        const uz = bz - az;
        const vx = cx - ax;
        const vy = cy - ay;
        const vz = cz - az;

        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-7) {
            return;
        }
        nx /= len;
        ny /= len;
        nz /= len;

        this.data.push(
            ax, ay, az, nx, ny, nz,
            bx, by, bz, nx, ny, nz,
            cx, cy, cz, nx, ny, nz
        );
    }

    /** Adiciona um quadrilátero com vértices em ordem anti-horária (CCW visto de fora). */
    public addQuad(
        ax: number,
        ay: number,
        az: number,
        bx: number,
        by: number,
        bz: number,
        cx: number,
        cy: number,
        cz: number,
        dx: number,
        dy: number,
        dz: number
    ): void {
        this.addTriangle(ax, ay, az, bx, by, bz, cx, cy, cz);
        this.addTriangle(ax, ay, az, cx, cy, cz, dx, dy, dz);
    }

    public build(): MeshGeometryData {
        const vertices = new Float32Array(this.data);
        return {
            vertices,
            vertexCount: vertices.length / 6
        };
    }
}

/** Caixa centrada em (0, 0, 0). */
export function buildBox(width: number, height: number, depth: number): MeshGeometryData {
    const hw = width * 0.5;
    const hh = height * 0.5;
    const hd = depth * 0.5;
    const acc = new TriangleAccumulator();

    // Frente (+Z)
    acc.addQuad(-hw, -hh, hd, hw, -hh, hd, hw, hh, hd, -hw, hh, hd);
    // Trás (-Z)
    acc.addQuad(hw, -hh, -hd, -hw, -hh, -hd, -hw, hh, -hd, hw, hh, -hd);
    // Direita (+X)
    acc.addQuad(hw, -hh, hd, hw, -hh, -hd, hw, hh, -hd, hw, hh, hd);
    // Esquerda (-X)
    acc.addQuad(-hw, -hh, -hd, -hw, -hh, hd, -hw, hh, hd, -hw, hh, -hd);
    // Topo (+Y)
    acc.addQuad(-hw, hh, hd, hw, hh, hd, hw, hh, -hd, -hw, hh, -hd);
    // Base (-Y)
    acc.addQuad(-hw, -hh, -hd, hw, -hh, -hd, hw, -hh, hd, -hw, -hh, hd);

    return acc.build();
}

/** Cilindro ou cone vertical ao longo do eixo Y, centrado em (0, 0, 0). */
export function buildCylinderY(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    segments = 12
): MeshGeometryData {
    const acc = new TriangleAccumulator();
    const hy = height * 0.5;
    const step = (Math.PI * 2) / segments;

    for (let i = 0; i < segments; i++) {
        const a0 = i * step;
        const a1 = (i + 1) * step;
        const c0 = Math.cos(a0);
        const s0 = Math.sin(a0);
        const c1 = Math.cos(a1);
        const s1 = Math.sin(a1);

        const bx0 = radiusBottom * c0;
        const bz0 = radiusBottom * s0;
        const bx1 = radiusBottom * c1;
        const bz1 = radiusBottom * s1;

        const tx0 = radiusTop * c0;
        const tz0 = radiusTop * s0;
        const tx1 = radiusTop * c1;
        const tz1 = radiusTop * s1;

        // Lateral externa (CCW quando visto de fora)
        acc.addQuad(bx0, -hy, bz0, tx0, hy, tz0, tx1, hy, tz1, bx1, -hy, bz1);

        if (radiusTop > 1e-4) {
            acc.addTriangle(0, hy, 0, tx1, hy, tz1, tx0, hy, tz0);
        }
        if (radiusBottom > 1e-4) {
            acc.addTriangle(0, -hy, 0, bx0, -hy, bz0, bx1, -hy, bz1);
        }
    }

    return acc.build();
}

/**
 * Revolução elíptica ao longo do eixo longitudinal Z.
 * Cada seção `[z, rx, ry]` define posição em Z (ordenado de menor Z para maior Z),
 * semilargura `rx` e semialtura `ry`, com deslocamento vertical opcional `cy`.
 * Ideal para esculpir o casco hidrodinâmico de submarinos e tubos.
 */
export function buildEllipticalHullZ(
    sections: Array<[z: number, rx: number, ry: number, cy?: number]>,
    segments = 16
): MeshGeometryData {
    const acc = new TriangleAccumulator();
    const step = (Math.PI * 2) / segments;

    for (let s = 0; s < sections.length - 1; s++) {
        const [z0, rx0, ry0, cy0 = 0] = sections[s];
        const [z1, rx1, ry1, cy1 = 0] = sections[s + 1];

        for (let i = 0; i < segments; i++) {
            const a0 = i * step;
            const a1 = (i + 1) * step;

            const x00 = rx0 * Math.cos(a0);
            const y00 = cy0 + ry0 * Math.sin(a0);
            const x01 = rx0 * Math.cos(a1);
            const y01 = cy0 + ry0 * Math.sin(a1);

            const x10 = rx1 * Math.cos(a0);
            const y10 = cy1 + ry1 * Math.sin(a0);
            const x11 = rx1 * Math.cos(a1);
            const y11 = cy1 + ry1 * Math.sin(a1);

            // Para z1 > z0, esta ordem gera normais apontando para fora do casco
            acc.addQuad(x00, y00, z0, x01, y01, z0, x11, y11, z1, x10, y10, z1);
        }
    }

    // Fecha extremidades caso não terminem em ponta zero
    const first = sections[0];
    if (first[1] > 1e-3 && first[2] > 1e-3) {
        const [zf, rxf, ryf, cyf = 0] = first;
        for (let i = 0; i < segments; i++) {
            const a0 = i * step;
            const a1 = (i + 1) * step;
            acc.addTriangle(
                0, cyf, zf,
                rxf * Math.cos(a1), cyf + ryf * Math.sin(a1), zf,
                rxf * Math.cos(a0), cyf + ryf * Math.sin(a0), zf
            );
        }
    }

    const last = sections[sections.length - 1];
    if (last[1] > 1e-3 && last[2] > 1e-3) {
        const [zl, rxl, ryl, cyl = 0] = last;
        for (let i = 0; i < segments; i++) {
            const a0 = i * step;
            const a1 = (i + 1) * step;
            acc.addTriangle(
                0, cyl, zl,
                rxl * Math.cos(a0), cyl + ryl * Math.sin(a0), zl,
                rxl * Math.cos(a1), cyl + ryl * Math.sin(a1), zl
            );
        }
    }

    return acc.build();
}

/**
 * Extrusão vertical (entre `yBottom` e `yTop`) de um polígono convexo no plano XZ.
 * Os pontos `[x, z]` podem estar em qualquer sentido; a função normaliza a orientação
 * para garantir normais voltadas para fora.
 */
export function buildConvexExtrudeY(
    pointsXZ: Array<[x: number, z: number]>,
    yBottom: number,
    yTop: number
): MeshGeometryData {
    const acc = new TriangleAccumulator();
    if (pointsXZ.length < 3) {
        return acc.build();
    }

    // Calcula área assinada no plano XZ para garantir orientação consistente
    let signedArea = 0;
    for (let i = 0; i < pointsXZ.length; i++) {
        const [x0, z0] = pointsXZ[i];
        const [x1, z1] = pointsXZ[(i + 1) % pointsXZ.length];
        signedArea += x0 * z1 - x1 * z0;
    }

    const pts = signedArea >= 0 ? pointsXZ : [...pointsXZ].reverse();

    // Centróide para fechar tampas superior e inferior em leque
    let cx = 0;
    let cz = 0;
    for (const [px, pz] of pts) {
        cx += px;
        cz += pz;
    }
    cx /= pts.length;
    cz /= pts.length;

    for (let i = 0; i < pts.length; i++) {
        const [x0, z0] = pts[i];
        const [x1, z1] = pts[(i + 1) % pts.length];

        // Parede lateral externa
        acc.addQuad(x0, yBottom, z0, x0, yTop, z0, x1, yTop, z1, x1, yBottom, z1);

        // Tampa superior (+Y)
        acc.addTriangle(cx, yTop, cz, x1, yTop, z1, x0, yTop, z0);

        // Tampa inferior (-Y)
        acc.addTriangle(cx, yBottom, cz, x0, yBottom, z0, x1, yBottom, z1);
    }

    return acc.build();
}

/**
 * Setor anelar plano no plano XZ apontando para -Z (frente / proa = 0 rad),
 * ideal para cones visuais projetados na superfície do mar (binóculo, periscópio, busca aérea).
 */
export function buildSectorFanXZ(
    innerRadius: number,
    outerRadius: number,
    halfAngleRad: number,
    segments = 16,
    thickness = 0.08
): MeshGeometryData {
    const acc = new TriangleAccumulator();
    const hy = thickness * 0.5;
    const startA = -halfAngleRad;
    const step = (halfAngleRad * 2) / Math.max(1, segments);

    for (let i = 0; i < segments; i++) {
        const a0 = startA + i * step;
        const a1 = startA + (i + 1) * step;

        const ix0 = Math.sin(a0) * innerRadius;
        const iz0 = -Math.cos(a0) * innerRadius;
        const ix1 = Math.sin(a1) * innerRadius;
        const iz1 = -Math.cos(a1) * innerRadius;

        const ox0 = Math.sin(a0) * outerRadius;
        const oz0 = -Math.cos(a0) * outerRadius;
        const ox1 = Math.sin(a1) * outerRadius;
        const oz1 = -Math.cos(a1) * outerRadius;

        // Face superior (+Y)
        acc.addQuad(ix0, hy, iz0, ix1, hy, iz1, ox1, hy, oz1, ox0, hy, oz0);
        // Face inferior (-Y)
        acc.addQuad(ox0, -hy, oz0, ox1, -hy, oz1, ix1, -hy, iz1, ix0, -hy, iz0);
    }

    return acc.build();
}
