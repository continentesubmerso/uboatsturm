import Phaser from 'phaser';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import {
    buildBox,
    buildConvexExtrudeY,
    buildCylinderY,
    buildSectorFanXZ
} from '../engine3d/Geometry3D';
import type { AtlanticZoneId } from '../GameTypes';
import type { ObstacleCircle } from './TorpedoSystem';
import { Submarine3D } from './Submarine3D';

export interface LandAABB {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
}

export interface LandCircle {
    x: number;
    z: number;
    radius: number;
}

export interface CoastalCollisionResult {
    collided: boolean;
    x: number;
    z: number;
    normalX: number;
    normalZ: number;
    penetration: number;
}

interface HarborBuoy {
    node: Node3D;
    x: number;
    z: number;
    phase: number;
    radius: number;
}

interface RotatingBeacon {
    node: Node3D;
    x: number;
    z: number;
    speedRad: number;
}

/**
 * Mapa Arcade do Atlântico Norte contínuo no eixo Oeste–Leste:
 * - Escala dinâmica calibrada para exatos 3 minutos (180s) costa a costa em AK (0m).
 * - Centro (0, 0) = Mid-Atlantic Gap; Oeste (-worldWidth/2) = Costa Americana;
 *   Nordeste (+worldWidth/2, z < 0) = Sul da Grã-Bretanha; Sudeste (+worldWidth/2, z > 0) = França / Base de Lorient.
 * - Subárvores costeiras modulares com `maxDrawDist`, `cullRadius` e matrizes estáticas congeladas
 *   para custo zero de renderização/CPU em alto-mar.
 */
export class NorthAtlanticMap3D {
    /** Velocidade máxima do U-Boot em superfície (AK em 0m) */
    public static readonly MAX_SURFACE_SPEED_MPS = Submarine3D.MAX_AHEAD_MPS;
    /** Largura navegável total Oeste–Leste: exatos 180s (3 min) em velocidade máxima de superfície */
    public static readonly WORLD_WIDTH = NorthAtlanticMap3D.MAX_SURFACE_SPEED_MPS * 180; // 3024 m
    public static readonly HALF_WIDTH = NorthAtlanticMap3D.WORLD_WIDTH * 0.5; // 1512 m
    /** Limite Norte–Sul confortável do corredor de patrulha (±35% de worldWidth) */
    public static readonly PATROL_HALF_Z = NorthAtlanticMap3D.WORLD_WIDTH * 0.35; // ~1058.4 m

    /** Fronteiras das 3 zonas dinâmicas no eixo X (-25% e +25% de worldWidth) */
    public static readonly ZONE_WEST_X = -NorthAtlanticMap3D.WORLD_WIDTH * 0.25; // -756 m
    public static readonly ZONE_EAST_X = NorthAtlanticMap3D.WORLD_WIDTH * 0.25; // +756 m

    /** Coordenadas da Baía e Bunkers Keroman de Lorient (Sudeste) */
    public static readonly LORIENT_BAY_Z = 450;
    public static readonly LORIENT_DOCK_X = NorthAtlanticMap3D.HALF_WIDTH + 22; // +1534 m
    public static readonly LORIENT_DOCK_Z = NorthAtlanticMap3D.LORIENT_BAY_Z;
    public static readonly LORIENT_DOCK_RADIUS_M = BALANCE_CONFIG.lorient.dockRingRadiusM;
    public static readonly LORIENT_SAFE_RADIUS_M = BALANCE_CONFIG.lorient.safeZoneRadiusM;

    private readonly world: ArcadeWorld3D;
    private readonly blockMaxDrawDist: number;

    // Contêineres regionais com poda hierárquica
    private readonly usCoastRoot: Node3D;
    private readonly ukCoastRoot: Node3D;
    private readonly franceCoastRoot: Node3D;
    private readonly dynamicHarborRoot: Node3D;

    private readonly harborBuoys: HarborBuoy[] = [];
    private readonly dockRingSegments: Node3D[] = [];
    private readonly rotatingBeacons: RotatingBeacon[] = [];

    // Primitivas 2D de colisão costeira no plano XZ
    private readonly landBoxes: LandAABB[] = [];
    private readonly landCircles: LandCircle[] = [];
    private readonly projectileObstacles: ObstacleCircle[] = [];

    constructor(world: ArcadeWorld3D) {
        this.world = world;
        // Alinhado logo além de fogFarSurface para que blocos surjam 100% dissolvidos na névoa e tenham custo zero em alto-mar
        this.blockMaxDrawDist = world.fogFarSurface + 180;

        this.registerGeometries();

        this.usCoastRoot = world.addContainer(-NorthAtlanticMap3D.HALF_WIDTH - 140, 0, 0);
        this.usCoastRoot.maxDrawDist = this.blockMaxDrawDist + 1450;

        this.ukCoastRoot = world.addContainer(NorthAtlanticMap3D.HALF_WIDTH + 140, 0, -760);
        this.ukCoastRoot.maxDrawDist = this.blockMaxDrawDist + 760;

        this.franceCoastRoot = world.addContainer(NorthAtlanticMap3D.HALF_WIDTH + 140, 0, 710);
        this.franceCoastRoot.maxDrawDist = this.blockMaxDrawDist + 780;

        this.dynamicHarborRoot = world.addContainer(0, 0, 0);

        this.buildAmericanCoast();
        this.buildBritishCoast();
        this.buildFrenchCoastAndLorient();

        // Congela matrizes 4x4 de todas as massas terrestres estáticas (0 multiplicações de matriz por frame)
        this.usCoastRoot.freezeStaticSubtree();
        this.ukCoastRoot.freezeStaticSubtree();
        this.franceCoastRoot.freezeStaticSubtree();
    }

