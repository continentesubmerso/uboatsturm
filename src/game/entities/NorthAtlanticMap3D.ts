import Phaser from 'phaser';
import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import {
    buildBox,
    buildCoastTerrainMeshes,
    buildConvexExtrudeY,
    buildCylinderY,
    buildSectorFanXZ
} from '../engine3d/Geometry3D';
import type { AtlanticZoneId } from '../GameTypes';
import type { ObstacleCircle } from './TorpedoSystem';
import { Submarine3D } from './Submarine3D';
import {
    ATLANTIC_GEO,
    getAtlanticZoneAt,
    isInsideLorientDock,
    isInsideLorientSafeZone
} from './AtlanticGeography';
import { NORTH_ATLANTIC_THEATER } from '../world/NorthAtlanticTheater';
import {
    getTheaterZoneAt,
    isInsideTheaterHarborDock,
    isInsideTheaterHarborSafeZone,
    isPointOnTheaterLand,
    resolveTheaterCircleCollision,
    type TheaterCollisionOut,
    type TheaterConfig
} from '../world/TheaterConfig';



interface CoastalCollisionResult {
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
    public static readonly WORLD_WIDTH = ATLANTIC_GEO.WORLD_WIDTH; // 3024 m
    public static readonly HALF_WIDTH = ATLANTIC_GEO.HALF_WIDTH; // 1512 m
    /** Limite Norte–Sul confortável do corredor de patrulha (±35% de worldWidth) */
    public static readonly PATROL_HALF_Z = NorthAtlanticMap3D.WORLD_WIDTH * 0.35; // ~1058.4 m

    /** Fronteiras das 3 zonas dinâmicas no eixo X (-25% e +25% de worldWidth) */
    public static readonly ZONE_WEST_X = ATLANTIC_GEO.ZONE_WEST_X;
    public static readonly ZONE_EAST_X = ATLANTIC_GEO.ZONE_EAST_X;

    /** Coordenadas da Baía e Bunkers Keroman de Lorient (Sudeste) */
    public static readonly LORIENT_BAY_Z = ATLANTIC_GEO.LORIENT_BAY_Z;
    public static readonly LORIENT_DOCK_X = ATLANTIC_GEO.LORIENT_DOCK_X;
    public static readonly LORIENT_DOCK_Z = ATLANTIC_GEO.LORIENT_DOCK_Z;
    public static readonly LORIENT_DOCK_RADIUS_M = BALANCE_CONFIG.lorient.dockRingRadiusM;
    public static readonly LORIENT_SAFE_RADIUS_M = BALANCE_CONFIG.lorient.safeZoneRadiusM;

    private readonly world: ArcadeWorld3D;
    private readonly theater: TheaterConfig;
    private readonly blockMaxDrawDist: number;

    // Contêineres regionais com poda hierárquica
    private readonly coastRoot: Node3D;
    private readonly lorientHarborRoot: Node3D;
    private readonly dynamicHarborRoot: Node3D;

    private readonly harborBuoys: HarborBuoy[] = [];
    private readonly harborColliders: Array<{ x: number; z: number; radius: number }> = [];
    private readonly dockRingSegments: Node3D[] = [];
    private readonly rotatingBeacons: RotatingBeacon[] = [];

    // Primitivas 2D de colisão costeira no plano XZ
    private readonly projectileObstacles: ObstacleCircle[] = [];
    private readonly collisionOut: TheaterCollisionOut = {
        collided: false,
        x: 0,
        z: 0,
        normalX: 0,
        normalZ: 0,
        penetration: 0
    };

