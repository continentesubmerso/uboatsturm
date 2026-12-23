import { ArcadeWorld3D, Node3D } from '../engine3d/ArcadeWorld3D';
import {
    buildBox,
    buildConvexExtrudeY,
    buildCylinderY,
    buildEllipticalHullZ
} from '../engine3d/Geometry3D';
import { MAX_EMBLEM_PRIMS } from '../config/emblemConfig';

const DECK_GUN_MODEL_SCALE = 1.15;
const GUN_MOUNT_Y = 1.52;
const GUN_MOUNT_Z = -10.8;
const GUN_TRUNNION_LOCAL_Y = 0.94;
const GUN_TRUNNION_LOCAL_Z = -0.06;
const PERI_MAST_RETRACTED_Y = 2.32;

export interface SubmarineMeshRefs {
    rudderPivot: Node3D;
    portProp: Node3D;
    stbdProp: Node3D;
    forePlanes: Node3D;
    aftPlanes: Node3D;
    gunGroup: Node3D;
    gunShieldStarboardNode: Node3D;
    gunElevationPivot: Node3D;
    gunBarrelNode: Node3D;
    gunCrankWheelNode: Node3D;
    periscopeMastNode: Node3D;
    periscopeHeadPivot: Node3D;
    obsPeriscopeNode: Node3D;
    flakMountGroup: Node3D;
    flakBarrelPivot: Node3D;
    flakMuzzleFlashNode: Node3D;
    emblemAnchorPort: Node3D;
    emblemAnchorStbd: Node3D;
    emblemPlatePort: Node3D;
    emblemPlateStbd: Node3D;
    emblemPrimsPort: Node3D[];
    emblemPrimsStbd: Node3D[];
}

export function buildTypeVIICSubmarine(
    world: ArcadeWorld3D,
    hullTiltNode: Node3D
): SubmarineMeshRefs {
    const assembler = new TypeVIICMeshAssembler(world, hullTiltNode);
    assembler.build();
    return {
        rudderPivot: assembler.rudderPivot,
        portProp: assembler.portProp,
        stbdProp: assembler.stbdProp,
        forePlanes: assembler.forePlanes,
        aftPlanes: assembler.aftPlanes,
        gunGroup: assembler.gunGroup,
        gunShieldStarboardNode: assembler.gunShieldStarboardNode,
        gunElevationPivot: assembler.gunElevationPivot,
        gunBarrelNode: assembler.gunBarrelNode,
        gunCrankWheelNode: assembler.gunCrankWheelNode,
        periscopeMastNode: assembler.periscopeMastNode,
        periscopeHeadPivot: assembler.periscopeHeadPivot,
        obsPeriscopeNode: assembler.obsPeriscopeNode,
        flakMountGroup: assembler.flakMountGroup,
        flakBarrelPivot: assembler.flakBarrelPivot,
        flakMuzzleFlashNode: assembler.flakMuzzleFlashNode,
        emblemAnchorPort: assembler.emblemAnchorPort,
        emblemAnchorStbd: assembler.emblemAnchorStbd,
        emblemPlatePort: assembler.emblemPlatePort,
        emblemPlateStbd: assembler.emblemPlateStbd,
        emblemPrimsPort: assembler.emblemPrimsPort,
        emblemPrimsStbd: assembler.emblemPrimsStbd
    };
}

class TypeVIICMeshAssembler {
    private readonly world: ArcadeWorld3D;
    private readonly hullTiltNode: Node3D;
    public rudderPivot!: Node3D;
    public portProp!: Node3D;
    public stbdProp!: Node3D;
    public forePlanes!: Node3D;
    public aftPlanes!: Node3D;
    public gunGroup!: Node3D;
    public gunShieldStarboardNode!: Node3D;
    public gunElevationPivot!: Node3D;
    public gunBarrelNode!: Node3D;
    public gunCrankWheelNode!: Node3D;
    public periscopeMastNode!: Node3D;
    public periscopeHeadPivot!: Node3D;
    public obsPeriscopeNode!: Node3D;
    public flakMountGroup!: Node3D;
    public flakBarrelPivot!: Node3D;
    public flakMuzzleFlashNode!: Node3D;
    public emblemAnchorPort!: Node3D;
    public emblemAnchorStbd!: Node3D;
    public emblemPlatePort!: Node3D;
    public emblemPlateStbd!: Node3D;
    public emblemPrimsPort: Node3D[] = [];
    public emblemPrimsStbd: Node3D[] = [];