    public setHiddenInDeep(isDeep: boolean): void {
        this.usCoastRoot.visible = !isDeep;
        this.ukCoastRoot.visible = !isDeep;
        this.franceCoastRoot.visible = !isDeep;
        this.dynamicHarborRoot.visible = !isDeep;
    }

    public getProjectileObstacles(): ObstacleCircle[] {
        return this.projectileObstacles;
    }

    /** Determina a zona tática atual do Atlântico Norte a partir de `(x, z)`. */
    public getZoneAt(x: number, z: number): { id: AtlanticZoneId; label: string } {
        if (this.isInsideLorientSafeZone(x, z)) {
            return {
                id: 'LORIENT_HARBOR',
                label: this.isInsideLorientDock(x, z)
                    ? 'BASE DE LORIENT (KEROMAN)'
                    : 'BAY OF BISCAY • LORIENT'
            };
        }
        if (x < NorthAtlanticMap3D.ZONE_WEST_X) {
            return { id: 'US_COAST', label: 'COSTA AMERICANA' };
        }
        if (x > NorthAtlanticMap3D.ZONE_EAST_X) {
            return { id: 'BISCAY_CHANNEL', label: 'BAY OF BISCAY / CHANNEL' };
        }
        return { id: 'MID_ATLANTIC', label: 'MID-ATLANTIC GAP' };
    }

    public getDistanceToLorient(x: number, z: number): number {
        return Math.hypot(
            NorthAtlanticMap3D.LORIENT_DOCK_X - x,
            NorthAtlanticMap3D.LORIENT_DOCK_Z - z
        );
    }

    public getBearingToLorientDeg(x: number, z: number): number {
        const dx = NorthAtlanticMap3D.LORIENT_DOCK_X - x;
        const dz = NorthAtlanticMap3D.LORIENT_DOCK_Z - z;
        return Phaser.Math.Wrap(Phaser.Math.RadToDeg(Math.atan2(dx, -dz)), 0, 360);
    }

    public isInsideLorientSafeZone(x: number, z: number, extraMarginM = 0): boolean {
        const r = NorthAtlanticMap3D.LORIENT_SAFE_RADIUS_M + extraMarginM;
        const dx = x - NorthAtlanticMap3D.LORIENT_DOCK_X;
        const dz = z - NorthAtlanticMap3D.LORIENT_DOCK_Z;
        return dx * dx + dz * dz <= r * r;
    }

    public isInsideLorientDock(x: number, z: number): boolean {
        const r = NorthAtlanticMap3D.LORIENT_DOCK_RADIUS_M;
        const dx = x - NorthAtlanticMap3D.LORIENT_DOCK_X;
        const dz = z - NorthAtlanticMap3D.LORIENT_DOCK_Z;
        return dx * dx + dz * dz <= r * r;
    }

    /** Verifica se um ponto `(x, z)` está sobre terra firme (para impacto de projéteis/torpedos e spawn seguro). */
    public isPointOnLand(x: number, z: number, margin = 0): boolean {
        for (let i = 0; i < this.landBoxes.length; i++) {
            const b = this.landBoxes[i];
            if (
                x >= b.minX - margin &&
                x <= b.maxX + margin &&
                z >= b.minZ - margin &&
                z <= b.maxZ + margin
            ) {
                return true;
            }
        }
        for (let i = 0; i < this.landCircles.length; i++) {
            const c = this.landCircles[i];
            const dx = x - c.x;
            const dz = z - c.z;
            const r = c.radius + margin;
            if (dx * dx + dz * dz <= r * r) {
                return true;
            }
        }
        return false;
    }

