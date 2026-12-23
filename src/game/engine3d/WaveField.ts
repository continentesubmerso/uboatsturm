/**
 * Função pura de elevação de ondas do oceano (CPU), compartilhada entre
 * `ArcadeWorld3D` e o futuro host dedicado headless.
 */
export function getWaveHeightAt(x: number, z: number, elapsedTimeSec: number): number {
    const w1 = Math.sin(x * 0.11 + z * 0.07 + elapsedTimeSec * 1.45) * 0.26;
    const w2 = Math.cos(x * 0.06 - z * 0.13 + elapsedTimeSec * 1.15) * 0.2;
    const w3 = Math.sin((x + z) * 0.24 - elapsedTimeSec * 2.1) * 0.07;
    return w1 + w2 + w3;
}