    public constructor(world: ArcadeWorld3D, hullTiltNode: Node3D) {
        this.world = world;
        this.hullTiltNode = hullTiltNode;
    }

    public build(): void {
        this.registerGeometries();
        this.assembleTypeVIIC();
    }

    private registerGeometries(): void {
        const w = this.world;
        if (w.hasGeometry('viic-hull-upper')) {
            return;
        }

        w.registerGeometry(
            'viic-hull-upper',
            buildEllipticalHullZ(
                [
                    [-33.5, 0.06, 1.45, -0.15],
                    [-30.5, 0.52, 1.65, -0.2],
                    [-24.0, 1.28, 1.85, -0.35],
                    [-14.0, 2.08, 2.05, -0.45],
                    [-4.0, 2.32, 2.1, -0.5],
                    [6.0, 2.3, 2.1, -0.5],
                    [15.5, 1.92, 1.95, -0.45],
                    [24.5, 1.15, 1.55, -0.35],
                    [30.5, 0.44, 1.15, -0.25],
                    [33.0, 0.1, 0.85, -0.2]
                ],
                16
            )
        );
        w.registerGeometry(
            'viic-keel',
            buildEllipticalHullZ(
                [
                    [-31.5, 0.35, 0.95, -1.05],
                    [-18.0, 1.55, 1.35, -1.25],
                    [0.0, 1.95, 1.45, -1.3],
                    [18.0, 1.45, 1.25, -1.2],
                    [30.5, 0.32, 0.75, -0.85]
                ],
                12
            )
        );
        w.registerGeometry(
            'viic-saddletank',
            buildEllipticalHullZ(
                [
                    [-13.5, 0.08, 0.25, -0.15],
                    [-9.5, 0.68, 0.82, -0.15],
                    [0.0, 0.82, 0.92, -0.15],
                    [9.5, 0.68, 0.82, -0.15],
                    [13.8, 0.08, 0.25, -0.15]
                ],
                10
            )
        );
        w.registerGeometry(
            'viic-deck',
            buildConvexExtrudeY(
                [
                    [0, -33.2], [0.72, -27.0], [1.55, -15.0], [1.75, 0.0], [1.5, 14.5],
                    [0.78, 25.5], [0.2, 31.2], [-0.2, 31.2], [-0.78, 25.5], [-1.5, 14.5],
                    [-1.75, 0.0], [-1.55, -15.0], [-0.72, -27.0]
                ],
                0.75,
                1.48
            )
        );
        w.registerGeometry(
            'viic-deck-walkway',
            buildConvexExtrudeY(
                [[0, -31.0], [0.95, -14.0], [1.1, 12.0], [0.35, 28.0], [-0.35, 28.0], [-1.1, 12.0], [-0.95, -14.0]],
                1.48,
                1.56
            )
        );
        w.registerGeometry(
            'viic-turm',
            buildConvexExtrudeY(
                [[0, -4.4], [0.95, -3.4], [1.42, -1.2], [1.36, 1.8], [0.98, 3.8], [-0.98, 3.8], [-1.36, 1.8], [-1.42, -1.2], [-0.95, -3.4]],
                1.45,
                4.35
            )
        );
        w.registerGeometry(
            'viic-bridge-collar',
            buildConvexExtrudeY(
                [[0, -4.65], [1.08, -3.4], [1.52, -1.0], [1.4, 1.2], [-1.4, 1.2], [-1.52, -1.0], [-1.08, -3.4]],
                3.85,
                4.52
            )
        );
        w.registerGeometry(
            'viic-bridge-well',
            buildConvexExtrudeY(
                [[0, -3.7], [1.05, -1.2], [0.95, 2.6], [-0.95, 2.6], [-1.05, -1.2]],
                4.24,
                4.42
            )
        );
        w.registerGeometry(
            'viic-wintergarten',
            buildConvexExtrudeY(
                [[1.18, 3.2], [1.32, 5.8], [0.92, 7.8], [0, 8.3], [-0.92, 7.8], [-1.32, 5.8], [-1.18, 3.2]],
                1.45,
                3.15
            )
        );
        w.registerGeometry(
            'viic-bridge-bowwindbreak',
            buildConvexExtrudeY(
                [[0, -4.48], [0.72, -4.02], [1.02, -3.05], [1.08, -1.48], [-1.08, -1.48], [-1.02, -3.05], [-0.72, -4.02]],
                4.52,
                5.02
            )
        );
        w.registerGeometry(
            'viic-bridge-port-rail',
            buildConvexExtrudeY(
                [[-1.0, -3.45], [-1.34, -1.2], [-1.3, 1.28], [-1.12, 1.35], [-1.08, -1.35]],
                4.52,
                5.02
            )
        );
        w.registerGeometry(
            'viic-bridge-starboard-rail',
            buildConvexExtrudeY(
                [[1.0, -3.45], [1.08, -1.35], [1.12, 1.35], [1.3, 1.28], [1.34, -1.2]],
                4.52,
                5.02
            )
        );
        w.registerGeometry(
            'viic-bridge-aft-rail',
            buildConvexExtrudeY(
                [[-1.14, 1.18], [1.14, 1.18], [1.1, 1.38], [-1.1, 1.38]],
                4.52,
                4.94
            )
        );
        w.registerGeometry(
            'viic-bridge-bow-lip',
            buildConvexExtrudeY(
                [[0, -4.4], [0.64, -3.98], [0.92, -3.04], [0.98, -1.52], [-0.98, -1.52], [-0.92, -3.04], [-0.64, -3.98]],
                5.02,
                5.09
            )
        );
        w.registerGeometry(
            'viic-bridge-port-lip',
            buildConvexExtrudeY(
                [[-0.95, -3.4], [-1.27, -1.2], [-1.23, 1.22], [-1.1, 1.25], [-1.05, -1.33]],
                5.02,
                5.09
            )
        );
        w.registerGeometry(
            'viic-bridge-starboard-lip',
            buildConvexExtrudeY(
                [[0.95, -3.4], [1.05, -1.33], [1.1, 1.25], [1.23, 1.22], [1.27, -1.2]],
                5.02,
                5.09
            )
        );
        w.registerGeometry(
            'viic-bridge-aft-lip',
            buildConvexExtrudeY(
                [[-1.08, 1.2], [1.08, 1.2], [1.05, 1.31], [-1.05, 1.31]],
                4.94,
                5.01
            )
        );
        w.registerGeometry(
            'viic-wintergarten-port-rail',
            buildConvexExtrudeY(
                [[-1.15, 4.15], [-1.29, 5.75], [-0.9, 7.68], [-0.72, 7.72]],
                3.15,
                3.55
            )
        );
        w.registerGeometry(
            'viic-wintergarten-starboard-rail',
            buildConvexExtrudeY(
                [[1.15, 4.15], [0.72, 7.72], [0.9, 7.68], [1.29, 5.75]],
                3.15,
                3.55
            )
        );
        w.registerGeometry(
            'viic-wintergarten-aft-rail',
            buildConvexExtrudeY(
                [[-0.78, 7.68], [0, 8.18], [0.78, 7.68], [0.7, 7.48], [-0.7, 7.48]],
                3.15,
                3.55
            )
        );
        w.registerGeometry(
            'viic-rudder',
            buildConvexExtrudeY(
                [[0, -0.2], [0.22, 0.6], [0.14, 3.2], [0, 3.45], [-0.14, 3.2], [-0.22, 0.6]],
                -1.65,
                0.75
            )
        );
        w.registerGeometry('viic-unit-box', buildBox(1, 1, 1));
        w.registerGeometry('viic-cyl-8', buildCylinderY(1, 1, 1, 8));
        w.registerGeometry('viic-cone-8', buildCylinderY(0.35, 1, 1, 8));
    }