    /**
     * Resolve colisão circular 2D no plano XZ contra todas as massas terrestres e bóias do canal.
     * Retorna a posição corrigida fora do continente e a normal de impacto.
     */
    public resolveCircleCollision(
        x: number,
        z: number,
        radius: number,
        includeBuoys = false
    ): CoastalCollisionResult {
        let curX = x;
        let curZ = z;
        let collided = false;
        let bestPen = 0;
        let normX = 0;
        let normZ = 0;

        for (let i = 0; i < this.landBoxes.length; i++) {
            const b = this.landBoxes[i];
            const closestX = Phaser.Math.Clamp(curX, b.minX, b.maxX);
            const closestZ = Phaser.Math.Clamp(curZ, b.minZ, b.maxZ);
            const dx = curX - closestX;
            const dz = curZ - closestZ;
            const distSq = dx * dx + dz * dz;

            if (distSq < radius * radius) {
                collided = true;
                if (distSq > 1e-6) {
                    const dist = Math.sqrt(distSq);
                    const pen = radius - dist;
                    const nx = dx / dist;
                    const nz = dz / dist;
                    curX += nx * pen;
                    curZ += nz * pen;
                    if (pen > bestPen) {
                        bestPen = pen;
                        normX = nx;
                        normZ = nz;
                    }
                } else {
                    // Centro dentro do AABB: empurra pela borda mais próxima em direção ao oceano
                    const penLeft = Math.abs(curX - b.minX);
                    const penRight = Math.abs(b.maxX - curX);
                    const penTop = Math.abs(curZ - b.minZ);
                    const penBottom = Math.abs(b.maxZ - curZ);
                    const minSide = Math.min(penLeft, penRight, penTop, penBottom);

                    let nx = 0;
                    let nz = 0;
                    if (minSide === penLeft) {
                        curX = b.minX - radius;
                        nx = -1;
                    } else if (minSide === penRight) {
                        curX = b.maxX + radius;
                        nx = 1;
                    } else if (minSide === penTop) {
                        curZ = b.minZ - radius;
                        nz = -1;
                    } else {
                        curZ = b.maxZ + radius;
                        nz = 1;
                    }
                    const pen = minSide + radius;
                    if (pen > bestPen) {
                        bestPen = pen;
                        normX = nx;
                        normZ = nz;
                    }
                }
            }
        }

        for (let i = 0; i < this.landCircles.length; i++) {
            const c = this.landCircles[i];
            const minDist = c.radius + radius;
            const dx = curX - c.x;
            const dz = curZ - c.z;
            const distSq = dx * dx + dz * dz;
            if (distSq < minDist * minDist && distSq > 1e-6) {
                const dist = Math.sqrt(distSq);
                const pen = minDist - dist;
                const nx = dx / dist;
                const nz = dz / dist;
                curX += nx * pen;
                curZ += nz * pen;
                collided = true;
                if (pen > bestPen) {
                    bestPen = pen;
                    normX = nx;
                    normZ = nz;
                }
            }
        }

        if (includeBuoys) {
            for (let i = 0; i < this.harborBuoys.length; i++) {
                const b = this.harborBuoys[i];
                const minDist = b.radius + radius;
                const dx = curX - b.x;
                const dz = curZ - b.z;
                const distSq = dx * dx + dz * dz;
                if (distSq < minDist * minDist && distSq > 1e-6) {
                    const dist = Math.sqrt(distSq);
                    const pen = minDist - dist;
                    curX += (dx / dist) * pen;
                    curZ += (dz / dist) * pen;
                }
            }
        }

        return {
            collided,
            x: curX,
            z: curZ,
            normalX: normX,
            normalZ: normZ,
            penetration: bestPen
        };
    }

    /** Atualiza elementos dinâmicos leves próximos da câmera (bóias de Lorient, anel da doca e feixes dos faróis). */
    public update(dt: number, timeSec: number, resupplyActive: boolean, needsResupply: boolean): void {
        if (!this.dynamicHarborRoot.visible) {
            return;
        }

        const camX = this.world.cameraEye.x;
        const camZ = this.world.cameraEye.z;

        // 1. Feixes giratórios dos faróis (atualizados somente quando dentro do alcance visual)
        const maxBeaconDistSq = (this.blockMaxDrawDist + 100) * (this.blockMaxDrawDist + 100);
        for (let i = 0; i < this.rotatingBeacons.length; i++) {
            const b = this.rotatingBeacons[i];
            const dx = b.x - camX;
            const dz = b.z - camZ;
            const inRange = dx * dx + dz * dz <= maxBeaconDistSq;
            b.node.visible = inRange;
            if (inRange) {
                b.node.rotationY = Phaser.Math.Angle.Wrap(b.node.rotationY + b.speedRad * dt);
            }
        }

        // 2. Bóias do canal de entrada de Lorient
        const maxBuoyAnimDistSq = 820 * 820;
        for (let i = 0; i < this.harborBuoys.length; i++) {
            const buoy = this.harborBuoys[i];
            const dx = buoy.x - camX;
            const dz = buoy.z - camZ;
            if (dx * dx + dz * dz > maxBuoyAnimDistSq) {
                continue;
            }
            buoy.node.y = this.world.getWaveHeightAt(buoy.x, buoy.z);
            buoy.node.rotationZ = Math.sin(timeSec * 1.7 + buoy.phase) * 0.08;
            buoy.node.rotationX = Math.cos(timeSec * 1.4 + buoy.phase) * 0.06;
        }

        // 3. Anel visual discreto de atracação em frente aos bunkers Keroman
        const dxDock = NorthAtlanticMap3D.LORIENT_DOCK_X - camX;
        const dzDock = NorthAtlanticMap3D.LORIENT_DOCK_Z - camZ;
        if (dxDock * dxDock + dzDock * dzDock <= 1050 * 1050) {
            const pulse = 0.5 + 0.5 * Math.sin(timeSec * (resupplyActive ? 8.5 : 3.2));
            const ringCol = resupplyActive ? 0x6dff9e : needsResupply ? 0xffd76e : 0x5ce1e6;
            const ringAlpha = resupplyActive ? 0.58 + pulse * 0.3 : 0.28 + pulse * 0.24;

            for (let i = 0; i < this.dockRingSegments.length; i++) {
                const seg = this.dockRingSegments[i];
                seg.y = this.world.getWaveHeightAt(seg.x, seg.z) + 0.18;
                seg.color = ringCol;
                seg.alpha = ringAlpha;
            }
        }
    }

