import type { MeshGeometryData } from './Geometry3D';
import type { IWorld3D } from './IWorld3D';
import { Node3D } from './Node3D';
import { getWaveHeightAt as sampleWaveHeightAt } from './WaveField';

/**
 * Implementação headless de `IWorld3D` (sem WebGL, canvas ou Phaser.GameObjects.Extern).
 * Utilizada pelo host dedicado em Node.js (`server/headlessHost.mjs`).
 */
export class HeadlessWorld3D implements IWorld3D {
    public readonly root = new Node3D();
    private readonly geometries = new Set<string>();
    private elapsedTimeSec = 0;

    public stepTime(dt: number): void {
        this.elapsedTimeSec += dt;
    }

    public registerGeometry(key: string, _data: MeshGeometryData): void {
        this.geometries.add(key);
    }

    public hasGeometry(key: string): boolean {
        return this.geometries.has(key);
    }

    public addMesh(
        geometryKey: string,
        color = 0xffffff,
        x = 0,
        y = 0,
        z = 0
    ): Node3D {
        const node = new Node3D(geometryKey, color).setPosition(x, y, z);
        this.root.add(node);
        return node;
    }

    public addContainer(x = 0, y = 0, z = 0): Node3D {
        const node = new Node3D(null).setPosition(x, y, z);
        this.root.add(node);
        return node;
    }

    public getWaveHeightAt(x: number, z: number): number {
        return sampleWaveHeightAt(x, z, this.elapsedTimeSec);
    }
}
