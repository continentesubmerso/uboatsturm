import { MeshGeometryData } from './Geometry3D';
import { Node3D } from './Node3D';

/**
 * Contrato mínimo de mundo 3D consumido por entidades e sistemas de simulação.
 * Implementado por `ArcadeWorld3D` (WebGL) e futuramente por `HeadlessWorld3D` (Node.js).
 */
export interface IWorld3D {
    readonly root: Node3D;
    registerGeometry(key: string, data: MeshGeometryData): void;
    hasGeometry(key: string): boolean;
    addMesh(geometryKey: string, color?: number, x?: number, y?: number, z?: number): Node3D;
    addContainer(x?: number, y?: number, z?: number): Node3D;
    getWaveHeightAt(x: number, z: number): number;
}