    // =========================================================================
    // CONSTRUÇÃO MODULAR DAS COSTAS LOW-POLY
    // (Toda base desce abaixo de y = -6m e toda superfície seca fica acima de y = +1.6m)
    // =========================================================================

    private buildAmericanCoast(): void {
        const shoreX = -NorthAtlanticMap3D.HALF_WIDTH; // -1512 m
        const rootOriginX = this.usCoastRoot.x;

        // Colisão continental principal a oeste da praia
        this.landBoxes.push({
            minX: shoreX - 950,
            maxX: shoreX - 18,
            minZ: -1450,
            maxZ: 1450
        });

        const sandColors = [0xc9b37e, 0xbfa872, 0xd1bc88];
        const hillColors = [0x536a3c, 0x485e34, 0x5f7545, 0x3f542e];

        // 11 blocos costeiros Norte–Sul (~245m cada) agrupados no contêiner da Costa Americana
        const segmentCount = 11;
        const zStart = -1350;
        const segLen = 2700 / segmentCount;

        for (let i = 0; i < segmentCount; i++) {
            const z0 = zStart + i * segLen;
            const zm = z0 + segLen * 0.5;
            // Ondulação orgânica da linha de costa (±28m)
            const capeOffset = Math.sin(i * 1.35) * 26 + Math.cos(i * 0.7) * 14;
            const segShoreWorldX = shoreX + capeOffset;
            const localX = segShoreWorldX - rootOriginX;

            // Faixa de areia costeira (y = -6.5m até +1.85m: sempre seca acima das ondas)
            const beachW = 92;
            const beach = new Node3D('map-unit-box', sandColors[i % sandColors.length])
                .setPosition(localX - beachW * 0.5, (-6.5 + 1.85) * 0.5, zm)
                .setScale(beachW, 1.85 - -6.5, segLen + 14);
            beach.maxDrawDist = this.blockMaxDrawDist;
            beach.cullRadius = 175;
            this.usCoastRoot.add(beach);

            // Colina baixa verde-oliva imediatamente atrás da praia (y = -6.5m até +11..19m)
            const hillH = 11 + ((i * 5) % 9);
            const hillW = 190;
            const foreHill = new Node3D('map-hill-prism', hillColors[i % hillColors.length])
                .setPosition(localX - 58 - hillW * 0.5, 0, zm)
                .setScale(hillW, hillH / 14, segLen + 26);
            foreHill.maxDrawDist = this.blockMaxDrawDist;
            foreHill.cullRadius = 210;
            this.usCoastRoot.add(foreHill);

            // Segunda crista interior mais alta dando profundidade continental (y = -6.5m até +18..28m)
            const backH = 19 + ((i * 7) % 10);
            const backHill = new Node3D('map-hill-prism', hillColors[(i + 2) % hillColors.length])
                .setPosition(localX - 210 - 150, 0, zm + 24)
                .setScale(290, backH / 14, segLen + 45);
            backHill.maxDrawDist = this.blockMaxDrawDist;
            backHill.cullRadius = 260;
            this.usCoastRoot.add(backHill);

            // Promontório circular de colisão nas pontas mais avançadas
            if (capeOffset > 10) {
                const cx = segShoreWorldX - 24;
                this.landCircles.push({ x: cx, z: zm, radius: 42 });
                this.projectileObstacles.push({ x: cx, z: zm, radius: 38 });
            }
        }

        // 2 Faróis Low-Poly icônicos na Costa Americana (Norte e Sul)
        this.addLighthouse(
            this.usCoastRoot,
            shoreX + 12,
            -420,
            0xe9eef2,
            0xb83a30,
            1.15
        );
        this.addLighthouse(
            this.usCoastRoot,
            shoreX + 16,
            370,
            0xf0ede4,
            0x242c34,
            -0.95
        );
    }

