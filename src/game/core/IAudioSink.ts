import type { GameplayAudioTelemetry } from '../ProceduralAudio';

/**
 * Contrato mínimo de saída de áudio consumido por sistemas de simulação.
 * Permite injetar um `NullAudio` no host dedicado headless em Node.js.
 */
export interface IAudioSink {
    playExplosion(power?: number, distanceM?: number): void;
    playWaterSplash(power?: number, distanceM?: number): void;
    playCannonFire(isPlayer?: boolean, distanceM?: number): void;
    playKlaxon(): void;
    playMachineGunBurst(distanceM?: number): void;
    playStrafeWaterSplash(distanceM?: number): void;
    playResupplyComplete(): void;
    playDamageAlarm(): void;
    playCrewCasualtyAlert(): void;
    playFlakImpact(): void;
    playSonarPing(distanceM?: number): void;
    updateGameplay(dt: number, telemetry: GameplayAudioTelemetry): void;
}
