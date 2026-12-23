/**
 * Utilitários matemáticos puros (sem dependência de Phaser/DOM) para reuso
 * entre cliente WebGL e host dedicado headless em Node.js.
 */

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const TWO_PI = Math.PI * 2;

export function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

export function linear(p0: number, p1: number, t: number): number {
    return (p1 - p0) * t + p0;
}

export function degToRad(degrees: number): number {
    return degrees * DEG_TO_RAD;
}

export function radToDeg(radians: number): number {
    return radians * RAD_TO_DEG;
}

export function wrap(value: number, min: number, max: number): number {
    const range = max - min;
    return range === 0 ? min : min + ((((value - min) % range) + range) % range);
}

/** Normaliza um ângulo em radianos para [-π, π]. */
export function angleWrap(angleRad: number): number {
    const w = wrap(angleRad + Math.PI, 0, TWO_PI) - Math.PI;
    return w;
}

/** Menor diferença angular com sinal (em radianos) de `source` até `target`. */
export function shortestAngleBetween(sourceRad: number, targetRad: number): number {
    let diff = (targetRad - sourceRad) % TWO_PI;
    if (diff > Math.PI) diff -= TWO_PI;
    else if (diff < -Math.PI) diff += TWO_PI;
    return diff;
}

export function between(min: number, max: number): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function floatBetween(min: number, max: number): number {
    return Math.random() * (max - min) + min;
}