    constructor(world: ArcadeWorld3D, theater: TheaterConfig = NORTH_ATLANTIC_THEATER) {
        this.world = world;
        this.theater = theater;
        // Alinhado logo além de fogFarSurface para que blocos surjam 100% dissolvidos na névoa e tenham custo zero em alto-mar
        this.blockMaxDrawDist = world.fogFarSurface + 180;

        const proj = theater.colliders.projectileObstacles;
        for (let i = 0; i < proj.length; i += 3) {
            this.projectileObstacles.push({
                x: proj[i],
                z: proj[i + 1],
                radius: proj[i + 2]
            });
        }

        this.registerGeometries();

        this.coastRoot = world.addContainer(0, 0, 0);
        this.lorientHarborRoot = world.addContainer(0, 0, 0);
        this.dynamicHarborRoot = world.addContainer(0, 0, 0);

        this.buildCoastPolygons3D();
        this.buildLandmarks3D();
        this.buildLorientHarbor();

        // Congela matrizes 4x4 de todas as massas terrestres estáticas (0 multiplicações de matriz por frame)
        this.coastRoot.freezeStaticSubtree();
        this.lorientHarborRoot.freezeStaticSubtree();
    }

    public setHiddenInDeep(isDeep: boolean): void {
        this.coastRoot.visible = !isDeep;
        this.lorientHarborRoot.visible = !isDeep;
        this.dynamicHarborRoot.visible = !isDeep;
    }

    public getProjectileObstacles(): ObstacleCircle[] {
        return this.projectileObstacles;
    }

    /** Determina a zona tática atual do Atlântico Norte a partir de `(x, z)`. */
    public getZoneAt(x: number, z: number): { id: AtlanticZoneId; label: string } {
        return this.theater.harbors.length > 0
            ? getTheaterZoneAt(this.theater, x, z)
            : getAtlanticZoneAt(x, z);
    }

    public getDistanceToLorient(x: number, z: number): number {
        const h = this.theater.harbors[0];
        const dx = (h ? h.dockX : NorthAtlanticMap3D.LORIENT_DOCK_X) - x;
        const dz = (h ? h.dockZ : NorthAtlanticMap3D.LORIENT_DOCK_Z) - z;
        return Math.hypot(dx, dz);
    }

    public getBearingToLorientDeg(x: number, z: number): number {
        const h = this.theater.harbors[0];
        const dx = (h ? h.dockX : NorthAtlanticMap3D.LORIENT_DOCK_X) - x;
        const dz = (h ? h.dockZ : NorthAtlanticMap3D.LORIENT_DOCK_Z) - z;
        return Phaser.Math.Wrap(Phaser.Math.RadToDeg(Math.atan2(dx, -dz)), 0, 360);
    }

    public isInsideLorientSafeZone(x: number, z: number, extraMarginM = 0): boolean {
        return this.theater.harbors.length > 0
            ? isInsideTheaterHarborSafeZone(this.theater, x, z, extraMarginM)
            : isInsideLorientSafeZone(x, z, extraMarginM);
    }

    public isInsideLorientDock(x: number, z: number): boolean {
        return this.theater.harbors.length > 0
            ? isInsideTheaterHarborDock(this.theater, x, z)
            : isInsideLorientDock(x, z);
    }