    private buildBritishCoast(): void {
        const shoreX = NorthAtlanticMap3D.HALF_WIDTH; // +1512 m
        const rootOriginX = this.ukCoastRoot.x;
        const rootOriginZ = this.ukCoastRoot.z;

        // Massa continental britânica (Norte do Canal da Mancha: z de -1420 até -215)
        this.landBoxes.push({
            minX: shoreX + 14,
            maxX: shoreX + 960,
            minZ: -1450,
            maxZ: -225
        });

        const chalkColors = [0xdde3e8, 0xd1d9df, 0xe5eaee];
        const turfColors = [0x4e7142, 0x587c4b, 0x45663a];

        const zMin = -1360;
        const zMax = -220;
        const segCount = 6;
        const segLen = (zMax - zMin) / segCount;

        for (let i = 0; i < segCount; i++) {
            const z0 = zMin + i * segLen;
            const zmWorld = z0 + segLen * 0.5;
            const zmLocal = zmWorld - rootOriginZ;
            const jut = Math.cos(i * 1.2) * 22;
            const cliffFaceWorldX = shoreX + jut;
            const localX = cliffFaceWorldX - rootOriginX;

            const cliffTopY = 26 + ((i * 5) % 11); // 26m a 36m (falésias altas estilo Dover/Cornualha)
            const cliffDepthX = 165;

            // Parede vertical clara/esbranquiçada da falésia (base y = -8m até cliffTopY)
            const chalkBlock = new Node3D('map-cliff-block', chalkColors[i % chalkColors.length])
                .setPosition(localX + cliffDepthX * 0.5, 0, zmLocal)
                .setScale(cliffDepthX, cliffTopY / 24, segLen + 16);
            chalkBlock.maxDrawDist = this.blockMaxDrawDist;
            chalkBlock.cullRadius = 210;
            this.ukCoastRoot.add(chalkBlock);

            // Topo gramado verde britânico acima da falésia (sempre muito acima das ondas)
            const turfCap = new Node3D('map-unit-box', turfColors[i % turfColors.length])
                .setPosition(localX + cliffDepthX * 0.5 + 16, cliffTopY + 1.8, zmLocal)
                .setScale(cliffDepthX + 26, 3.6, segLen + 12);
            turfCap.maxDrawDist = this.blockMaxDrawDist;
            turfCap.cullRadius = 210;
            this.ukCoastRoot.add(turfCap);

            // Planalto interior britânico
            const downs = new Node3D('map-hill-prism', turfColors[(i + 1) % turfColors.length])
                .setPosition(localX + 290, 0, zmLocal)
                .setScale(280, (cliffTopY + 10) / 14, segLen + 35);
            downs.maxDrawDist = this.blockMaxDrawDist;
            downs.cullRadius = 250;
            this.ukCoastRoot.add(downs);

            this.landCircles.push({ x: cliffFaceWorldX + 26, z: zmWorld, radius: 44 });
            this.projectileObstacles.push({ x: cliffFaceWorldX + 22, z: zmWorld, radius: 40 });
        }

        // Ponta sudoeste rochosa da Cornualha (Land's End) marcando a entrada norte do Canal
        const headWorldX = shoreX - 8;
        const headWorldZ = -222;
        const headland = new Node3D('map-cliff-block', 0x8b96a0)
            .setPosition(headWorldX - rootOriginX + 42, 0, headWorldZ - rootOriginZ)
            .setScale(88, 19 / 24, 78);
        headland.maxDrawDist = this.blockMaxDrawDist;
        headland.cullRadius = 120;
        this.ukCoastRoot.add(headland);

        this.landCircles.push({ x: headWorldX + 34, z: headWorldZ, radius: 48 });
        this.projectileObstacles.push({ x: headWorldX + 34, z: headWorldZ, radius: 45 });

        this.addLighthouse(
            this.ukCoastRoot,
            headWorldX + 16,
            headWorldZ - 8,
            0xf0f4f7,
            0xc83e34,
            1.45
        );
    }

