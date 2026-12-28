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


export interface CoastTerrainOptions {
    yBottom: number;
    shoreTopY: number;
    baseTopY: number;
    reliefAmp: number;
    shoreInsetM: number;
    upperInsetM: number;
}

/**
 * Gera duas malhas low-poly flat-shaded para polígonos costeiros:
 * - `shore`: talude/chanfro inclinado da base submersa (`yBottom`) até `shoreTopY`,
 *   cruzando a linha d'água suavemente sem paredão vertical de 90°.
 * - `top`: encosta superior de `shoreTopY` até `h(wx, wz)` + platô triangularizado
 *   por ear-clipping com relevo procedural determinístico por coordenada mundial.
 * Executado uma única vez na inicialização (Zero-GC no loop principal).
 */
export function buildCoastTerrainMeshes(
    xz: Float32Array,
    worldCenterX: number,
    worldCenterZ: number,
    options: CoastTerrainOptions
): { shore: MeshGeometryData; top: MeshGeometryData } {
    const shoreAcc = new TriangleAccumulator();
    const topAcc = new TriangleAccumulator();
    const rawCount = Math.floor(xz.length / 2);
    if (rawCount < 3) {
        return { shore: shoreAcc.build(), top: topAcc.build() };
    }

    const maxVerts = 600;
    const step = rawCount > maxVerts ? Math.ceil(rawCount / maxVerts) : 1;
    const count = step === 1 ? rawCount : Math.ceil(rawCount / step);

    const ptsX = new Float64Array(count);
    const ptsZ = new Float64Array(count);
    let area2 = 0;
    for (let i = 0; i < count; i++) {
        const srcIdx = Math.min(i * step, rawCount - 1);
        const nextIdx = Math.min(((i + 1) % count) * step, rawCount - 1);
        const xi = xz[srcIdx * 2];
        const zi = xz[srcIdx * 2 + 1];
        const xj = xz[nextIdx * 2];
        const zj = xz[nextIdx * 2 + 1];
        area2 += xi * zj - xj * zi;
    }

    const reverse = area2 < 0;
    for (let i = 0; i < count; i++) {
        const dstIdx = reverse ? count - 1 - i : i;
        const srcIdx = Math.min(dstIdx * step, rawCount - 1);
        ptsX[i] = xz[srcIdx * 2];
        ptsZ[i] = xz[srcIdx * 2 + 1];
    }

    const { yBottom, shoreTopY, baseTopY, reliefAmp, shoreInsetM } = options;

    const baseX = new Float64Array(count);
    const baseZ = new Float64Array(count);
    const upperY = new Float64Array(count);

    const sampleHeight = (rx: number, rz: number): number => {
        const wx = worldCenterX + rx;
        const wz = worldCenterZ + rz;
        const oct1 = Math.sin(wx * 0.011 + wz * 0.0085) * 0.55;
        const oct2 = Math.cos(wx * 0.027 - wz * 0.023) * 0.3;
        const ridge = Math.sin((wx + wz) * 0.0055) * 0.35;
        const h = baseTopY + (oct1 + oct2 + ridge) * reliefAmp;
        return h < shoreTopY + 1.2 ? shoreTopY + 1.2 : h;
    };

    for (let i = 0; i < count; i++) {
        const prev = (i + count - 1) % count;
        const next = (i + 1) % count;

        const e1x = ptsX[i] - ptsX[prev];
        const e1z = ptsZ[i] - ptsZ[prev];
        const len1 = Math.hypot(e1x, e1z);

        const e2x = ptsX[next] - ptsX[i];
        const e2z = ptsZ[next] - ptsZ[i];
        const len2 = Math.hypot(e2x, e2z);

        // Normal externa da aresta CCW no plano XZ: (+dz, -dx)
        const n1x = len1 > 1e-6 ? e1z / len1 : 0;
        const n1z = len1 > 1e-6 ? -e1x / len1 : 0;
        const n2x = len2 > 1e-6 ? e2z / len2 : 0;
        const n2z = len2 > 1e-6 ? -e2x / len2 : 0;

        let bx = n1x + n2x;
        let bz = n1z + n2z;
        const bLen = Math.hypot(bx, bz);
        if (bLen > 1e-5) {
            bx /= bLen;
            bz /= bLen;
        } else {
            bx = n1x;
            bz = n1z;
        }

        const minEdge = Math.min(len1 > 1e-6 ? len1 : len2, len2 > 1e-6 ? len2 : len1);
        const flare = Math.min(shoreInsetM, minEdge * 0.35);

        baseX[i] = ptsX[i] + bx * flare;
        baseZ[i] = ptsZ[i] + bz * flare;
        upperY[i] = sampleHeight(ptsX[i], ptsZ[i]);
    }

    for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        shoreAcc.addQuad(
            baseX[i], yBottom, baseZ[i],
            ptsX[i], shoreTopY, ptsZ[i],
            ptsX[j], shoreTopY, ptsZ[j],
            baseX[j], yBottom, baseZ[j]
        );
        topAcc.addQuad(
            ptsX[i], shoreTopY, ptsZ[i],
            ptsX[i], upperY[i], ptsZ[i],
            ptsX[j], upperY[j], ptsZ[j],
            ptsX[j], shoreTopY, ptsZ[j]
        );
    }

    const indices: number[] = [];
    for (let i = 0; i < count; i++) indices.push(i);

    const pointInTri = (
        px: number,
        pz: number,
        ax: number,
        az: number,
        bx: number,
        bz: number,
        cx: number,
        cz: number
    ): boolean => {
        const minX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
        const maxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
        if (px < minX || px > maxX) return false;
        const minZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
        const maxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);
        if (pz < minZ || pz > maxZ) return false;
        const c1 = (bx - ax) * (pz - az) - (bz - az) * (px - ax);
        const c2 = (cx - bx) * (pz - bz) - (cz - bz) * (px - bx);
        const c3 = (ax - cx) * (pz - cz) - (az - cz) * (px - cx);
        return c1 >= -1e-7 && c2 >= -1e-7 && c3 >= -1e-7;
    };

    let guard = count * count;
    while (indices.length > 3 && guard-- > 0) {
        let clipped = false;
        const m = indices.length;
        for (let i = 0; i < m; i++) {
            const ia = indices[(i + m - 1) % m];
            const ib = indices[i];
            const ic = indices[(i + 1) % m];
            const ax = ptsX[ia];
            const az = ptsZ[ia];
            const bx = ptsX[ib];
            const bz = ptsZ[ib];
            const cx = ptsX[ic];
            const cz = ptsZ[ic];

            const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
            if (cross <= 1e-9) continue;

            let hasInside = false;
            for (let k = 0; k < m; k++) {
                const ik = indices[k];
                if (ik === ia || ik === ib || ik === ic) continue;
                if (pointInTri(ptsX[ik], ptsZ[ik], ax, az, bx, bz, cx, cz)) {
                    hasInside = true;
                    break;
                }
            }
            if (hasInside) continue;

            topAcc.addTriangle(
                ax, upperY[ia], az,
                cx, upperY[ic], cz,
                bx, upperY[ib], bz
            );
            indices.splice(i, 1);
            clipped = true;
            break;
        }
        if (!clipped) {
            // Fallback: se algum vértice quase degenerado travar o ear-clipping, fecha a menor orelha convexa
            let bestIdx = 0;
            let bestCross = Infinity;
            for (let i = 0; i < m; i++) {
                const ia = indices[(i + m - 1) % m];
                const ib = indices[i];
                const ic = indices[(i + 1) % m];
                const cross =
                    (ptsX[ib] - ptsX[ia]) * (ptsZ[ic] - ptsZ[ia]) -
                    (ptsZ[ib] - ptsZ[ia]) * (ptsX[ic] - ptsX[ia]);
                if (cross > 0 && cross < bestCross) {
                    bestCross = cross;
                    bestIdx = i;
                }
            }
            const ia = indices[(bestIdx + m - 1) % m];
            const ib = indices[bestIdx];
            const ic = indices[(bestIdx + 1) % m];
            topAcc.addTriangle(
                ptsX[ia], upperY[ia], ptsZ[ia],
                ptsX[ic], upperY[ic], ptsZ[ic],
                ptsX[ib], upperY[ib], ptsZ[ib]
            );
            indices.splice(bestIdx, 1);
        }
    }

    if (indices.length === 3) {
        const ia = indices[0];
        const ib = indices[1];
        const ic = indices[2];
        topAcc.addTriangle(
            ptsX[ia], upperY[ia], ptsZ[ia],
            ptsX[ic], upperY[ic], ptsZ[ic],
            ptsX[ib], upperY[ib], ptsZ[ib]
        );
    }

    return { shore: shoreAcc.build(), top: topAcc.build() };
}