    /** Verifica se um ponto `(x, z)` está sobre terra firme (para impacto de projéteis/torpedos e spawn seguro). */
    public isPointOnLand(x: number, z: number, margin = 0): boolean {
        return isPointOnTheaterLand(this.theater, x, z, margin);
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
        const res = resolveTheaterCircleCollision(this.theater, x, z, radius, this.collisionOut);
        let curX = res.x;
        let curZ = res.z;
        let collided = res.collided;
        let normalX = res.normalX;
        let normalZ = res.normalZ;
        let penetration = res.penetration;

        for (let i = 0; i < this.harborColliders.length; i++) {
            const hc = this.harborColliders[i];
            const minDist = hc.radius + radius;
            const dx = curX - hc.x;
            const dz = curZ - hc.z;
            const distSq = dx * dx + dz * dz;
            if (distSq < minDist * minDist && distSq > 1e-6) {
                const dist = Math.sqrt(distSq);
                const pen = minDist - dist;
                const nx = dx / dist;
                const nz = dz / dist;
                curX += nx * pen;
                curZ += nz * pen;
                collided = true;
                if (pen > penetration) {
                    penetration = pen;
                    normalX = nx;
                    normalZ = nz;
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

        const out = this.collisionOut;
        out.collided = collided;
        out.x = curX;
        out.z = curZ;
        out.normalX = normalX;
        out.normalZ = normalZ;
        out.penetration = penetration;
        return out;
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

    private buildLorientHarbor(): void {
        const harbor = this.theater.harbors[0];
        const dockX = harbor ? harbor.dockX : NorthAtlanticMap3D.LORIENT_DOCK_X;
        const dockZ = harbor ? harbor.dockZ : NorthAtlanticMap3D.LORIENT_DOCK_Z;
        const headingDeg = harbor?.headingDeg ?? 225;
        const rad = Phaser.Math.DegToRad(headingDeg);
        // Vetor que aponta para o mar aberto a partir da doca
        const seaX = Math.sin(rad);
        const seaZ = -Math.cos(rad);
        // Vetor perpendicular (bombordo/estibordo do canal)
        const perpX = -seaZ;
        const perpZ = seaX;

        // Complexo de Bunkers Keroman (Lorient, 1942) avançado para a linha d'água com eixo local -X voltado para o mar
        const bunkerGroup = new Node3D(null)
            .setPosition(dockX + seaX * 36, 0, dockZ + seaZ * 36)
            .setRotation(0, -rad - Math.PI * 0.5, 0);
        bunkerGroup.maxDrawDist = this.blockMaxDrawDist;
        bunkerGroup.cullRadius = 290;

        // 1. Cais principal e molhes laterais (bombordo/estibordo) com balizadores de entrada
        const quayPlatform = new Node3D('map-unit-box', 0x5e666c)
            .setPosition(62, (-8 + 2.4) * 0.5, 0)
            .setScale(156, 10.4, 240);
        quayPlatform.maxDrawDist = this.blockMaxDrawDist;
        quayPlatform.cullRadius = 210;
        bunkerGroup.add(quayPlatform);

        for (const side of [-1, 1] as const) {
            const moleZ = side * 106;
            const mole = new Node3D('map-unit-box', 0x596167)
                .setPosition(28, (-8 + 2.6) * 0.5, moleZ)
                .setScale(108, 10.6, 22);
            mole.maxDrawDist = this.blockMaxDrawDist;
            mole.cullRadius = 120;
            bunkerGroup.add(mole);

            // Cabeço de amarração + farolete de entrada do molhe
            const beaconPost = new Node3D('map-cyl-8', 0x3b4248)
                .setPosition(-22, 4.4, moleZ)
                .setScale(1.6, 3.6, 1.6);
            beaconPost.maxDrawDist = 1350;
            const beaconLamp = new Node3D('map-cyl-8', side < 0 ? 0xff6b5e : 0x6dff9e)
                .setPosition(-22, 6.7, moleZ)
                .setScale(1.8, 1.3, 1.8);
            beaconLamp.unlit = true;
            beaconLamp.maxDrawDist = 1350;
            bunkerGroup.add([beaconPost, beaconLamp]);
        }

        // 2. Núcleo traseiro do bunker + 5 pilares divisores (4 docas molhadas recuadas)
        const bunkerLenZ = 176;
        const bunkerRearCore = new Node3D('map-unit-box', 0x687076)
            .setPosition(85, (-6 + 15.8) * 0.5, 0)
            .setScale(54, 21.8, bunkerLenZ);
        bunkerRearCore.maxDrawDist = this.blockMaxDrawDist;
        bunkerRearCore.cullRadius = 180;
        bunkerGroup.add(bunkerRearCore);

        const penCount = 4;
        const penSpacingZ = 38;
        const pierCount = penCount + 1;
        const startPierZ = -((pierCount - 1) * penSpacingZ) * 0.5;
        for (let i = 0; i < pierCount; i++) {
            const pz = startPierZ + i * penSpacingZ;
            const pier = new Node3D('map-unit-box', 0x5b6369)
                .setPosition(31, (-6 + 15.8) * 0.5, pz)
                .setScale(54, 21.8, 13);
            pier.maxDrawDist = this.blockMaxDrawDist;
            pier.cullRadius = 90;
            bunkerGroup.add(pier);
        }

        // 4 baias recuadas com interior escuro, verga blindada chanfrada e lâmpada industrial
        const startPenZ = -((penCount - 1) * penSpacingZ) * 0.5;
        for (let p = 0; p < penCount; p++) {
            const pz = startPenZ + p * penSpacingZ;
            const darkInterior = new Node3D('map-unit-box', 0x11181e)
                .setPosition(56, 4.6, pz)
                .setScale(6, 11.4, 24);
            darkInterior.maxDrawDist = 1400;
            darkInterior.cullRadius = 30;

            const blastLintel = new Node3D('map-unit-box', 0x3d444b)
                .setPosition(10, 12.6, pz)
                .setScale(14, 4.6, 25);
            blastLintel.maxDrawDist = 1400;
            blastLintel.cullRadius = 30;

            const lintelLamp = new Node3D('map-unit-box', 0xffd98a)
                .setPosition(2.5, 11.4, pz)
                .setScale(1.6, 0.9, 7.5);
            lintelLamp.unlit = true;
            lintelLamp.maxDrawDist = 1250;

            bunkerGroup.add([darkInterior, blastLintel, lintelLamp]);
        }

        // 3. Teto bomb-proof escalonado (Fangrost) com nervuras longitudinais e parapeito
        const bunkerRoof = new Node3D('map-unit-box', 0x7b8389)
            .setPosition(58, 17.6, 0)
            .setScale(116, 3.6, bunkerLenZ + 8);
        bunkerRoof.maxDrawDist = this.blockMaxDrawDist;
        bunkerRoof.cullRadius = 185;
        bunkerGroup.add(bunkerRoof);

        for (let r = -2; r <= 2; r++) {
            const rib = new Node3D('map-unit-box', 0x6f777d)
                .setPosition(58, 20.1, r * 34)
                .setScale(112, 1.5, 8);
            rib.maxDrawDist = 1450;
            bunkerGroup.add(rib);
        }

        const parapetFront = new Node3D('map-unit-box', 0x555d63)
            .setPosition(1.5, 20.1, 0)
            .setScale(3.2, 1.6, bunkerLenZ + 8);
        parapetFront.maxDrawDist = 1450;
        bunkerGroup.add(parapetFront);

        // 4. Duas posições octogonais de Flak nos cantos frontais do teto + torre de comando/rádio
        for (const side of [-1, 1] as const) {
            const fz = side * 68;
            const flakBase = new Node3D('map-cyl-8', 0x636b70)
                .setPosition(14, 21.4, fz)
                .setScale(7.5, 3.8, 7.5);
            flakBase.maxDrawDist = 1350;
            const flakMount = new Node3D('map-cyl-8', 0x2c3339)
                .setPosition(14, 24.0, fz)
                .setScale(2.6, 1.8, 2.6);
            flakMount.maxDrawDist = 1200;
            const flakBarrel = new Node3D('map-unit-box', 0x22282d)
                .setPosition(10.5, 25.0, fz)
                .setRotation(0, 0, -0.35)
                .setScale(6.8, 0.55, 0.55);
            flakBarrel.maxDrawDist = 1200;
            bunkerGroup.add([flakBase, flakMount, flakBarrel]);
        }

        const cmdTower = new Node3D('map-unit-box', 0x5e666c)
            .setPosition(28, 22.8, -18)
            .setScale(16, 7.0, 22);
        cmdTower.maxDrawDist = 1350;
        const cmdSlit = new Node3D('map-unit-box', 0xffe099)
            .setPosition(19.8, 24.2, -18)
            .setScale(0.8, 1.1, 14);
        cmdSlit.unlit = true;
        cmdSlit.maxDrawDist = 1200;
        const radioMast = new Node3D('map-cyl-8', 0x3b434a)
            .setPosition(28, 30.8, -18)
            .setScale(1.0, 9.5, 1.0);
        radioMast.maxDrawDist = 1150;
        const yardarm = new Node3D('map-unit-box', 0x3b434a)
            .setPosition(28, 33.2, -18)
            .setScale(0.6, 0.6, 10);
        yardarm.maxDrawDist = 1150;
        bunkerGroup.add([cmdTower, cmdSlit, radioMast, yardarm]);

        // 5. Guindaste portuário (Hafenkran) no molhe de estibordo + tanques de diesel/oficina a bombordo
        const cranePedestal = new Node3D('map-cyl-8', 0x4b5359)
            .setPosition(4, 6.2, 106)
            .setScale(3.6, 7.2, 3.6);
        cranePedestal.maxDrawDist = 1300;
        const craneCab = new Node3D('map-unit-box', 0x3d444b)
            .setPosition(4, 11.2, 106)
            .setScale(7.5, 4.2, 5.5);
        craneCab.maxDrawDist = 1300;
        const craneJib = new Node3D('map-unit-box', 0x665040)
            .setPosition(-2, 14.2, 106)
            .setRotation(0, 0, -0.48)
            .setScale(16, 1.2, 1.2);
        craneJib.maxDrawDist = 1300;
        bunkerGroup.add([cranePedestal, craneCab, craneJib]);

        for (let t = 0; t < 2; t++) {
            const tank = new Node3D('map-cyl-8', 0x6e757a)
                .setPosition(16 + t * 18, 5.8, -106)
                .setScale(6.2, 6.8, 6.2);
            tank.maxDrawDist = 1300;
            bunkerGroup.add(tank);
        }
        const workshop = new Node3D('map-unit-box', 0x50585e)
            .setPosition(52, 5.2, -106)
            .setScale(24, 5.6, 14);
        workshop.maxDrawDist = 1300;
        bunkerGroup.add(workshop);

        this.lorientHarborRoot.add(bunkerGroup);

        // Colisores circulares sólidos do cais e pilares do bunker Keroman (mantém o anel de docagem livre)
        const baseX = dockX + seaX * 36;
        const baseZ = dockZ + seaZ * 36;
        for (let off = -96; off <= 96; off += 32) {
            this.harborColliders.push({
                x: baseX - seaX * 20 + perpX * off,
                z: baseZ - seaZ * 20 + perpZ * off,
                radius: 20
            });
        }

        // Canal de entrada sinalizado por bóias alinhadas com headingDeg
        const channelDists = [140, 260, 380];
        const halfChannelGap = 46;
        for (const d of channelDists) {
            const cx = dockX + seaX * d;
            const cz = dockZ + seaZ * d;
            this.createHarborBuoy(cx - perpX * halfChannelGap, cz - perpZ * halfChannelGap, 0xc93b33, 0xff6b5e);
            this.createHarborBuoy(cx + perpX * halfChannelGap, cz + perpZ * halfChannelGap, 0x2d9e5a, 0x6dff9e);
        }

        // Anel visual discreto na água demarcando a zona de atracação/reabastecimento
        const segTotal = 16;
        const r = NorthAtlanticMap3D.LORIENT_DOCK_RADIUS_M;
        for (let i = 0; i < segTotal; i++) {
            const ang = (i / segTotal) * Math.PI * 2;
            const sx = dockX + Math.cos(ang) * r;
            const sz = dockZ + Math.sin(ang) * r;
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

    private buildCoastPolygons3D(): void {
        const coast = this.theater.coast;
        const bounds = this.theater.bounds;
        const zSpan = Math.max(1, bounds.maxZ - bounds.minZ);

        const jitterColor = (hex: number, factor: number): number => {
            const r = Phaser.Math.Clamp(Math.round(((hex >> 16) & 0xff) * factor), 0, 255);
            const g = Phaser.Math.Clamp(Math.round(((hex >> 8) & 0xff) * factor), 0, 255);
            const b = Phaser.Math.Clamp(Math.round((hex & 0xff) * factor), 0, 255);
            return (r << 16) | (g << 8) | b;
        };

        for (let i = 0; i < coast.length; i++) {
            const poly = coast[i];
            const bbox = poly.bbox;
            const cx = (bbox[0] + bbox[2]) * 0.5;
            const cz = (bbox[1] + bbox[3]) * 0.5;
            const halfW = (bbox[2] - bbox[0]) * 0.5;
            const halfD = (bbox[3] - bbox[1]) * 0.5;
            const cullRadius = Math.hypot(halfW, halfD) + 12;

            const approxLat = 57.9313 - ((cz - bounds.minZ) / zSpan) * (57.9313 - 41.4558);

            let shoreColor: number;
            let topColor: number;
            let baseTopY: number;
            let reliefAmp: number;
            let shoreTopY: number;
            let shoreInsetM: number;
            let upperInsetM: number;

            if (poly.isArctic || approxLat >= 58) {
                // Groenlândia / extremo norte: ardósia escura na encosta, topos nevados foscos
                shoreColor = 0x46525c;
                topColor = 0xd4e0e8;
                baseTopY = 20.0;
                reliefAmp = 7.0;
                shoreTopY = 4.8;
                shoreInsetM = 14;
                upperInsetM = 24;
            } else if (cx >= -300 && approxLat >= 49.0) {
                // Irlanda / UK / Canal: falésias cinza-escuras com topo verde-musgo/oliva
                shoreColor = 0x545d63;
                topColor = 0x4d663c;
                baseTopY = 13.0;
                reliefAmp = 4.8;
                shoreTopY = 3.2;
                shoreInsetM = 12;
                upperInsetM = 20;
            } else if (cx >= -300) {
                // Bretanha / Lorient / Biscaia: costa mais baixa e verde-oliva/arenosa
                shoreColor = poly.kind === 0 ? 0x8e8368 : 0x6b6a5d;
                topColor = 0x637347;
                baseTopY = 7.5;
                reliefAmp = 3.0;
                shoreTopY = 1.6;
                shoreInsetM = 14;
                upperInsetM = 22;
            } else {
                // US Coast / Canadá: tons terrosos/arenosos/verdes suaves (sem muralha cinza)
                shoreColor = 0x8d8166;
                topColor = 0x5a6b44;
                baseTopY = 8.0;
                reliefAmp = 3.5;
                shoreTopY = 1.6;
                shoreInsetM = 14;
                upperInsetM = 24;
            }

            // Variação sutil determinística (±4%) por polígono para diferenciar ilhas/segmentos vizinhos
            const hash = Math.sin(i * 12.9898 + cx * 0.017 + cz * 0.023);
            const jitter = 1.0 + hash * 0.04;
            shoreColor = jitterColor(shoreColor, jitter);
            topColor = jitterColor(topColor, jitter);

            const shoreKey = `map-coast-${poly.id}-shore`;
            const topKey = `map-coast-${poly.id}-top`;
            if (!this.world.hasGeometry(shoreKey) || !this.world.hasGeometry(topKey)) {
                const relXZ = new Float32Array(poly.xz.length);
                for (let j = 0; j < poly.xz.length; j += 2) {
                    relXZ[j] = poly.xz[j] - cx;
                    relXZ[j + 1] = poly.xz[j + 1] - cz;
                }
                const meshes = buildCoastTerrainMeshes(relXZ, cx, cz, {
                    yBottom: -8,
                    shoreTopY,
                    baseTopY,
                    reliefAmp,
                    shoreInsetM,
                    upperInsetM
                });
                this.world.registerGeometry(shoreKey, meshes.shore);
                this.world.registerGeometry(topKey, meshes.top);
            }

            const shoreNode = new Node3D(shoreKey, shoreColor).setPosition(cx, 0, cz);
            shoreNode.cullRadius = cullRadius;
            shoreNode.maxDrawDist = this.blockMaxDrawDist + cullRadius;
            this.coastRoot.add(shoreNode);

            const topNode = new Node3D(topKey, topColor).setPosition(cx, 0, cz);
            topNode.cullRadius = cullRadius;
            topNode.maxDrawDist = this.blockMaxDrawDist + cullRadius;
            this.coastRoot.add(topNode);
        }
    }

    private buildLandmarks3D(): void {
        const landmarks = this.theater.landmarks;
        if (!landmarks) return;
        for (let i = 0; i < landmarks.length; i++) {
            const lm = landmarks[i];
            if (lm.kind === 'lighthouse') {
                this.addLighthouse(
                    this.coastRoot,
                    lm.x,
                    lm.z,
                    0xf0f4f7,
                    i % 2 === 0 ? 0xc83e34 : 0x242c34,
                    1.25
                );
            }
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