    private buildFrenchCoastAndLorient(): void {
        const shoreX = NorthAtlanticMap3D.HALF_WIDTH; // +1512 m
        const bayZ = NorthAtlanticMap3D.LORIENT_BAY_Z; // +450 m
        const bayHalfSpanZ = 135; // Baía aberta entre z = +315 e z = +585
        const bayQuayWorldX = shoreX + 126; // +1638 m (parede do cais dos bunkers Keroman)

        const rootOriginX = this.franceCoastRoot.x;
        const rootOriginZ = this.franceCoastRoot.z;

        // Colisão costeira da Bretanha ao Norte da baía de Lorient (z = +95 .. +315)
        this.landBoxes.push({
            minX: shoreX + 10,
            maxX: shoreX + 950,
            minZ: 95,
            maxZ: bayZ - bayHalfSpanZ
        });
        // Colisão costeira ao Sul da baía de Lorient (z = +585 .. +1450)
        this.landBoxes.push({
            minX: shoreX + 10,
            maxX: shoreX + 950,
            minZ: bayZ + bayHalfSpanZ,
            maxZ: 1450
        });
        // Colisão do fundo da baía / cais dos bunkers Keroman (x >= bayQuayWorldX)
        this.landBoxes.push({
            minX: bayQuayWorldX,
            maxX: shoreX + 950,
            minZ: bayZ - bayHalfSpanZ - 20,
            maxZ: bayZ + bayHalfSpanZ + 20
        });

        // 1. Falésias rochosas baixas da Bretanha ao Norte da baía (z = +95 .. +315)
        this.addFrenchRockySection(shoreX, 100, bayZ - bayHalfSpanZ, 2);

        // 2. Costa rochosa ao Sul da baía (z = +585 .. +1365)
        this.addFrenchRockySection(shoreX, bayZ + bayHalfSpanZ, 1365, 5);

        // 3. Molhes/quebra-mares de proteção flanqueando a boca da baía de Lorient (y = -7m até +3.4m)
        for (const side of [-1, 1] as const) {
            const moleZ = bayZ + side * (bayHalfSpanZ - 8);
            const moleWorldX = shoreX - 16;
            const mole = new Node3D('map-unit-box', 0x566068)
                .setPosition(moleWorldX - rootOriginX + 36, (-7 + 3.4) * 0.5, moleZ - rootOriginZ)
                .setScale(92, 10.4, 22);
            mole.maxDrawDist = this.blockMaxDrawDist;
            mole.cullRadius = 95;

            // Farolete de entrada do molhe
            const post = new Node3D('map-cyl-8', 0x2b333a)
                .setPosition(moleWorldX - rootOriginX - 4, 4.9, moleZ - rootOriginZ)
                .setScale(1.1, 3.2, 1.1);
            post.maxDrawDist = 1100;
            const lampColor = side < 0 ? 0xff5e52 : 0x5cff98;
            const lamp = new Node3D('map-cyl-8', lampColor)
                .setPosition(moleWorldX - rootOriginX - 4, 6.8, moleZ - rootOriginZ)
                .setScale(1.35, 1.1, 1.35);
            lamp.unlit = true;
            lamp.maxDrawDist = 1350;

            this.franceCoastRoot.add([mole, post, lamp]);
            this.landCircles.push({ x: moleWorldX + 18, z: moleZ, radius: 20 });
            this.projectileObstacles.push({ x: moleWorldX + 18, z: moleZ, radius: 18 });
        }

        // 4. Cais de concreto e Complexo de Bunkers Keroman (Lorient) no fundo da baía
        const quayLocalX = bayQuayWorldX - rootOriginX;
        const bayLocalZ = bayZ - rootOriginZ;

        // Plataforma do cais (y = -8m até +2.4m)
        const quayPlatform = new Node3D('map-unit-box', 0x62696e)
            .setPosition(quayLocalX + 120, (-8 + 2.4) * 0.5, bayLocalZ)
            .setScale(240, 10.4, bayHalfSpanZ * 2 + 40);
        quayPlatform.maxDrawDist = this.blockMaxDrawDist;
        quayPlatform.cullRadius = 230;

        // Colinas suaves interiores da França atrás da base de Lorient
        const inlandBackdrop = new Node3D('map-hill-prism', 0x4b5c42)
            .setPosition(quayLocalX + 310, 0, bayLocalZ)
            .setScale(280, 19 / 14, bayHalfSpanZ * 2 + 120);
        inlandBackdrop.maxDrawDist = this.blockMaxDrawDist;
        inlandBackdrop.cullRadius = 260;

        // Bloco principal monumental de concreto armado Keroman I/III (y = -6m até +17.5m)
        const bunkerW = 108;
        const bunkerLenZ = 176;
        const bunkerBody = new Node3D('map-unit-box', 0x787f84)
            .setPosition(quayLocalX + 58, (-6 + 15.6) * 0.5, bayLocalZ)
            .setScale(bunkerW, 21.6, bunkerLenZ);
        bunkerBody.maxDrawDist = this.blockMaxDrawDist;
        bunkerBody.cullRadius = 180;

        // Laje superior anti-bomba espessa saliente ("Fangrost" Keroman, y = +15.6m até +19.4m)
        const bunkerRoof = new Node3D('map-unit-box', 0x8a9196)
            .setPosition(quayLocalX + 56, 17.5, bayLocalZ)
            .setScale(bunkerW + 10, 3.8, bunkerLenZ + 8);
        bunkerRoof.maxDrawDist = this.blockMaxDrawDist;
        bunkerRoof.cullRadius = 185;

        this.franceCoastRoot.add([quayPlatform, inlandBackdrop, bunkerBody, bunkerRoof]);

        // 4 Baias escuras (alvéolos de U-Boot) voltadas para Oeste na linha d'água + pilares de concreto
        const penCount = 4;
        const penSpacingZ = 38;
        const startPenZ = bayLocalZ - ((penCount - 1) * penSpacingZ) * 0.5;
        for (let p = 0; p < penCount; p++) {
            const pz = startPenZ + p * penSpacingZ;
            const darkPortal = new Node3D('map-unit-box', 0x131b21)
                .setPosition(quayLocalX + 3.2, 4.2, pz)
                .setScale(5.5, 11.2, 22);
            darkPortal.maxDrawDist = 1350;
            darkPortal.cullRadius = 28;

            const lintelLamp = new Node3D('map-unit-box', 0xffd98a)
                .setPosition(quayLocalX + 1.2, 10.6, pz)
                .setScale(2.2, 0.9, 6.5);
            lintelLamp.unlit = true;
            lintelLamp.maxDrawDist = 1200;

            this.franceCoastRoot.add([darkPortal, lintelLamp]);
        }

        // Torreta de comando / Flak no teto do bunker Keroman
        const flakTower = new Node3D('map-cyl-8', 0x6b7277)
            .setPosition(quayLocalX + 26, 22.0, bayLocalZ - 58)
            .setScale(8.5, 5.4, 8.5);
        flakTower.maxDrawDist = 1350;
        const radarMast = new Node3D('map-cyl-8', 0x3b434a)
            .setPosition(quayLocalX + 26, 27.5, bayLocalZ - 58)
            .setScale(1.1, 8.0, 1.1);
        radarMast.maxDrawDist = 1100;
        this.franceCoastRoot.add([flakTower, radarMast]);

        this.projectileObstacles.push(
            { x: bayQuayWorldX + 28, z: bayZ - 55, radius: 42 },
            { x: bayQuayWorldX + 28, z: bayZ + 55, radius: 42 }
        );

        // 5. Canal de entrada sinalizado pelas bóias reaproveitadas do protótipo
        const channelGateXs = [shoreX - 285, shoreX - 190, shoreX - 95];
        const halfChannelGap = 46;
        for (const gx of channelGateXs) {
            this.createHarborBuoy(gx, bayZ - halfChannelGap, 0xc93b33, 0xff6b5e);
            this.createHarborBuoy(gx, bayZ + halfChannelGap, 0x2d9e5a, 0x6dff9e);
        }

        // 6. Anel visual discreto na água demarcando a zona de atracação/reabastecimento
        const segTotal = 16;
        const r = NorthAtlanticMap3D.LORIENT_DOCK_RADIUS_M;
        for (let i = 0; i < segTotal; i++) {
            const ang = (i / segTotal) * Math.PI * 2;
            const sx = NorthAtlanticMap3D.LORIENT_DOCK_X + Math.cos(ang) * r;
            const sz = NorthAtlanticMap3D.LORIENT_DOCK_Z + Math.sin(ang) * r;
            const seg = new Node3D('map-dock-dash', 0x5ce1e6)
                .setPosition(sx, 0.18, sz)
                .setRotation(0, Math.PI * 0.5 - ang, 0);
            seg.unlit = true;
            seg.alpha = 0.42;
            seg.maxDrawDist = 980;
            seg.cullRadius = 14;
            this.dynamicHarborRoot.add(seg);
            this.dockRingSegments.push(seg);
        }
    }