    private assembleTypeVIIC(): void {
        const hull = new Node3D('viic-hull-upper', 0x525d66);
        const keel = new Node3D('viic-keel', 0x252b30);
        const portTank = new Node3D('viic-saddletank', 0x5d6973).setPosition(-2.1, 0, 0.5);
        const stbdTank = new Node3D('viic-saddletank', 0x5d6973).setPosition(2.1, 0, 0.5);
        const deck = new Node3D('viic-deck', 0x2c3238);
        const walkway = new Node3D('viic-deck-walkway', 0x3b434a);
        const netCutter = new Node3D('viic-unit-box', 0x76838d)
            .setPosition(0, 1.72, -31.8)
            .setScale(0.14, 0.45, 2.8)
            .setRotation(0.22, 0, 0);

        this.forePlanes = new Node3D(null).setPosition(0, 0.15, -26.2);
        this.forePlanes.add(new Node3D('viic-unit-box', 0x3f4850).setScale(3.6, 0.14, 1.3));
        this.aftPlanes = new Node3D(null).setPosition(0, -0.45, 29.6);
        this.aftPlanes.add(new Node3D('viic-unit-box', 0x3a4249).setScale(4.6, 0.16, 1.5));

        // Canhão de convés 88mm SK C/35: pedestal fixo + reparo giratório + berço de elevação + cano com recuo físico
        const gunPedestalNode = new Node3D(null).setPosition(
            0,
            GUN_MOUNT_Y,
            GUN_MOUNT_Z
        ).setScale(DECK_GUN_MODEL_SCALE);
        gunPedestalNode.add([
            new Node3D('viic-cyl-8', 0x2b3238).setPosition(0, 0.05, 0).setScale(0.66, 0.1, 0.66),
            new Node3D('viic-cone-8', 0x3e474f).setPosition(0, 0.34, 0).setScale(0.6, 0.6, 0.6)
        ]);

        this.gunGroup = new Node3D(null).setPosition(
            0,
            GUN_MOUNT_Y,
            GUN_MOUNT_Z
        ).setScale(DECK_GUN_MODEL_SCALE);

        // Volante/manivela lateral de pontaria (gira enquanto o apontador acompanha o cursor)
        this.gunCrankWheelNode = new Node3D(null).setPosition(-0.56, 0.84, 0.16);
        this.gunCrankWheelNode.maxDrawDist = 220;
        this.gunCrankWheelNode.add([
            new Node3D('viic-cyl-8', 0xc8a456)
                .setScale(0.18, 0.045, 0.18)
                .setRotation(0, 0, Math.PI * 0.5),
            new Node3D('viic-unit-box', 0x262c31).setScale(0.045, 0.33, 0.045),
            new Node3D('viic-unit-box', 0x262c31).setScale(0.045, 0.045, 0.33),
            new Node3D('viic-unit-box', 0xe0bc6b)
                .setPosition(-0.08, 0.13, 0)
                .setScale(0.13, 0.045, 0.045)
        ]);

        // Estojos de pronto uso junto ao reparo para o ciclo do carregador
        const readyAmmoRack = new Node3D(null).setPosition(0.46, 0.24, 0.82);
        readyAmmoRack.maxDrawDist = 220;
        readyAmmoRack.add([
            new Node3D('viic-unit-box', 0x343d44).setPosition(0, -0.1, 0).setScale(0.32, 0.22, 0.36),
            new Node3D('viic-cyl-8', 0xd2a846).setPosition(-0.07, 0.14, -0.06).setScale(0.07, 0.34, 0.07),
            new Node3D('viic-cyl-8', 0xd2a846).setPosition(0.08, 0.14, 0.06).setScale(0.07, 0.34, 0.07)
        ]);

        // Berço de elevação (permanece fixo durante o recuo, servindo de guia hidráulica)
        this.gunElevationPivot = new Node3D(null).setPosition(
            0,
            GUN_TRUNNION_LOCAL_Y,
            GUN_TRUNNION_LOCAL_Z
        );
        const recoilCradleSleigh = new Node3D('viic-unit-box', 0x313a42)
            .setPosition(0, -0.14, -0.66)
            .setScale(0.30, 0.12, 1.80);
        const recuperatorUpperCyl = new Node3D('viic-cyl-8', 0x39434c)
            .setPosition(0, 0.21, -0.58)
            .setScale(0.075, 1.38, 0.075)
            .setRotation(Math.PI * 0.5, 0, 0);
        const recuperatorLowerCyl = new Node3D('viic-cyl-8', 0x343d45)
            .setPosition(0, -0.17, -0.62)
            .setScale(0.085, 1.52, 0.085)
            .setRotation(Math.PI * 0.5, 0, 0);

        // Conjunto móvel cano + camisa + culatra (desliza em +Z no disparo e retorna amortecido)
        this.gunBarrelNode = new Node3D(null).setPosition(0, 0, 0);
        const breechBlock = new Node3D('viic-unit-box', 0x2a3239)
            .setPosition(0, 0.03, 0.48)
            .setScale(0.44, 0.38, 0.78);
        const breechChamber = new Node3D('viic-unit-box', 0x161b1f)
            .setPosition(0, 0.02, 0.89)
            .setScale(0.26, 0.24, 0.08);
        const barrelJacket = new Node3D('viic-cyl-8', 0x3f4a54)
            .setPosition(0, 0.02, -0.85)
            .setScale(0.17, 1.95, 0.17)
            .setRotation(Math.PI * 0.5, 0, 0);
        const barrelTube = new Node3D('viic-cyl-8', 0x4e5a66)
            .setPosition(0, 0.02, -3.02)
            .setScale(0.112, 2.52, 0.112)
            .setRotation(Math.PI * 0.5, 0, 0);
        const muzzleCollar = new Node3D('viic-cyl-8', 0x2f3840)
            .setPosition(0, 0.02, -4.30)
            .setScale(0.142, 0.22, 0.142)
            .setRotation(Math.PI * 0.5, 0, 0);
        this.gunShieldStarboardNode = new Node3D('viic-unit-box', 0x5a6670)
            .setPosition(0.31, 0.86, -0.04)
            .setScale(0.15, 0.42, 0.84);
        this.gunBarrelNode.add([
            breechBlock,
            breechChamber,
            barrelJacket,
            barrelTube,
            muzzleCollar
        ]);

        this.gunElevationPivot.add([
            recoilCradleSleigh,
            recuperatorUpperCyl,
            recuperatorLowerCyl,
            this.gunBarrelNode
        ]);

        this.gunGroup.add([
            new Node3D('viic-cyl-8', 0x4a555e).setPosition(0, 0.66, 0).setScale(0.46, 0.12, 0.46),
            new Node3D('viic-unit-box', 0x5a6670).setPosition(-0.31, 0.86, -0.04).setScale(0.15, 0.42, 0.84),
            this.gunShieldStarboardNode,
            new Node3D('viic-unit-box', 0x64717c)
                .setPosition(0, 0.95, -0.52)
                .setScale(0.94, 0.54, 0.1)
                .setRotation(-0.22, 0, 0),
            new Node3D('viic-unit-box', 0x394249).setPosition(-0.44, 0.84, 0.16).setScale(0.13, 0.2, 0.24),
            this.gunCrankWheelNode,
            readyAmmoRack,
            this.gunElevationPivot
        ]);

        // Vela + parapeito oco da ponte (abriga os 2 vigias da cintura para baixo) + Wintergarten + periscópios
        const towerGroup = new Node3D(null).setPosition(0, 0, 0.5);
        const bridgeParapetGroup = new Node3D(null);
        bridgeParapetGroup.add([
            new Node3D('viic-bridge-bowwindbreak', 0x73818c),
            new Node3D('viic-bridge-port-rail', 0x73818c),
            new Node3D('viic-bridge-starboard-rail', 0x73818c),
            new Node3D('viic-bridge-aft-rail', 0x83929e),
            new Node3D('viic-bridge-bow-lip', 0x83929e),
            new Node3D('viic-bridge-port-lip', 0x83929e),
            new Node3D('viic-bridge-starboard-lip', 0x83929e),
            new Node3D('viic-bridge-aft-lip', 0x83929e)
        ]);

        // Mastro telescópico principal do periscópio de ataque (recolhe na torre em 0m ou >21.5m; sobe em ~15m)
        this.periscopeMastNode = new Node3D(null).setPosition(
            0,
            PERI_MAST_RETRACTED_Y,
            -2.0
        );
        const periSleeve = new Node3D('viic-cyl-8', 0x6f7e8a)
            .setPosition(0, -1.25, 0)
            .setScale(0.2, 2.2, 0.2);
        const periTube = new Node3D('viic-cyl-8', 0xc2d4e0)
            .setPosition(0, 0.3, 0)
            .setScale(0.14, 3.8, 0.14);
        this.periscopeHeadPivot = new Node3D(null).setPosition(0, 2.25, 0);
        const periHousing = new Node3D('viic-unit-box', 0x252d33)
            .setPosition(0, 0, -0.08)
            .setScale(0.36, 0.36, 0.62);
        const periLens = new Node3D('viic-unit-box', 0x8cf6ff)
            .setPosition(0, 0.02, -0.41)
            .setScale(0.24, 0.18, 0.06);
        periLens.unlit = true;
        this.periscopeHeadPivot.add([periHousing, periLens]);
        this.periscopeMastNode.add([periSleeve, periTube, this.periscopeHeadPivot]);

        // Mastro secundário de observação
        this.obsPeriscopeNode = new Node3D('viic-cyl-8', 0x8594a1)
            .setPosition(-0.35, 3.2, 0.35)
            .setScale(0.12, 2.2, 0.12);

        this.flakMountGroup = new Node3D(null).setPosition(0, 3.58, 6.05);
        const flakPedestal = new Node3D('viic-cone-8', 0x3e474f)
            .setPosition(0, 0.36, 0)
            .setScale(0.52, 0.72, 0.52);
        const flakBaseRing = new Node3D('viic-cyl-8', 0x2d363d)
            .setPosition(0, 0.08, 0)
            .setScale(0.62, 0.14, 0.62);
        const flakTurntable = new Node3D('viic-cyl-8', 0x697781)
            .setPosition(0, 0.77, 0)
            .setScale(0.68, 0.14, 0.68);
        const flakCradle = new Node3D('viic-unit-box', 0x46525c)
            .setPosition(0, 0.9, -0.02)
            .setScale(0.56, 0.14, 0.62);
        // Os cilindros partem do eixo +Z; este offset deixa o cano ~35° acima do horizonte.
        this.flakBarrelPivot = new Node3D(null)
            .setPosition(0, 0.91, 0)
            .setRotation(-0.61, 0, 0);
        const flakReceiver = new Node3D('viic-unit-box', 0x2f3840)
            .setPosition(0, 0.02, 0.06)
            .setScale(0.28, 0.24, 0.50);
        const flakBreechCap = new Node3D('viic-unit-box', 0x20272d)
            .setPosition(0, 0.16, 0.06)
            .setScale(0.22, 0.08, 0.28);
        const flakMagazine = new Node3D('viic-unit-box', 0x1e2429)
            .setPosition(-0.20, 0.14, 0.08)
            .setScale(0.11, 0.32, 0.20)
            .setRotation(0, 0, -0.22);
        const flakShoulderBar = new Node3D('viic-unit-box', 0x3d4850)
            .setPosition(0, -0.08, -0.47)
            .setScale(0.62, 0.1, 0.14);
        const flakShoulderPort = new Node3D('viic-unit-box', 0x4b5861)
            .setPosition(-0.27, -0.03, -0.34)
            .setScale(0.1, 0.24, 0.12);
        const flakShoulderStarboard = new Node3D('viic-unit-box', 0x4b5861)
            .setPosition(0.27, -0.03, -0.34)
            .setScale(0.1, 0.24, 0.12);
        const flakShield = new Node3D('viic-unit-box', 0x53606a)
            .setPosition(0, 0.01, 0.36)
            .setScale(0.64, 0.34, 0.07)
            .setRotation(-0.28, 0, 0);
        const flakBarrelJacket = new Node3D('viic-cyl-8', 0x46525c)
            .setPosition(0, 0.02, 0.50)
            .setScale(0.068, 0.46, 0.068)
            .setRotation(Math.PI * 0.5, 0, 0);
        const flakBarrelTube = new Node3D('viic-cyl-8', 0x6c7a85)
            .setPosition(0, 0.02, 1.24)
            .setScale(0.036, 1.12, 0.036)
            .setRotation(Math.PI * 0.5, 0, 0);
        const flakMuzzleBrake = new Node3D('viic-cone-8', 0x323b43)
            .setPosition(0, 0.02, 1.88)
            .setScale(0.062, 0.20, 0.062)
            .setRotation(-Math.PI * 0.5, 0, 0);
        this.flakMuzzleFlashNode = new Node3D('viic-cone-8', 0xffc64a)
            .setPosition(0, 0.02, 2.08)
            .setScale(0.13, 0.28, 0.13)
            .setRotation(Math.PI * 0.5, 0, 0);
        this.flakMuzzleFlashNode.unlit = true;
        this.flakMuzzleFlashNode.visible = false;
        this.flakBarrelPivot.add([
            flakReceiver,
            flakBreechCap,
            flakMagazine,
            flakShoulderBar,
            flakShoulderPort,
            flakShoulderStarboard,
            flakShield,
            flakBarrelJacket,
            flakBarrelTube,
            flakMuzzleBrake,
            this.flakMuzzleFlashNode
        ]);
        this.flakMountGroup.add([
            flakPedestal,
            flakBaseRing,
            flakTurntable,
            flakCradle,
            this.flakBarrelPivot
        ]);

        this.emblemAnchorPort = new Node3D(null)
            .setPosition(-1.45, 3.0, 0.3)
            .setRotation(0, -Math.PI * 0.5, 0);
        this.emblemAnchorPort.maxDrawDist = 350;
        this.emblemPlatePort = new Node3D('viic-unit-box', 0x5c6872).setScale(1.8, 1.3, 0.04);
        this.emblemPlatePort.visible = false;
        this.emblemAnchorPort.add(this.emblemPlatePort);
        for (let i = 0; i < MAX_EMBLEM_PRIMS; i++) {
            const p = new Node3D('viic-unit-box', 0xffffff);
            p.visible = false;
            p.unlit = true;
            this.emblemPrimsPort.push(p);
            this.emblemAnchorPort.add(p);
        }

        this.emblemAnchorStbd = new Node3D(null)
            .setPosition(1.45, 3.0, 0.3)
            .setRotation(0, Math.PI * 0.5, 0);
        this.emblemAnchorStbd.maxDrawDist = 350;
        this.emblemPlateStbd = new Node3D('viic-unit-box', 0x5c6872).setScale(1.8, 1.3, 0.04);
        this.emblemPlateStbd.visible = false;
        this.emblemAnchorStbd.add(this.emblemPlateStbd);
        for (let i = 0; i < MAX_EMBLEM_PRIMS; i++) {
            const p = new Node3D('viic-unit-box', 0xffffff);
            p.visible = false;
            p.unlit = true;
            this.emblemPrimsStbd.push(p);
            this.emblemAnchorStbd.add(p);
        }

        towerGroup.add([
            new Node3D('viic-turm', 0x67747e),
            new Node3D('viic-bridge-collar', 0x73818c),
            new Node3D('viic-bridge-well', 0x161b20),
            bridgeParapetGroup,
            new Node3D('viic-wintergarten', 0x59656e),
            new Node3D('viic-wintergarten-port-rail', 0x73818c),
            new Node3D('viic-wintergarten-starboard-rail', 0x73818c),
            new Node3D('viic-wintergarten-aft-rail', 0x73818c),
            new Node3D('viic-cyl-8', 0x0d1114).setPosition(0, 4.44, -0.8).setScale(0.54, 0.12, 0.54),
            new Node3D('viic-cyl-8', 0x3b454d).setPosition(0, 4.45, -2.0).setScale(0.28, 0.16, 0.28),
            this.emblemAnchorPort,
            this.emblemAnchorStbd,
            this.periscopeMastNode,
            this.obsPeriscopeNode,
            this.flakMountGroup
        ]);

        this.rudderPivot = new Node3D(null).setPosition(0, -0.1, 31.6);
        this.rudderPivot.add(new Node3D('viic-rudder', 0x2c333a));

        this.portProp = this.createPropellerNode(-1.12, -0.78, 31.0);
        this.stbdProp = this.createPropellerNode(1.12, -0.78, 31.0);

        this.hullTiltNode.add([
            keel, hull, portTank, stbdTank, deck, walkway, netCutter,
            this.forePlanes, this.aftPlanes, gunPedestalNode, this.gunGroup, towerGroup,
            this.rudderPivot, this.portProp, this.stbdProp
        ]);
    }

    private createPropellerNode(x: number, y: number, z: number): Node3D {
        const hub = new Node3D(null).setPosition(x, y, z);
        hub.maxDrawDist = 220;
        hub.add(new Node3D('viic-unit-box', 0xa6833f).setScale(0.28, 0.28, 0.48));
        for (let i = 0; i < 3; i++) {
            const bladePivot = new Node3D(null).setRotation(0, 0, (i * Math.PI * 2) / 3);
            bladePivot.add(
                new Node3D('viic-unit-box', 0xc29b4d)
                    .setPosition(0, 0.52, 0)
                    .setScale(0.24, 0.85, 0.08)
                    .setRotation(0, 0.35, 0)
            );
            hub.add(bladePivot);
        }
        return hub;
    }

}