    private addFrenchRockySection(
        shoreX: number,
        zStart: number,
        zEnd: number,
        segments: number
    ): void {
        const rootOriginX = this.franceCoastRoot.x;
        const rootOriginZ = this.franceCoastRoot.z;
        const segLen = (zEnd - zStart) / segments;
        const rockColors = [0x4c565f, 0x57626c, 0x434d56];
        const heathColors = [0x4b5c41, 0x556649];

        for (let i = 0; i < segments; i++) {
            const zmWorld = zStart + (i + 0.5) * segLen;
            const zmLocal = zmWorld - rootOriginZ;
            const jut = Math.sin(i * 1.6 + zStart * 0.01) * 18;
            const faceWorldX = shoreX + jut;
            const localX = faceWorldX - rootOriginX;

            const rockTopY = 8.5 + ((i * 3) % 6); // Costa rochosa mais baixa (8.5m a 13.5m)
            const rockBlock = new Node3D('map-cliff-block', rockColors[i % rockColors.length])
                .setPosition(localX + 75, 0, zmLocal)
                .setScale(150, rockTopY / 24, segLen + 14);
            rockBlock.maxDrawDist = this.blockMaxDrawDist;
            rockBlock.cullRadius = 195;

            const heathHill = new Node3D('map-hill-prism', heathColors[i % heathColors.length])
                .setPosition(localX + 235, 0, zmLocal)
                .setScale(240, (rockTopY + 7) / 14, segLen + 28);
            heathHill.maxDrawDist = this.blockMaxDrawDist;
            heathHill.cullRadius = 230;

            this.franceCoastRoot.add([rockBlock, heathHill]);
            this.landCircles.push({ x: faceWorldX + 24, z: zmWorld, radius: 36 });
            this.projectileObstacles.push({ x: faceWorldX + 20, z: zmWorld, radius: 32 });
        }
    }

    private addLighthouse(
        regionRoot: Node3D,
        worldX: number,
        worldZ: number,
        towerColor: number,
        bandColor: number,
        beamSpeedRad: number
    ): void {
        const lx = worldX - regionRoot.x;
        const lz = worldZ - regionRoot.z;

        // Pedestal rochoso (y = -7m até +3.5m)
        const baseRock = new Node3D('map-cyl-8', 0x525b63)
            .setPosition(lx, (-7 + 3.5) * 0.5, lz)
            .setScale(14, 10.5, 14);
        baseRock.maxDrawDist = this.blockMaxDrawDist;
        baseRock.cullRadius = 24;

        // Torre cônica low-poly
        const towerLower = new Node3D('map-lighthouse-cone', towerColor)
            .setPosition(lx, 9.5, lz)
            .setScale(4.2, 12.0, 4.2);
        towerLower.maxDrawDist = this.blockMaxDrawDist;

        const towerBand = new Node3D('map-cyl-8', bandColor)
            .setPosition(lx, 17.2, lz)
            .setScale(2.9, 4.2, 2.9);
        towerBand.maxDrawDist = this.blockMaxDrawDist;

        const lanternGallery = new Node3D('map-cyl-8', 0x1f262d)
            .setPosition(lx, 20.3, lz)
            .setScale(3.3, 2.0, 3.3);
        lanternGallery.maxDrawDist = this.blockMaxDrawDist;

        const beaconLamp = new Node3D('map-cyl-8', 0xfff2a8)
            .setPosition(lx, 22.2, lz)
            .setScale(2.2, 2.4, 2.2);
        beaconLamp.unlit = true;
        beaconLamp.maxDrawDist = this.blockMaxDrawDist;

        const cap = new Node3D('map-lighthouse-cone', bandColor)
            .setPosition(lx, 24.4, lz)
            .setScale(2.8, 2.4, 2.8);
        cap.maxDrawDist = this.blockMaxDrawDist;

        regionRoot.add([baseRock, towerLower, towerBand, lanternGallery, beaconLamp, cap]);

        // Feixe luminoso rotativo duplo (no contêiner dinâmico para não descongelar a costa estática)
        const beamPivot = new Node3D(null).setPosition(worldX, 22.2, worldZ);
        const beamA = new Node3D('map-lighthouse-beam', 0xfff3ad);
        beamA.unlit = true;
        beamA.doubleSided = true;
        beamA.alpha = 0.16;
        const beamB = new Node3D('map-lighthouse-beam', 0xfff3ad).setRotation(0, Math.PI, 0);
        beamB.unlit = true;
        beamB.doubleSided = true;
        beamB.alpha = 0.16;
        beamPivot.add([beamA, beamB]);
        this.dynamicHarborRoot.add(beamPivot);

        this.rotatingBeacons.push({
            node: beamPivot,
            x: worldX,
            z: worldZ,
            speedRad: beamSpeedRad
        });

        this.landCircles.push({ x: worldX, z: worldZ, radius: 16 });
        this.projectileObstacles.push({ x: worldX, z: worldZ, radius: 15 });
    }

    private createHarborBuoy(
        x: number,
        z: number,
        bodyColor: number,
        lampColor: number
    ): void {
        const container = new Node3D(null).setPosition(x, 0, z);
        container.cullRadius = 4;
        container.maxDrawDist = 820;

        const floatBase = new Node3D('env-buoy-float', bodyColor).setPosition(0, 0.2, 0);
        const tower = new Node3D('env-buoy-tower', bodyColor).setPosition(0, 1.45, 0);
        tower.maxDrawDist = 480;
        const lamp = new Node3D('env-buoy-lamp', lampColor).setPosition(0, 2.55, 0);
        lamp.unlit = true;
        lamp.maxDrawDist = 560;

        container.add([floatBase, tower, lamp]);
        this.dynamicHarborRoot.add(container);

        this.harborBuoys.push({
            node: container,
            x,
            z,
            phase: Math.random() * Math.PI * 2,
            radius: 1.6
        });
    }

    private registerGeometries(): void {
        const w = this.world;
        if (w.hasGeometry('map-unit-box')) {
            return;
        }

        w.registerGeometry('map-unit-box', buildBox(1, 1, 1));
        w.registerGeometry('map-cyl-8', buildCylinderY(1, 1, 1, 8));
        w.registerGeometry('map-lighthouse-cone', buildCylinderY(0.62, 1.0, 1, 8));
        w.registerGeometry('map-lighthouse-beam', buildSectorFanXZ(3.2, 95, 0.16, 5, 0.12));
        w.registerGeometry('map-dock-dash', buildBox(14, 0.16, 2.2));

        // Prisma de colina costeira: base garantida abaixo de y = -7m e cume seco em y = +14m
        w.registerGeometry(
            'map-hill-prism',
            buildConvexExtrudeY(
                [
                    [-0.5, -0.5],
                    [0.5, -0.44],
                    [0.46, 0.44],
                    [-0.48, 0.5]
                ],
                -7.0,
                14.0
            )
        );

        // Bloco chanfrado de falésia costeira: base profunda em y = -12m e topo em y = +24m
        w.registerGeometry(
            'map-cliff-block',
            buildConvexExtrudeY(
                [
                    [-0.5, -0.48],
                    [0.5, -0.5],
                    [0.5, 0.5],
                    [-0.46, 0.48]
                ],
                -12.0,
                24.0
            )
        );

        // Geometrias das bóias de canal (reaproveitadas do protótipo)
        if (!w.hasGeometry('env-buoy-float')) {
            w.registerGeometry('env-buoy-float', buildCylinderY(0.85, 0.6, 0.95, 10));
            w.registerGeometry('env-buoy-tower', buildCylinderY(0.24, 0.58, 1.8, 8));
            w.registerGeometry('env-buoy-lamp', buildCylinderY(0.3, 0.3, 0.4, 8));
        }
    }
}
