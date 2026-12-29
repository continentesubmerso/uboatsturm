import type { DepthState, ThrottleStage } from './GameTypes';

export interface GameplayAudioTelemetry {
    depthM: number;
    depthState: DepthState;
    throttleStage: ThrottleStage;
    enginePower: number;
    catalinaInScene: boolean;
    catalinaDistanceM: number;
    corvetteActive: boolean;
    corvetteDistanceM: number;
    corvetteInHydrophone: boolean;
    corvetteHydroSignal: number;
}

interface SplashMusicNodes {
    busGain: GainNode;
    bassFilter: BiquadFilterNode;
    bassLfo: OscillatorNode;
    bassLfoGain: GainNode;
    sonarDelay: DelayNode;
    sonarFeedback: GainNode;
    sonarFilter: BiquadFilterNode;
}

interface ContinuousLoopNodes {
    loopMasterGain: GainNode;
    // Diesel (0m)
    dieselOsc: OscillatorNode;
    dieselOscFilter: BiquadFilterNode;
    dieselPistonVca: GainNode;
    dieselLfo: OscillatorNode;
    dieselLfoGain: GainNode;
    dieselNoiseSrc: AudioBufferSourceNode;
    dieselNoiseFilter: BiquadFilterNode;
    dieselBusGain: GainNode;
    // Electric (15m / 50m)
    elecOsc1: OscillatorNode;
    elecOsc2: OscillatorNode;
    elecOsc2Gain: GainNode;
    elecBusGain: GainNode;
    // Ocean Ambient
    oceanNoiseSrc: AudioBufferSourceNode;
    oceanFilter: BiquadFilterNode;
    oceanWaveLfo: OscillatorNode;
    oceanWaveFreqGain: GainNode;
    oceanWaveAmpGain: GainNode;
    oceanVca: GainNode;
}

interface CatalinaLoopNodes {
    osc1: OscillatorNode;
    osc2: OscillatorNode;
    filter: BiquadFilterNode;
    bladeVca: GainNode;
    bladeLfo: OscillatorNode;
    bladeLfoGain: GainNode;
    distGain: GainNode;
    stopping: boolean;
}

interface CorvetteLoopNodes {
    osc: OscillatorNode;
    noiseSrc: AudioBufferSourceNode;
    noiseFilter: BiquadFilterNode;
    beatVca: GainNode;
    beatLfo: OscillatorNode;
    beatLfoGain: GainNode;
    outGain: GainNode;
    stopping: boolean;
}

// Notas musicais em Hz (Tema Naval em Ré menor — D minor)
const NOTE_HZ = {
    G1: 49.0,
    A1: 55.0,
    Bb1: 58.27,
    C2: 65.41,
    D2: 73.42,
    E2: 82.41,
    F2: 87.31,
    F4: 349.23,
    G4: 392.0,
    A4: 440.0,
    Bb4: 466.16,
    C5: 523.25,
    D5: 587.33,
    E5: 659.25,
    F5: 698.46,
    D6: 1174.66
} as const;

// Sequência grave de 8 compassos em colcheias contínuas centrada em D2, D2, F2, C2, Bb1, A1
const SPLASH_BASS_BARS: readonly number[] = [
    NOTE_HZ.D2,
    NOTE_HZ.D2,
    NOTE_HZ.F2,
    NOTE_HZ.C2,
    NOTE_HZ.Bb1,
    NOTE_HZ.A1,
    NOTE_HZ.Bb1,
    NOTE_HZ.A1
];

interface MelodyEvent {
    /** Índice global de semicolcheia (0..127 em loop de 8 compassos 4/4) */
    step: number;
    freq: number;
    /** Duração em semicolcheias */
    lenSteps: number;
}

// Melodia solene e espaçada em Ré menor (metais / cordas sintéticas) sobre os 8 compassos
const SPLASH_MELODY: readonly MelodyEvent[] = [
    // Compasso 1 (Dm): chamada naval ascendente A4 -> D5
    { step: 0, freq: NOTE_HZ.A4, lenSteps: 8 },
    { step: 8, freq: NOTE_HZ.D5, lenSteps: 8 },
    // Compasso 2 (Dm): C5 -> Bb4 -> A4
    { step: 16, freq: NOTE_HZ.C5, lenSteps: 6 },
    { step: 22, freq: NOTE_HZ.Bb4, lenSteps: 2 },
    { step: 24, freq: NOTE_HZ.A4, lenSteps: 8 },
    // Compasso 3 (F): A4 -> C5 -> F5
    { step: 34, freq: NOTE_HZ.A4, lenSteps: 4 },
    { step: 38, freq: NOTE_HZ.C5, lenSteps: 6 },
    { step: 44, freq: NOTE_HZ.F5, lenSteps: 4 },
    // Compasso 4 (C): E5 sustentado com respiro solene
    { step: 48, freq: NOTE_HZ.E5, lenSteps: 13 },
    // Compasso 5 (Bb): D5 -> Bb4
    { step: 64, freq: NOTE_HZ.D5, lenSteps: 8 },
    { step: 72, freq: NOTE_HZ.Bb4, lenSteps: 8 },
    // Compasso 6 (A): A4 -> G4
    { step: 80, freq: NOTE_HZ.A4, lenSteps: 11 },
    { step: 92, freq: NOTE_HZ.G4, lenSteps: 4 },
    // Compasso 7 (Bb): F4 -> G4 -> Bb4
    { step: 96, freq: NOTE_HZ.F4, lenSteps: 8 },
    { step: 104, freq: NOTE_HZ.G4, lenSteps: 4 },
    { step: 108, freq: NOTE_HZ.Bb4, lenSteps: 4 },
    // Compasso 8 (A): A4 dominante resolvendo de volta para D menor
    { step: 112, freq: NOTE_HZ.A4, lenSteps: 11 }
];

const DIESEL_STAGE_PARAMS: Record<
    ThrottleStage,
    { freq: number; lfoHz: number; gain: number; noiseCutoff: number }
> = {
    STOPP: { freq: 32, lfoHz: 4.2, gain: 0.048, noiseCutoff: 115 },
    ZURUCK: { freq: 39, lfoHz: 6.8, gain: 0.105, noiseCutoff: 175 },
    KF: { freq: 41, lfoHz: 8.2, gain: 0.118, noiseCutoff: 190 },
    HF: { freq: 50, lfoHz: 11.8, gain: 0.155, noiseCutoff: 245 },
    AK: { freq: 58, lfoHz: 15.6, gain: 0.192, noiseCutoff: 300 }
};

const ELECTRIC_STAGE_PARAMS: Record<ThrottleStage, { freq1: number; gain: number }> = {
    STOPP: { freq1: 86, gain: 0.0035 },
    ZURUCK: { freq1: 92, gain: 0.036 },
    KF: { freq1: 90, gain: 0.03 },
    HF: { freq1: 99, gain: 0.056 },
    AK: { freq1: 109, gain: 0.084 }
};

/**
 * Motor de Áudio 100% Procedural baseado exclusivamente na Web Audio API nativa.
 * Zero arquivos externos, zero bibliotecas de terceiros e limpeza estrita de nós one-shot.
 */
import type { IAudioSink } from './core/IAudioSink';

export type { IAudioSink } from './core/IAudioSink';

export class ProceduralAudio implements IAudioSink {
    private static readonly MASTER_GAIN_DEFAULT = 0.85;
    private static readonly SPLASH_BPM = 108;
    private static readonly SPLASH_STEP_SEC = 60 / ProceduralAudio.SPLASH_BPM / 4; // 16th note
    private static readonly LOOKAHEAD_SEC = 0.14;
    private static readonly SCHEDULER_INTERVAL_MS = 45;

    private ctx: AudioContext | null = null;
    private compressor: DynamicsCompressorNode | null = null;
    private masterGain: GainNode | null = null;
    private musicGain: GainNode | null = null;
    private ambientGain: GainNode | null = null;
    private sfxGain: GainNode | null = null;
    private underwaterFilter: BiquadFilterNode | null = null;

    // Buffers de ruído pré-computados uma única vez (reutilizados sem alocação por efeito)
    private whiteNoiseBuffer: AudioBuffer | null = null;
    private pinkNoiseBuffer: AudioBuffer | null = null;
    private brownNoiseBuffer: AudioBuffer | null = null;

    // Estado de mute e observadores do HUD
    private muted = false;
    private readonly muteListeners = new Set<(muted: boolean) => void>();
    private unlockBound = false;

    // Estado do sequenciador musical do Splash Screen
    private splashMusicWanted = false;
    private splashNodes: SplashMusicNodes | null = null;
    private retiringSplashNodes: SplashMusicNodes | null = null;
    private splashActiveSources = new Set<AudioScheduledSourceNode>();
    private splashSchedulerId: number | null = null;
    private splashFadeCleanupId: number | null = null;
    private splashNextNoteTime = 0;
    private splashCurrentStep = 0;
    private lastFlak20ShotTime = -1;
    private lastFlakImpactTime = -1;
    private lastExplosionTime = -1;
    private lastWaterSplashTime = -1;
    private lastSonarPingTime = -1;
    private lastCannonFireTime = -1;

    // Estado dos loops contínuos reativos do gameplay
    private gameplayActive = false;
    private gameplayPaused = false;
    private loops: ContinuousLoopNodes | null = null;
    private catalinaLoop: CatalinaLoopNodes | null = null;
    private prevCatalinaDistM: number | null = null;
    private corvetteLoop: CorvetteLoopNodes | null = null;

    // Controle anti-empilhamento de sirene e micro-splashes
    private lastKlaxonTime = -10;
    private lastStrafeSplashTime = -10;
    private currentDepthM = 0;

    constructor() {
        this.installAutoplayUnlockListeners();
    }

    /** Registra ouvintes leves para inicializar/retomar o AudioContext no primeiro clique ou tecla. */
    private installAutoplayUnlockListeners(): void {
        if (this.unlockBound || typeof window === 'undefined') {
            return;
        }
        this.unlockBound = true;

        const events = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const;
        const onUserGesture = () => {
            if (!this.ctx || this.ctx.state !== 'running') {
                this.unlockFromUserGesture();
            }
        };

        for (const ev of events) {
            window.addEventListener(ev, onUserGesture, { capture: true, passive: true });
        }
    }

    /** Inicializa ou retoma o AudioContext imediatamente a partir de um gesto do usuário. */
    public unlockFromUserGesture(): void {
        const ctx = this.ensureContext();
        if (!ctx) {
            return;
        }
        const state = ctx.state as string;
        if (state === 'suspended' || state === 'interrupted') {
            void ctx
                .resume()
                .then(() => {
                    this.syncDeferredState();
                })
                .catch(() => {});
        } else {
            this.syncDeferredState();
        }
    }

    private hasStickyUserActivation(): boolean {
        if (typeof navigator === 'undefined') {
            return false;
        }
        const nav = navigator as Navigator & {
            userActivation?: { hasBeenActive: boolean; isActive: boolean };
        };
        return Boolean(nav.userActivation?.hasBeenActive || nav.userActivation?.isActive);
    }

    private ensureContext(): AudioContext | null {
        if (this.ctx) {
            return this.ctx;
        }
        if (typeof window === 'undefined') {
            return null;
        }
        const AudioCtxCtor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtxCtor) {
            return null;
        }

        const ctx = new AudioCtxCtor();
        this.ctx = ctx;

        // Barramento de saída: [musicGain, (ambientGain + sfxGain -> underwaterFilter)] -> masterGain -> compressor -> destination
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-14, ctx.currentTime);
        compressor.knee.setValueAtTime(18, ctx.currentTime);
        compressor.ratio.setValueAtTime(6, ctx.currentTime);
        compressor.attack.setValueAtTime(0.003, ctx.currentTime);
        compressor.release.setValueAtTime(0.22, ctx.currentTime);
        compressor.connect(ctx.destination);

        const masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(
            this.muted ? 0 : ProceduralAudio.MASTER_GAIN_DEFAULT,
            ctx.currentTime
        );
        masterGain.connect(compressor);

        const underwaterFilter = ctx.createBiquadFilter();
        underwaterFilter.type = 'lowpass';
        underwaterFilter.frequency.setValueAtTime(18000, ctx.currentTime);
        underwaterFilter.Q.setValueAtTime(0.707, ctx.currentTime);
        underwaterFilter.connect(masterGain);

        const musicGain = ctx.createGain();
        musicGain.gain.setValueAtTime(0.0001, ctx.currentTime);
        musicGain.connect(masterGain);

        const ambientGain = ctx.createGain();
        ambientGain.gain.setValueAtTime(0.88, ctx.currentTime);
        ambientGain.connect(underwaterFilter);

        const sfxGain = ctx.createGain();
        sfxGain.gain.setValueAtTime(0.94, ctx.currentTime);
        sfxGain.connect(underwaterFilter);

        this.compressor = compressor;
        this.masterGain = masterGain;
        this.underwaterFilter = underwaterFilter;
        this.musicGain = musicGain;
        this.ambientGain = ambientGain;
        this.sfxGain = sfxGain;

        this.buildSharedNoiseBuffers(ctx);
        return ctx;
    }

    private getRunningContext(): AudioContext | null {
        if (!this.ctx) {
            if (this.hasStickyUserActivation()) {
                this.ensureContext();
            } else {
                return null;
            }
        }
        if (!this.ctx) {
            return null;
        }
        const state = this.ctx.state as string;
        if ((state === 'suspended' || state === 'interrupted') && this.hasStickyUserActivation()) {
            void this.ctx.resume().catch(() => {});
        }
        return this.ctx.state === 'running' ? this.ctx : null;
    }

    private syncDeferredState(): void {
        if (!this.ctx || this.ctx.state !== 'running') {
            return;
        }
        if (this.splashMusicWanted && !this.splashNodes) {
            this.bootSplashSequencer();
        }
        if (this.gameplayActive && !this.loops) {
            this.bootContinuousLoops();
        }
    }

    private buildSharedNoiseBuffers(ctx: AudioContext): void {
        const sr = ctx.sampleRate;

        // 1. Ruído Branco (2.0s)
        const whiteLen = Math.floor(sr * 2.0);
        const whiteBuf = ctx.createBuffer(1, whiteLen, sr);
        const whiteData = whiteBuf.getChannelData(0);
        for (let i = 0; i < whiteLen; i++) {
            whiteData[i] = Math.random() * 2 - 1;
        }
        this.whiteNoiseBuffer = whiteBuf;

        // 2. Ruído Rosa (3.0s com crossfade nas pontas para loop sem costura)
        const pinkLen = Math.floor(sr * 3.0);
        const pinkBuf = ctx.createBuffer(1, pinkLen, sr);
        const pinkData = pinkBuf.getChannelData(0);
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        let b3 = 0;
        let b4 = 0;
        let b5 = 0;
        let b6 = 0;
        for (let i = 0; i < pinkLen; i++) {
            const w = Math.random() * 2 - 1;
            b0 = 0.99886 * b0 + w * 0.0555179;
            b1 = 0.99332 * b1 + w * 0.0750759;
            b2 = 0.969 * b2 + w * 0.153852;
            b3 = 0.8665 * b3 + w * 0.3104856;
            b4 = 0.55 * b4 + w * 0.5329522;
            b5 = -0.7616 * b5 - w * 0.016898;
            pinkData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
            b6 = w * 0.115926;
        }
        this.crossfadeLoopEdges(pinkData, Math.floor(sr * 0.05));
        this.pinkNoiseBuffer = pinkBuf;

        // 3. Ruído Marrom (2.5s com integrador leaky + crossfade nas pontas)
        const brownLen = Math.floor(sr * 2.5);
        const brownBuf = ctx.createBuffer(1, brownLen, sr);
        const brownData = brownBuf.getChannelData(0);
        let lastOut = 0;
        for (let i = 0; i < brownLen; i++) {
            const w = Math.random() * 2 - 1;
            lastOut = (lastOut + 0.024 * w) / 1.024;
            brownData[i] = Math.max(-1, Math.min(1, lastOut * 3.4));
        }
        this.crossfadeLoopEdges(brownData, Math.floor(sr * 0.05));
        this.brownNoiseBuffer = brownBuf;
    }

    private crossfadeLoopEdges(data: Float32Array, fadeSamples: number): void {
        const n = data.length;
        const span = Math.min(fadeSamples, Math.floor(n * 0.1));
        for (let i = 0; i < span; i++) {
            const u = i / span;
            const tailIdx = n - span + i;
            data[tailIdx] = data[tailIdx] * (1 - u) + data[i] * u;
        }
    }

    // =========================================================================
    // CONTROLES GERAIS E MUTE (RAMP SUAVE DE 0.05s)
    // =========================================================================

    public isMuted(): boolean {
        return this.muted;
    }

    public toggleMute(): boolean {
        this.setMuted(!this.muted);
        return this.muted;
    }

    public setMuted(muted: boolean): void {
        if (this.muted === muted) {
            return;
        }
        this.muted = muted;

        if (this.ctx && this.masterGain) {
            const now = this.ctx.currentTime;
            const target = muted ? 0 : ProceduralAudio.MASTER_GAIN_DEFAULT;
            this.masterGain.gain.cancelScheduledValues(now);
            this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
            this.masterGain.gain.linearRampToValueAtTime(target, now + 0.05);
        }

        for (const cb of this.muteListeners) {
            cb(this.muted);
        }
    }

    public onMuteChange(listener: (muted: boolean) => void): () => void {
        this.muteListeners.add(listener);
        return () => {
            this.muteListeners.delete(listener);
        };
    }

    // =========================================================================
    // 2. MÚSICA PROCEDURAL DO SPLASH SCREEN (TEMA KRIEGSMARINE — D MINOR 108 BPM)
    // =========================================================================

    public startSplashMusic(): void {
        this.splashMusicWanted = true;

        if (this.splashFadeCleanupId !== null) {
            window.clearTimeout(this.splashFadeCleanupId);
            this.splashFadeCleanupId = null;
        }
        if (this.retiringSplashNodes) {
            this.disconnectSplashNodeGroup(this.retiringSplashNodes);
            this.retiringSplashNodes = null;
            this.splashActiveSources.clear();
        }

        if (!this.ctx && this.hasStickyUserActivation()) {
            this.ensureContext();
        }
        if (this.ctx) {
            const state = this.ctx.state as string;
            if ((state === 'suspended' || state === 'interrupted') && this.hasStickyUserActivation()) {
                void this.ctx
                    .resume()
                    .then(() => {
                        if (this.splashMusicWanted && !this.splashNodes) {
                            this.bootSplashSequencer();
                        }
                    })
                    .catch(() => {});
            } else if (this.ctx.state === 'running' && !this.splashNodes) {
                this.bootSplashSequencer();
            }
        }
    }

    private bootSplashSequencer(): void {
        if (!this.ctx || !this.musicGain) {
            return;
        }
        this.teardownSplashNodesImmediate();

        const ctx = this.ctx;
        const now = ctx.currentTime;

        const busGain = ctx.createGain();
        busGain.gain.setValueAtTime(0.92, now);
        busGain.connect(this.musicGain);

        // Filtro lowpass do baixo pulsante com LFO lento abrindo e fechando a tensão
        const bassFilter = ctx.createBiquadFilter();
        bassFilter.type = 'lowpass';
        bassFilter.frequency.setValueAtTime(225, now);
        bassFilter.Q.setValueAtTime(3.1, now);
        bassFilter.connect(busGain);

        const bassLfo = ctx.createOscillator();
        bassLfo.type = 'sine';
        bassLfo.frequency.setValueAtTime(0.13, now);
        const bassLfoGain = ctx.createGain();
        bassLfoGain.gain.setValueAtTime(135, now);
        bassLfo.connect(bassLfoGain);
        bassLfoGain.connect(bassFilter.frequency);
        bassLfo.start(now);

        // Linha de eco dedicada para a cauda longa do ping de sonar em D6
        const sonarDelay = ctx.createDelay(1.0);
        sonarDelay.delayTime.setValueAtTime(0.38, now);
        const sonarFilter = ctx.createBiquadFilter();
        sonarFilter.type = 'lowpass';
        sonarFilter.frequency.setValueAtTime(2200, now);
        const sonarFeedback = ctx.createGain();
        sonarFeedback.gain.setValueAtTime(0.42, now);

        sonarDelay.connect(sonarFilter);
        sonarFilter.connect(busGain);
        sonarFilter.connect(sonarFeedback);
        sonarFeedback.connect(sonarDelay);

        this.splashNodes = {
            busGain,
            bassFilter,
            bassLfo,
            bassLfoGain,
            sonarDelay,
            sonarFeedback,
            sonarFilter
        };

        // Fade-in suave em musicGain
        this.musicGain.gain.cancelScheduledValues(now);
        this.musicGain.gain.setValueAtTime(Math.max(0.0001, this.musicGain.gain.value), now);
        this.musicGain.gain.exponentialRampToValueAtTime(0.56, now + 0.35);

        this.splashCurrentStep = 0;
        this.splashNextNoteTime = now + 0.04;

        this.advanceSplashScheduler();
        this.splashSchedulerId = window.setInterval(
            () => this.advanceSplashScheduler(),
            ProceduralAudio.SCHEDULER_INTERVAL_MS
        );
    }

    /**
     * Encerra a música do splash screen com fade-out suave em musicGain até 0.0001 em 0.5s,
     * interrompe o timer do sequenciador e encerra todos os osciladores para zero uso de CPU.
     */
    public stopSplashMusic(): void {
        this.splashMusicWanted = false;

        if (this.splashSchedulerId !== null) {
            window.clearInterval(this.splashSchedulerId);
            this.splashSchedulerId = null;
        }

        if (!this.ctx || !this.musicGain || !this.splashNodes) {
            this.teardownSplashNodesImmediate();
            return;
        }

        const ctx = this.ctx;
        const now = ctx.currentTime;
        const curVal = Math.max(0.0001, this.musicGain.gain.value);

        this.musicGain.gain.cancelScheduledValues(now);
        this.musicGain.gain.setValueAtTime(curVal, now);
        this.musicGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);

        const stopAt = now + 0.52;
        for (const src of this.splashActiveSources) {
            try {
                src.stop(stopAt);
            } catch {
                // Ignora caso já encerrado
            }
        }
        try {
            this.splashNodes.bassLfo.stop(stopAt);
        } catch {
            // Ignora
        }

        const retiringNodes = this.splashNodes;
        this.splashNodes = null;

        if (this.splashFadeCleanupId !== null) {
            window.clearTimeout(this.splashFadeCleanupId);
            this.splashFadeCleanupId = null;
        }
        if (this.retiringSplashNodes) {
            this.disconnectSplashNodeGroup(this.retiringSplashNodes);
        }
        this.retiringSplashNodes = retiringNodes;
        this.splashFadeCleanupId = window.setTimeout(() => {
            this.splashFadeCleanupId = null;
            if (this.retiringSplashNodes === retiringNodes) {
                this.retiringSplashNodes = null;
            }
            this.disconnectSplashNodeGroup(retiringNodes);
            this.splashActiveSources.clear();
        }, 560);
    }

    private teardownSplashNodesImmediate(): void {
        if (this.splashSchedulerId !== null) {
            window.clearInterval(this.splashSchedulerId);
            this.splashSchedulerId = null;
        }
        if (this.splashNodes) {
            try {
                this.splashNodes.bassLfo.stop();
            } catch {
                // Ignora
            }
            this.disconnectSplashNodeGroup(this.splashNodes);
            this.splashNodes = null;
        }
        for (const src of this.splashActiveSources) {
            try {
                src.stop();
            } catch {
                // Ignora
            }
        }
        this.splashActiveSources.clear();
    }

    private disconnectSplashNodeGroup(nodes: SplashMusicNodes): void {
        try {
            nodes.bassLfo.disconnect();
            nodes.bassLfoGain.disconnect();
            nodes.bassFilter.disconnect();
            nodes.sonarDelay.disconnect();
            nodes.sonarFilter.disconnect();
            nodes.sonarFeedback.disconnect();
            nodes.busGain.disconnect();
        } catch {
            // Ignora desconexões repetidas
        }
    }

    private trackSplashSource(src: AudioScheduledSourceNode, onCleanup: () => void): void {
        this.splashActiveSources.add(src);
        src.onended = () => {
            this.splashActiveSources.delete(src);
            onCleanup();
        };
    }

    private advanceSplashScheduler(): void {
        if (!this.ctx || !this.splashNodes || !this.splashMusicWanted) {
            return;
        }
        const horizon = this.ctx.currentTime + ProceduralAudio.LOOKAHEAD_SEC;
        while (this.splashNextNoteTime < horizon) {
            this.scheduleSplashStep(this.splashCurrentStep, this.splashNextNoteTime);
            this.splashNextNoteTime += ProceduralAudio.SPLASH_STEP_SEC;
            this.splashCurrentStep = (this.splashCurrentStep + 1) % 128; // 8 compassos * 16 steps
        }
    }

    private scheduleSplashStep(step128: number, t: number): void {
        if (!this.ctx || !this.splashNodes) {
            return;
        }
        const barIdx = Math.floor(step128 / 16);
        const stepInBar = step128 % 16;

        // 1. Baixo pulsante em colcheias contínuas (a cada 2 semicolcheias)
        if (stepInBar % 2 === 0) {
            const bassFreq = SPLASH_BASS_BARS[barIdx % SPLASH_BASS_BARS.length];
            const accent = stepInBar === 0 || stepInBar === 8 ? 1.0 : 0.78;
            this.scheduleSplashBassEighth(t, bassFreq, accent);
        }

        // 2. Tema principal (metais/cordas sintéticas: sawtooth + triangle ±8 cents)
        for (let i = 0; i < SPLASH_MELODY.length; i++) {
            const ev = SPLASH_MELODY[i];
            if (ev.step === step128) {
                this.scheduleSplashSynthLead(
                    t,
                    ev.freq,
                    ev.lenSteps * ProceduralAudio.SPLASH_STEP_SEC
                );
            }
        }

        // 3. Caixa militar seca (cadência discreta de marcha naval em bandpass ~1800 Hz)
        if (stepInBar === 4 || stepInBar === 12) {
            this.scheduleSplashMilitarySnare(t, 0.085);
        } else if (stepInBar === 7 || stepInBar === 14) {
            this.scheduleSplashMilitarySnare(t, 0.036);
        } else if (stepInBar === 15 && barIdx % 2 === 1) {
            this.scheduleSplashMilitarySnare(t, 0.052);
        }

        // 4. Ping atmosférico de sonar em Ré (D6 / ~1174 Hz) a cada 4 compassos
        if (stepInBar === 0 && barIdx % 4 === 0) {
            this.scheduleSplashSonarPingD6(t);
        }
    }

    private scheduleSplashBassEighth(t: number, freq: number, accent: number): void {
        if (!this.ctx || !this.splashNodes) return;
        const ctx = this.ctx;
        const dur = ProceduralAudio.SPLASH_STEP_SEC * 1.92;

        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, t);

        const env = ctx.createGain();
        const peak = 0.24 * accent;
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(peak, t + 0.012);
        env.gain.exponentialRampToValueAtTime(0.0008, t + dur);

        osc.connect(env);
        env.connect(this.splashNodes.bassFilter);

        osc.start(t);
        osc.stop(t + dur + 0.01);
        this.trackSplashSource(osc, () => {
            osc.disconnect();
            env.disconnect();
        });
    }

    private scheduleSplashSynthLead(t: number, freq: number, durationSec: number): void {
        if (!this.ctx || !this.splashNodes) return;
        const ctx = this.ctx;

        const oscSaw = ctx.createOscillator();
        oscSaw.type = 'sawtooth';
        oscSaw.frequency.setValueAtTime(freq, t);
        oscSaw.detune.setValueAtTime(8, t);

        const oscTri = ctx.createOscillator();
        oscTri.type = 'triangle';
        oscTri.frequency.setValueAtTime(freq, t);
        oscTri.detune.setValueAtTime(-8, t);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.setValueAtTime(1.2, t);
        filter.frequency.setValueAtTime(920, t);
        filter.frequency.exponentialRampToValueAtTime(1950, t + Math.min(0.28, durationSec * 0.35));
        filter.frequency.exponentialRampToValueAtTime(880, t + durationSec + 0.22);

        const env = ctx.createGain();
        const attack = Math.min(0.22, durationSec * 0.28);
        const release = 0.26;
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.115, t + attack);
        env.gain.setValueAtTime(0.105, Math.max(t + attack, t + durationSec - 0.05));
        env.gain.exponentialRampToValueAtTime(0.0001, t + durationSec + release);

        oscSaw.connect(filter);
        oscTri.connect(filter);
        filter.connect(env);
        env.connect(this.splashNodes.busGain);

        const stopTime = t + durationSec + release + 0.02;
        oscSaw.start(t);
        oscTri.start(t);
        oscSaw.stop(stopTime);
        oscTri.stop(stopTime);

        let endedCount = 0;
        const cleanupBoth = () => {
            endedCount++;
            if (endedCount >= 2) {
                oscSaw.disconnect();
                oscTri.disconnect();
                filter.disconnect();
                env.disconnect();
            }
        };
        this.trackSplashSource(oscSaw, cleanupBoth);
        this.trackSplashSource(oscTri, cleanupBoth);
    }

    private scheduleSplashMilitarySnare(t: number, peakGain: number): void {
        if (!this.ctx || !this.splashNodes || !this.whiteNoiseBuffer) return;
        const ctx = this.ctx;

        const src = ctx.createBufferSource();
        src.buffer = this.whiteNoiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1800, t);
        bp.Q.setValueAtTime(2.3, t);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(peakGain, t + 0.003);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.068);

        src.connect(bp);
        bp.connect(env);
        env.connect(this.splashNodes.busGain);

        const offset = (this.splashCurrentStep * 0.07) % 1.4;
        src.start(t, offset, 0.08);
        src.stop(t + 0.075);
        this.trackSplashSource(src, () => {
            src.disconnect();
            bp.disconnect();
            env.disconnect();
        });
    }

    private scheduleSplashSonarPingD6(t: number): void {
        if (!this.ctx || !this.splashNodes) return;
        const ctx = this.ctx;

        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(NOTE_HZ.D6, t); // D6 ~1174.66 Hz

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(0.078, t + 0.005);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 1.15);

        osc.connect(env);
        env.connect(this.splashNodes.busGain);
        env.connect(this.splashNodes.sonarDelay);

        osc.start(t);
        osc.stop(t + 1.18);
        this.trackSplashSource(osc, () => {
            osc.disconnect();
            env.disconnect();
        });
    }

    // =========================================================================
    // 3. LOOPS CONTÍNUOS REATIVOS (DIESEL/ELÉTRICO, OCEANO, CATALINA, CORVETA)
    // =========================================================================

    public setGameplayActive(active: boolean): void {
        this.gameplayActive = active;
        if (!active) {
            this.teardownGameplayLoops();
            return;
        }
        const ctx = this.getRunningContext();
        if (ctx && !this.loops) {
            this.bootContinuousLoops();
        }
    }

    public setGameplayPaused(paused: boolean): void {
        this.gameplayPaused = paused;
        if (!this.ctx || !this.loops) {
            return;
        }
        const now = this.ctx.currentTime;
        this.loops.loopMasterGain.gain.setTargetAtTime(paused ? 0.0 : 1.0, now, 0.08);
        if (paused && this.catalinaLoop && !this.catalinaLoop.stopping) {
            this.catalinaLoop.distGain.gain.setTargetAtTime(0.0, now, 0.06);
        }
        if (paused && this.corvetteLoop && !this.corvetteLoop.stopping) {
            this.corvetteLoop.outGain.gain.setTargetAtTime(0.0, now, 0.06);
        }
    }

    private bootContinuousLoops(): void {
        if (
            !this.ctx ||
            !this.ambientGain ||
            !this.pinkNoiseBuffer ||
            !this.brownNoiseBuffer ||
            this.loops
        ) {
            return;
        }

        const ctx = this.ctx;
        const now = ctx.currentTime;

        const loopMasterGain = ctx.createGain();
        loopMasterGain.gain.setValueAtTime(this.gameplayPaused ? 0 : 1, now);
        loopMasterGain.connect(this.ambientGain);

        // --- Motor Diesel (0m): sawtooth grave 32-58 Hz modulado por LFO + ruído marrom filtrado ---
        const dieselBusGain = ctx.createGain();
        dieselBusGain.gain.setValueAtTime(0.1, now);
        dieselBusGain.connect(loopMasterGain);

        const dieselPistonVca = ctx.createGain();
        dieselPistonVca.gain.setValueAtTime(0.68, now);
        dieselPistonVca.connect(dieselBusGain);

        const dieselLfo = ctx.createOscillator();
        dieselLfo.type = 'sine';
        dieselLfo.frequency.setValueAtTime(8.2, now);
        const dieselLfoGain = ctx.createGain();
        dieselLfoGain.gain.setValueAtTime(0.32, now);
        dieselLfo.connect(dieselLfoGain);
        dieselLfoGain.connect(dieselPistonVca.gain);

        const dieselOsc = ctx.createOscillator();
        dieselOsc.type = 'sawtooth';
        dieselOsc.frequency.setValueAtTime(41, now);
        const dieselOscFilter = ctx.createBiquadFilter();
        dieselOscFilter.type = 'lowpass';
        dieselOscFilter.frequency.setValueAtTime(165, now);
        dieselOscFilter.Q.setValueAtTime(1.4, now);
        dieselOsc.connect(dieselOscFilter);
        dieselOscFilter.connect(dieselPistonVca);

        const dieselNoiseSrc = ctx.createBufferSource();
        dieselNoiseSrc.buffer = this.brownNoiseBuffer;
        dieselNoiseSrc.loop = true;
        const dieselNoiseFilter = ctx.createBiquadFilter();
        dieselNoiseFilter.type = 'lowpass';
        dieselNoiseFilter.frequency.setValueAtTime(190, now);
        dieselNoiseSrc.connect(dieselNoiseFilter);
        dieselNoiseFilter.connect(dieselPistonVca);

        // --- Motor Elétrico (15m / 50m): duas senoides harmônicas (~90 Hz e ~180 Hz) ---
        const elecBusGain = ctx.createGain();
        elecBusGain.gain.setValueAtTime(0.0001, now);
        elecBusGain.connect(loopMasterGain);

        const elecOsc1 = ctx.createOscillator();
        elecOsc1.type = 'sine';
        elecOsc1.frequency.setValueAtTime(90, now);
        elecOsc1.connect(elecBusGain);

        const elecOsc2 = ctx.createOscillator();
        elecOsc2.type = 'sine';
        elecOsc2.frequency.setValueAtTime(180, now);
        const elecOsc2Gain = ctx.createGain();
        elecOsc2Gain.gain.setValueAtTime(0.42, now);
        elecOsc2.connect(elecOsc2Gain);
        elecOsc2Gain.connect(elecBusGain);

        // --- Ambiente Oceânico: ruído rosa em loop com lowpass e LFO lento de ondas ---
        const oceanNoiseSrc = ctx.createBufferSource();
        oceanNoiseSrc.buffer = this.pinkNoiseBuffer;
        oceanNoiseSrc.loop = true;

        const oceanFilter = ctx.createBiquadFilter();
        oceanFilter.type = 'lowpass';
        oceanFilter.frequency.setValueAtTime(920, now);
        oceanFilter.Q.setValueAtTime(0.65, now);

        const oceanVca = ctx.createGain();
        oceanVca.gain.setValueAtTime(0.075, now);

        const oceanWaveLfo = ctx.createOscillator();
        oceanWaveLfo.type = 'sine';
        oceanWaveLfo.frequency.setValueAtTime(0.16, now);

        const oceanWaveFreqGain = ctx.createGain();
        oceanWaveFreqGain.gain.setValueAtTime(290, now);
        const oceanWaveAmpGain = ctx.createGain();
        oceanWaveAmpGain.gain.setValueAtTime(0.022, now);

        oceanWaveLfo.connect(oceanWaveFreqGain);
        oceanWaveFreqGain.connect(oceanFilter.frequency);
        oceanWaveLfo.connect(oceanWaveAmpGain);
        oceanWaveAmpGain.connect(oceanVca.gain);

        oceanNoiseSrc.connect(oceanFilter);
        oceanFilter.connect(oceanVca);
        oceanVca.connect(loopMasterGain);

        dieselOsc.start(now);
        dieselLfo.start(now);
        dieselNoiseSrc.start(now);
        elecOsc1.start(now);
        elecOsc2.start(now);
        oceanNoiseSrc.start(now);
        oceanWaveLfo.start(now);

        this.loops = {
            loopMasterGain,
            dieselOsc,
            dieselOscFilter,
            dieselPistonVca,
            dieselLfo,
            dieselLfoGain,
            dieselNoiseSrc,
            dieselNoiseFilter,
            dieselBusGain,
            elecOsc1,
            elecOsc2,
            elecOsc2Gain,
            elecBusGain,
            oceanNoiseSrc,
            oceanFilter,
            oceanWaveLfo,
            oceanWaveFreqGain,
            oceanWaveAmpGain,
            oceanVca
        };
    }

    /** Atualiza continuamente filtros e loops reativos via setTargetAtTime sem estalos. */
    public updateGameplay(dt: number, state: GameplayAudioTelemetry): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.underwaterFilter) {
            return;
        }
        if (!this.loops) {
            this.bootContinuousLoops();
        }
        if (!this.loops || this.gameplayPaused) {
            return;
        }

        const now = ctx.currentTime;
        const depthM = Math.max(0, state.depthM);
        this.currentDepthM = depthM;

        // 1. Filtro Subaquático Global (18000 Hz em 0m -> ~660 Hz em 15m -> ~520 Hz em 50m)
        let targetGlobalCutoff = 18000;
        if (depthM > 0.25) {
            if (depthM <= 15) {
                const u = Math.pow(Math.min(1, depthM / 15), 0.62);
                targetGlobalCutoff = 18000 * Math.pow(660 / 18000, u);
            } else {
                const u = Math.min(1, (depthM - 15) / 35);
                targetGlobalCutoff = 660 + (520 - 660) * u;
            }
        }
        this.underwaterFilter.frequency.setTargetAtTime(targetGlobalCutoff, now, 0.09);

        // 2. Crossfade suave Diesel (0m) <-> Elétrico (depth > 2m)
        const elecBlend = Math.max(0, Math.min(1, (depthM - 1.5) / 1.4));
        const dieselBlend = 1 - elecBlend;

        const dCfg = DIESEL_STAGE_PARAMS[state.throttleStage];
        const powerBoost = Math.min(1.15, 0.72 + Math.abs(state.enginePower) * 0.42);
        this.loops.dieselOsc.frequency.setTargetAtTime(dCfg.freq, now, 0.12);
        this.loops.dieselOscFilter.frequency.setTargetAtTime(dCfg.freq * 3.8, now, 0.12);
        this.loops.dieselLfo.frequency.setTargetAtTime(dCfg.lfoHz, now, 0.12);
        this.loops.dieselNoiseFilter.frequency.setTargetAtTime(dCfg.noiseCutoff, now, 0.14);
        this.loops.dieselBusGain.gain.setTargetAtTime(
            dCfg.gain * powerBoost * dieselBlend,
            now,
            0.1
        );

        const eCfg = ELECTRIC_STAGE_PARAMS[state.throttleStage];
        this.loops.elecOsc1.frequency.setTargetAtTime(eCfg.freq1, now, 0.14);
        this.loops.elecOsc2.frequency.setTargetAtTime(eCfg.freq1 * 2, now, 0.14);
        this.loops.elecBusGain.gain.setTargetAtTime(eCfg.gain * elecBlend, now, 0.1);

        // 3. Ambiente Oceânico (ondas vivas na superfície vs. grave abafado quando submerso)
        const oceanBaseFreq =
            depthM <= 2 ? 920 : depthM <= 18 ? 230 : 165;
        const oceanModDepth = depthM <= 2 ? 290 : 32;
        const oceanBaseGain = depthM <= 2 ? 0.072 : 0.095;
        const oceanAmpMod = depthM <= 2 ? 0.022 : 0.006;

        this.loops.oceanFilter.frequency.setTargetAtTime(oceanBaseFreq, now, 0.18);
        this.loops.oceanWaveFreqGain.gain.setTargetAtTime(oceanModDepth, now, 0.18);
        this.loops.oceanVca.gain.setTargetAtTime(oceanBaseGain, now, 0.18);
        this.loops.oceanWaveAmpGain.gain.setTargetAtTime(oceanAmpMod, now, 0.18);

        // 4. Aeronave PBY Catalina (Hélice + Proximidade + Doppler simples, encerrando ao sair)
        this.updateCatalinaPropellerLoop(ctx, now, dt, state);

        // 5. Motor da Corveta (proximidade + reforço discreto no Hidrofone GHG em 50m)
        this.updateCorvetteEngineLoop(ctx, now, state);
    }

    private updateCatalinaPropellerLoop(
        ctx: AudioContext,
        now: number,
        dt: number,
        state: GameplayAudioTelemetry
    ): void {
        if (!state.catalinaInScene || !this.sfxGain) {
            this.prevCatalinaDistM = null;
            this.stopCatalinaLoop(ctx);
            return;
        }

        if (!this.catalinaLoop || this.catalinaLoop.stopping) {
            this.catalinaLoop = this.createCatalinaLoop(ctx, now);
        }
        const cat = this.catalinaLoop;
        if (!cat) return;

        const dist = Math.max(10, state.catalinaDistanceM);
        let radialSpeed = 0;
        if (this.prevCatalinaDistM !== null && dt > 0.001) {
            radialSpeed = (dist - this.prevCatalinaDistM) / dt; // negativo = aproximando
        }
        this.prevCatalinaDistM = dist;

        // Efeito Doppler simples mantendo a fundamental na faixa ~75–105 Hz
        const doppler = Math.max(0.84, Math.min(1.18, 1 - radialSpeed / 340));
        const basePropHz = Math.max(75, Math.min(105, 89 * doppler));
        const bladeRateHz = Math.max(17, Math.min(27, basePropHz * 0.24));

        const prox = Math.max(0, Math.min(1, 1 - (dist - 45) / 880));
        const depthAtten = state.depthState === 'DEEP' ? 0.22 : state.depthState === 'PERISCOPE' ? 0.62 : 1.0;
        const targetGain = prox * prox * 0.19 * depthAtten;

        cat.osc1.frequency.setTargetAtTime(basePropHz, now, 0.1);
        cat.osc2.frequency.setTargetAtTime(basePropHz * 1.012, now, 0.1);
        cat.bladeLfo.frequency.setTargetAtTime(bladeRateHz, now, 0.1);
        cat.filter.frequency.setTargetAtTime(280 + prox * 460, now, 0.12);
        cat.distGain.gain.setTargetAtTime(targetGain, now, 0.09);
    }

    private createCatalinaLoop(ctx: AudioContext, now: number): CatalinaLoopNodes | null {
        if (!this.sfxGain) return null;

        const osc1 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc1.frequency.setValueAtTime(89, now);

        const osc2 = ctx.createOscillator();
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(90.1, now);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(420, now);
        filter.Q.setValueAtTime(1.3, now);

        const bladeVca = ctx.createGain();
        bladeVca.gain.setValueAtTime(0.66, now);

        const bladeLfo = ctx.createOscillator();
        bladeLfo.type = 'sine';
        bladeLfo.frequency.setValueAtTime(21.5, now);
        const bladeLfoGain = ctx.createGain();
        bladeLfoGain.gain.setValueAtTime(0.34, now);

        bladeLfo.connect(bladeLfoGain);
        bladeLfoGain.connect(bladeVca.gain);

        const distGain = ctx.createGain();
        distGain.gain.setValueAtTime(0.0001, now);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(bladeVca);
        bladeVca.connect(distGain);
        distGain.connect(this.sfxGain);

        osc1.start(now);
        osc2.start(now);
        bladeLfo.start(now);

        return {
            osc1,
            osc2,
            filter,
            bladeVca,
            bladeLfo,
            bladeLfoGain,
            distGain,
            stopping: false
        };
    }

    private stopCatalinaLoop(ctx: AudioContext): void {
        if (!this.catalinaLoop || this.catalinaLoop.stopping) {
            return;
        }
        const cat = this.catalinaLoop;
        cat.stopping = true;
        this.catalinaLoop = null;

        const now = ctx.currentTime;
        cat.distGain.gain.cancelScheduledValues(now);
        cat.distGain.gain.setValueAtTime(cat.distGain.gain.value, now);
        cat.distGain.gain.linearRampToValueAtTime(0, now + 0.08);

        const stopAt = now + 0.09;
        try {
            cat.osc1.stop(stopAt);
            cat.osc2.stop(stopAt);
            cat.bladeLfo.stop(stopAt);
        } catch {
            // Ignora
        }
        cat.osc1.onended = () => {
            try {
                cat.osc1.disconnect();
                cat.osc2.disconnect();
                cat.bladeLfo.disconnect();
                cat.bladeLfoGain.disconnect();
                cat.filter.disconnect();
                cat.bladeVca.disconnect();
                cat.distGain.disconnect();
            } catch {
                // Ignora
            }
        };
    }

    private updateCorvetteEngineLoop(
        ctx: AudioContext,
        now: number,
        state: GameplayAudioTelemetry
    ): void {
        const shouldRun =
            state.corvetteActive &&
            (state.corvetteDistanceM < 620 || state.corvetteInHydrophone);

        if (!shouldRun || !this.ambientGain || !this.brownNoiseBuffer) {
            this.stopCorvetteLoop(ctx);
            return;
        }

        if (!this.corvetteLoop || this.corvetteLoop.stopping) {
            this.corvetteLoop = this.createCorvetteLoop(ctx, now);
        }
        const cv = this.corvetteLoop;
        if (!cv) return;

        const prox = Math.max(0, Math.min(1, 1 - (state.corvetteDistanceM - 60) / 520));
        let targetGain = prox * prox * 0.115;

        // Reforço discreto quando detectada no Hidrofone GHG em 50m (DEEP)
        if (state.depthState === 'DEEP' && state.corvetteInHydrophone) {
            targetGain += 0.058 * Math.max(0.25, Math.min(1, state.corvetteHydroSignal));
        }

        cv.outGain.gain.setTargetAtTime(Math.min(0.16, targetGain), now, 0.14);
    }

    private createCorvetteLoop(ctx: AudioContext, now: number): CorvetteLoopNodes | null {
        if (!this.ambientGain || !this.brownNoiseBuffer) return null;

        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(47, now);

        const noiseSrc = ctx.createBufferSource();
        noiseSrc.buffer = this.brownNoiseBuffer;
        noiseSrc.loop = true;

        const noiseFilter = ctx.createBiquadFilter();
        noiseFilter.type = 'bandpass';
        noiseFilter.frequency.setValueAtTime(240, now);
        noiseFilter.Q.setValueAtTime(1.5, now);

        const beatVca = ctx.createGain();
        beatVca.gain.setValueAtTime(0.65, now);

        const beatLfo = ctx.createOscillator();
        beatLfo.type = 'sine';
        beatLfo.frequency.setValueAtTime(5.4, now);
        const beatLfoGain = ctx.createGain();
        beatLfoGain.gain.setValueAtTime(0.35, now);

        beatLfo.connect(beatLfoGain);
        beatLfoGain.connect(beatVca.gain);

        const outGain = ctx.createGain();
        outGain.gain.setValueAtTime(0.0001, now);

        osc.connect(beatVca);
        noiseSrc.connect(noiseFilter);
        noiseFilter.connect(beatVca);
        beatVca.connect(outGain);
        outGain.connect(this.ambientGain);

        osc.start(now);
        noiseSrc.start(now);
        beatLfo.start(now);

        return {
            osc,
            noiseSrc,
            noiseFilter,
            beatVca,
            beatLfo,
            beatLfoGain,
            outGain,
            stopping: false
        };
    }

    private stopCorvetteLoop(ctx: AudioContext): void {
        if (!this.corvetteLoop || this.corvetteLoop.stopping) {
            return;
        }
        const cv = this.corvetteLoop;
        cv.stopping = true;
        this.corvetteLoop = null;

        const now = ctx.currentTime;
        cv.outGain.gain.cancelScheduledValues(now);
        cv.outGain.gain.setValueAtTime(cv.outGain.gain.value, now);
        cv.outGain.gain.linearRampToValueAtTime(0, now + 0.08);

        const stopAt = now + 0.09;
        try {
            cv.osc.stop(stopAt);
            cv.noiseSrc.stop(stopAt);
            cv.beatLfo.stop(stopAt);
        } catch {
            // Ignora
        }
        cv.osc.onended = () => {
            try {
                cv.osc.disconnect();
                cv.noiseSrc.disconnect();
                cv.noiseFilter.disconnect();
                cv.beatLfo.disconnect();
                cv.beatLfoGain.disconnect();
                cv.beatVca.disconnect();
                cv.outGain.disconnect();
            } catch {
                // Ignora
            }
        };
    }

    private teardownGameplayLoops(): void {
        if (this.ctx) {
            this.stopCatalinaLoop(this.ctx);
            this.stopCorvetteLoop(this.ctx);
        }
        if (!this.loops) {
            return;
        }
        const l = this.loops;
        this.loops = null;
        try {
            l.dieselOsc.stop();
            l.dieselLfo.stop();
            l.dieselNoiseSrc.stop();
            l.elecOsc1.stop();
            l.elecOsc2.stop();
            l.oceanNoiseSrc.stop();
            l.oceanWaveLfo.stop();
        } catch {
            // Ignora
        }
        try {
            l.dieselOsc.disconnect();
            l.dieselOscFilter.disconnect();
            l.dieselLfo.disconnect();
            l.dieselLfoGain.disconnect();
            l.dieselNoiseSrc.disconnect();
            l.dieselNoiseFilter.disconnect();
            l.dieselPistonVca.disconnect();
            l.dieselBusGain.disconnect();
            l.elecOsc1.disconnect();
            l.elecOsc2.disconnect();
            l.elecOsc2Gain.disconnect();
            l.elecBusGain.disconnect();
            l.oceanNoiseSrc.disconnect();
            l.oceanFilter.disconnect();
            l.oceanWaveLfo.disconnect();
            l.oceanWaveFreqGain.disconnect();
            l.oceanWaveAmpGain.disconnect();
            l.oceanVca.disconnect();
            l.loopMasterGain.disconnect();
        } catch {
            // Ignora
        }
    }

    // =========================================================================
    // 4. EFEITOS SONOROS PONTUAIS (ONE-SHOTS COM LIMPEZA AUTOMÁTICA DE NÓS)
    // =========================================================================

    private distanceAttenuation(distanceM: number, maxRangeM = 1350): number {
        if (distanceM <= 0) return 1.0;
        const norm = Math.max(0, Math.min(1, 1 - distanceM / maxRangeM));
        return Math.max(0.08, norm * norm);
    }

    /** Telégrafo de Máquinas (W/S): clique metálico curto (senoide ~1200 Hz + pulso de ruído de 25 ms). */
    public playTelegraphClick(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || !this.whiteNoiseBuffer) return;
        const now = ctx.currentTime;
        const depthComp = 1 + Math.min(1, this.currentDepthM / 15) * 1.65;

        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1240, now);
        osc.frequency.exponentialRampToValueAtTime(1120, now + 0.048);

        const oscEnv = ctx.createGain();
        oscEnv.gain.setValueAtTime(0.0001, now);
        oscEnv.gain.linearRampToValueAtTime(0.18 * depthComp, now + 0.002);
        oscEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);

        osc.connect(oscEnv);
        oscEnv.connect(this.sfxGain);

        const noise = ctx.createBufferSource();
        noise.buffer = this.whiteNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2200, now);
        bp.Q.setValueAtTime(2.2, now);

        const noiseEnv = ctx.createGain();
        noiseEnv.gain.setValueAtTime(0.16 * depthComp, now);
        noiseEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);

        noise.connect(bp);
        bp.connect(noiseEnv);
        noiseEnv.connect(this.sfxGain);

        osc.start(now);
        osc.stop(now + 0.058);
        noise.start(now, Math.random() * 1.2, 0.03);
        noise.stop(now + 0.03);

        osc.onended = () => {
            osc.disconnect();
            oscEnv.disconnect();
        };
        noise.onended = () => {
            noise.disconnect();
            bp.disconnect();
            noiseEnv.disconnect();
        };
    }

    /**
     * Alerta de Mergulho / Crash Dive (E+E / C) e Aviso de Catalina:
     * Sirene naval clássica (klaxon) com 2 osciladores square/sawtooth (~310 Hz e ~330 Hz)
     * filtrados em bandpass disparando 2 pulsos curtos.
     */
    public playKlaxon(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain) return;
        const now = ctx.currentTime;
        if (now - this.lastKlaxonTime < 0.55) {
            return;
        }
        this.lastKlaxonTime = now;

        const pulses: Array<[number, number]> = [
            [0.0, 0.24],
            [0.31, 0.27]
        ];

        for (const [offset, dur] of pulses) {
            const t0 = now + offset;
            const tEnd = t0 + dur;

            const osc1 = ctx.createOscillator();
            osc1.type = 'sawtooth';
            osc1.frequency.setValueAtTime(255, t0);
            osc1.frequency.linearRampToValueAtTime(310, t0 + 0.045);
            osc1.frequency.setValueAtTime(310, tEnd - 0.05);
            osc1.frequency.linearRampToValueAtTime(268, tEnd);

            const osc2 = ctx.createOscillator();
            osc2.type = 'square';
            osc2.frequency.setValueAtTime(272, t0);
            osc2.frequency.linearRampToValueAtTime(330, t0 + 0.045);
            osc2.frequency.setValueAtTime(330, tEnd - 0.05);
            osc2.frequency.linearRampToValueAtTime(286, tEnd);

            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime(740, t0);
            bp.Q.setValueAtTime(1.55, t0);

            const env = ctx.createGain();
            env.gain.setValueAtTime(0.0001, t0);
            env.gain.linearRampToValueAtTime(0.24, t0 + 0.018);
            env.gain.setValueAtTime(0.22, tEnd - 0.045);
            env.gain.exponentialRampToValueAtTime(0.0001, tEnd);

            osc1.connect(bp);
            osc2.connect(bp);
            bp.connect(env);
            env.connect(this.sfxGain);

            osc1.start(t0);
            osc2.start(t0);
            osc1.stop(tEnd + 0.01);
            osc2.stop(tEnd + 0.01);

            let ended = 0;
            const cleanup = () => {
                ended++;
                if (ended >= 2) {
                    osc1.disconnect();
                    osc2.disconnect();
                    bp.disconnect();
                    env.disconnect();
                }
            };
            osc1.onended = cleanup;
            osc2.onended = cleanup;
        }
    }

    /**
     * Canhão 88mm (Submarino) e Canhão da Corveta:
     * Senoide caindo de 160 Hz -> 32 Hz em 0.25s + ruído branco em lowpass 3500 Hz -> 200 Hz em 0.6s.
     */
    public playCannonFire(isPlayer88mm = true, distanceM = 0): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || !this.whiteNoiseBuffer) return;
        const now = ctx.currentTime;
        if (!isPlayer88mm && now - this.lastCannonFireTime < 0.09) return;
        this.lastCannonFireTime = now;
        const atten = isPlayer88mm ? 1.0 : this.distanceAttenuation(distanceM, 950) * 0.78;

        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(160, now);
        osc.frequency.exponentialRampToValueAtTime(32, now + 0.25);

        const oscEnv = ctx.createGain();
        oscEnv.gain.setValueAtTime(0.46 * atten, now);
        oscEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

        osc.connect(oscEnv);
        oscEnv.connect(this.sfxGain);

        const noise = ctx.createBufferSource();
        noise.buffer = this.whiteNoiseBuffer;

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(3500, now);
        lp.frequency.exponentialRampToValueAtTime(200, now + 0.6);
        lp.Q.setValueAtTime(0.9, now);

        const noiseEnv = ctx.createGain();
        noiseEnv.gain.setValueAtTime(0.0001, now);
        noiseEnv.gain.linearRampToValueAtTime(0.42 * atten, now + 0.005);
        noiseEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);

        noise.connect(lp);
        lp.connect(noiseEnv);
        noiseEnv.connect(this.sfxGain);

        osc.start(now);
        osc.stop(now + 0.27);
        noise.start(now, Math.random() * 1.1, 0.62);
        noise.stop(now + 0.62);

        osc.onended = () => {
            osc.disconnect();
            oscEnv.disconnect();
        };
        noise.onended = () => {
            noise.disconnect();
            lp.disconnect();
            noiseEnv.disconnect();
        };
    }

    /** Clique metálico seco ao final do cooldown do 88mm simulando o fechamento da culatra recarregada. */
    public playBreechReloadClick(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || !this.whiteNoiseBuffer) return;
        const now = ctx.currentTime;

        const clicks: Array<{ delay: number; f0: number; f1: number; gain: number }> = [
            { delay: 0.0, f0: 780, f1: 510, gain: 0.13 },
            { delay: 0.048, f0: 1120, f1: 680, gain: 0.19 }
        ];

        for (const c of clicks) {
            const t0 = now + c.delay;
            const osc = ctx.createOscillator();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(c.f0, t0);
            osc.frequency.exponentialRampToValueAtTime(c.f1, t0 + 0.032);

            const env = ctx.createGain();
            env.gain.setValueAtTime(c.gain, t0);
            env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.036);

            osc.connect(env);
            env.connect(this.sfxGain);

            const noise = ctx.createBufferSource();
            noise.buffer = this.whiteNoiseBuffer;
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime(2650, t0);
            bp.Q.setValueAtTime(3.2, t0);

            const nEnv = ctx.createGain();
            nEnv.gain.setValueAtTime(c.gain * 0.9, t0);
            nEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.022);

            noise.connect(bp);
            bp.connect(nEnv);
            nEnv.connect(this.sfxGain);

            osc.start(t0);
            osc.stop(t0 + 0.04);
            noise.start(t0, Math.random() * 1.2, 0.026);
            noise.stop(t0 + 0.026);

            osc.onended = () => {
                osc.disconnect();
                env.disconnect();
            };
            noise.onended = () => {
                noise.disconnect();
                bp.disconnect();
                nEnv.disconnect();
            };
        }
    }

    /**
     * Lançamento de Torpedo (Espaço):
     * Sopro pressurizado curto (ruído branco em bandpass 1800 Hz -> 400 Hz em 0.45s) + breve ruído de bolhas.
     */
    public playTorpedoLaunch(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || !this.whiteNoiseBuffer) return;
        const now = ctx.currentTime;

        // 1. Sopro de ar comprimido do tubo
        const airSrc = ctx.createBufferSource();
        airSrc.buffer = this.whiteNoiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1800, now);
        bp.frequency.exponentialRampToValueAtTime(400, now + 0.45);
        bp.Q.setValueAtTime(2.6, now);

        const airEnv = ctx.createGain();
        airEnv.gain.setValueAtTime(0.0001, now);
        airEnv.gain.linearRampToValueAtTime(0.36, now + 0.015);
        airEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);

        airSrc.connect(bp);
        bp.connect(airEnv);
        airEnv.connect(this.sfxGain);

        airSrc.start(now, Math.random(), 0.48);
        airSrc.stop(now + 0.48);
        airSrc.onended = () => {
            airSrc.disconnect();
            bp.disconnect();
            airEnv.disconnect();
        };

        // 2. Breve ruído de bolhas na saída do tubo
        const bubbleOffsets = [0.07, 0.13, 0.19, 0.27, 0.35, 0.43];
        for (let i = 0; i < bubbleOffsets.length; i++) {
            const t0 = now + bubbleOffsets[i];
            const baseF = 540 + ((i * 173) % 420);
            const bOsc = ctx.createOscillator();
            bOsc.type = 'sine';
            bOsc.frequency.setValueAtTime(baseF, t0);
            bOsc.frequency.exponentialRampToValueAtTime(baseF * 1.48, t0 + 0.048);

            const bEnv = ctx.createGain();
            const amp = 0.085 * (1 - i * 0.11);
            bEnv.gain.setValueAtTime(0.0001, t0);
            bEnv.gain.linearRampToValueAtTime(amp, t0 + 0.006);
            bEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.052);

            bOsc.connect(bEnv);
            bEnv.connect(this.sfxGain);

            bOsc.start(t0);
            bOsc.stop(t0 + 0.056);
            bOsc.onended = () => {
                bOsc.disconnect();
                bEnv.disconnect();
            };
        }
    }

    /**
     * Rajada de Metralhadora (Catalina):
     * Sequência rápida de pulsos curtos (70–90 ms de intervalo) combinando ruído em bandpass (~1400 Hz)
     * e transiente seco.
     */
    public playFlak20Shot(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || !this.whiteNoiseBuffer) return;
        const now = ctx.currentTime;
        if (now - this.lastFlak20ShotTime < 0.06) return;
        this.lastFlak20ShotTime = now;

        const body = ctx.createOscillator();
        body.type = 'triangle';
        body.frequency.setValueAtTime(460, now);
        body.frequency.exponentialRampToValueAtTime(135, now + 0.075);
        const bodyEnv = ctx.createGain();
        bodyEnv.gain.setValueAtTime(0.19, now);
        bodyEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.082);
        body.connect(bodyEnv);
        bodyEnv.connect(this.sfxGain);

        const snap = ctx.createBufferSource();
        snap.buffer = this.whiteNoiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.setValueAtTime(1800, now);
        const snapEnv = ctx.createGain();
        snapEnv.gain.setValueAtTime(0.12, now);
        snapEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
        snap.connect(filter);
        filter.connect(snapEnv);
        snapEnv.connect(this.sfxGain);

        body.start(now);
        body.stop(now + 0.09);
        snap.start(now, Math.random() * 1.2, 0.05);
        snap.stop(now + 0.05);
        body.onended = () => {
            body.disconnect();
            bodyEnv.disconnect();
        };
        snap.onended = () => {
            snap.disconnect();
            filter.disconnect();
            snapEnv.disconnect();
        };
    }

    public playFlakMagazineClick(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain) return;
        const now = ctx.currentTime;
        const delays = [0, 0.065, 0.13];
        for (let i = 0; i < delays.length; i++) {
            const start = now + delays[i];
            const click = ctx.createOscillator();
            click.type = 'square';
            click.frequency.setValueAtTime(i === 1 ? 980 : 720, start);
            click.frequency.exponentialRampToValueAtTime(310, start + 0.028);
            const envelope = ctx.createGain();
            envelope.gain.setValueAtTime(i === 1 ? 0.11 : 0.075, start);
            envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.032);
            click.connect(envelope);
            envelope.connect(this.sfxGain);
            click.start(start);
            click.stop(start + 0.04);
            click.onended = () => {
                click.disconnect();
                envelope.disconnect();
            };
        }
    }

    public playFlakImpact(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || !this.whiteNoiseBuffer) return;
        const now = ctx.currentTime;
        if (now - this.lastFlakImpactTime < 0.06) return;
        this.lastFlakImpactTime = now;
        const impact = ctx.createOscillator();
        impact.type = 'sine';
        impact.frequency.setValueAtTime(920, now);
        impact.frequency.exponentialRampToValueAtTime(280, now + 0.09);
        const impactEnv = ctx.createGain();
        impactEnv.gain.setValueAtTime(0.16, now);
        impactEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
        impact.connect(impactEnv);
        impactEnv.connect(this.sfxGain);

        const noise = ctx.createBufferSource();
        noise.buffer = this.whiteNoiseBuffer;
        const noiseEnv = ctx.createGain();
        noiseEnv.gain.setValueAtTime(0.09, now);
        noiseEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
        noise.connect(noiseEnv);
        noiseEnv.connect(this.sfxGain);
        impact.start(now);
        impact.stop(now + 0.12);
        noise.start(now, Math.random() * 1.2, 0.08);
        noise.stop(now + 0.08);
        impact.onended = () => {
            impact.disconnect();
            impactEnv.disconnect();
        };
        noise.onended = () => {
            noise.disconnect();
            noiseEnv.disconnect();
        };
    }

    public playMachineGunBurst(distanceM = 180, pulseCount = 4): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || !this.whiteNoiseBuffer) return;
        const now = ctx.currentTime;
        const atten = this.distanceAttenuation(distanceM, 650);

        const intervalSec = 0.078; // dentro de 70–90 ms
        for (let i = 0; i < pulseCount; i++) {
            const t0 = now + i * intervalSec;

            // Ruído filtrado em bandpass (~1400 Hz)
            const nSrc = ctx.createBufferSource();
            nSrc.buffer = this.whiteNoiseBuffer;

            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime(1400 + (i % 2 === 0 ? 45 : -45), t0);
            bp.Q.setValueAtTime(2.1, t0);

            const nEnv = ctx.createGain();
            nEnv.gain.setValueAtTime(0.0001, t0);
            nEnv.gain.linearRampToValueAtTime(0.24 * atten, t0 + 0.002);
            nEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.048);

            nSrc.connect(bp);
            bp.connect(nEnv);
            nEnv.connect(this.sfxGain);

            // Transiente seco de percussão mecânica
            const snap = ctx.createOscillator();
            snap.type = 'triangle';
            snap.frequency.setValueAtTime(260, t0);
            snap.frequency.exponentialRampToValueAtTime(78, t0 + 0.02);

            const sEnv = ctx.createGain();
            sEnv.gain.setValueAtTime(0.18 * atten, t0);
            sEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.022);

            snap.connect(sEnv);
            sEnv.connect(this.sfxGain);

            nSrc.start(t0, Math.random() * 1.3, 0.055);
            nSrc.stop(t0 + 0.055);
            snap.start(t0);
            snap.stop(t0 + 0.025);

            nSrc.onended = () => {
                nSrc.disconnect();
                bp.disconnect();
                nEnv.disconnect();
            };
            snap.onended = () => {
                snap.disconnect();
                sEnv.disconnect();
            };
        }
    }

    /** Pequeno splash agudo na água causado pelos impactos das rajadas de metralhadora do Catalina. */
    public playStrafeWaterSplash(distanceM = 40): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || !this.whiteNoiseBuffer) return;
        const now = ctx.currentTime;
        if (now - this.lastStrafeSplashTime < 0.055) {
            return;
        }
        this.lastStrafeSplashTime = now;

        const atten = this.distanceAttenuation(distanceM, 380);
        const src = ctx.createBufferSource();
        src.buffer = this.whiteNoiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1700, now);
        bp.frequency.exponentialRampToValueAtTime(2800, now + 0.025);
        bp.frequency.exponentialRampToValueAtTime(950, now + 0.11);
        bp.Q.setValueAtTime(2.4, now);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.14 * atten, now + 0.004);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.115);

        src.connect(bp);
        bp.connect(env);
        env.connect(this.sfxGain);

        src.start(now, Math.random() * 1.4, 0.125);
        src.stop(now + 0.125);
        src.onended = () => {
            src.disconnect();
            bp.disconnect();
            env.disconnect();
        };
    }

    /**
     * Explosão (acerto em navio, casco ou carga aérea):
     * Sub-grave em senoide (55 Hz -> 22 Hz) + ruído marrom com decaimento de 1.2s.
     */
    public playExplosion(intensity = 1.0, distanceM = 0): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || !this.brownNoiseBuffer) return;
        const now = ctx.currentTime;
        if (now - this.lastExplosionTime < 0.07) return;
        this.lastExplosionTime = now;
        const scale = Math.max(0.25, Math.min(1.4, intensity)) * this.distanceAttenuation(distanceM, 1650);

        const subOsc = ctx.createOscillator();
        subOsc.type = 'sine';
        subOsc.frequency.setValueAtTime(55, now);
        subOsc.frequency.exponentialRampToValueAtTime(22, now + 1.05);

        const subEnv = ctx.createGain();
        subEnv.gain.setValueAtTime(0.0001, now);
        subEnv.gain.linearRampToValueAtTime(0.52 * scale, now + 0.012);
        subEnv.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);

        subOsc.connect(subEnv);
        subEnv.connect(this.sfxGain);

        const brownSrc = ctx.createBufferSource();
        brownSrc.buffer = this.brownNoiseBuffer;

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(980, now);
        lp.frequency.exponentialRampToValueAtTime(135, now + 1.2);
        lp.Q.setValueAtTime(0.85, now);

        const noiseEnv = ctx.createGain();
        noiseEnv.gain.setValueAtTime(0.0001, now);
        noiseEnv.gain.linearRampToValueAtTime(0.48 * scale, now + 0.01);
        noiseEnv.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);

        brownSrc.connect(lp);
        lp.connect(noiseEnv);
        noiseEnv.connect(this.sfxGain);

        subOsc.start(now);
        subOsc.stop(now + 1.22);
        brownSrc.start(now, Math.random() * 1.1, 1.23);
        brownSrc.stop(now + 1.23);

        subOsc.onended = () => {
            subOsc.disconnect();
            subEnv.disconnect();
        };
        brownSrc.onended = () => {
            brownSrc.disconnect();
            lp.disconnect();
            noiseEnv.disconnect();
        };
    }

    /**
     * Splash na água (projétil ou bomba):
     * Ruído branco em bandpass (600 Hz -> 1500 Hz -> 400 Hz) com decaimento de 0.5s.
     */
    public playWaterSplash(
        intensity = 1.0,
        distanceM = 0,
        acousticDelaySec = 0.03
    ): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || !this.whiteNoiseBuffer) return;
        if (ctx.currentTime - this.lastWaterSplashTime < 0.07) return;
        this.lastWaterSplashTime = ctx.currentTime;
        const now =
            ctx.currentTime +
            Math.max(0.03, Number.isFinite(acousticDelaySec) ? acousticDelaySec : 0);
        const scale = Math.max(0.2, Math.min(1.3, intensity)) * this.distanceAttenuation(distanceM, 1100);

        const src = ctx.createBufferSource();
        src.buffer = this.whiteNoiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(600, now);
        bp.frequency.exponentialRampToValueAtTime(1500, now + 0.085);
        bp.frequency.exponentialRampToValueAtTime(400, now + 0.5);
        bp.Q.setValueAtTime(1.85, now);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.28 * scale, now + 0.015);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);

        src.connect(bp);
        bp.connect(env);
        env.connect(this.sfxGain);

        src.start(now, Math.random() * 1.3, 0.52);
        src.stop(now + 0.52);
        src.onended = () => {
            src.disconnect();
            bp.disconnect();
            env.disconnect();
        };
    }

    /**
     * Hidrofone / Sonar da Corveta (15m / 50m):
     * Ping metálico limpo (senoide 1350 Hz com ataque instantâneo e cauda longa de 0.8s).
     */
    public playSonarPing(distanceM = 280): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain) return;
        const now = ctx.currentTime;
        if (now - this.lastSonarPingTime < 0.35) return;
        this.lastSonarPingTime = now;
        const atten = this.distanceAttenuation(distanceM, 760);

        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1350, now);

        // Harmônico metálico sutil de transdutor ASDIC
        const overtone = ctx.createOscillator();
        overtone.type = 'sine';
        overtone.frequency.setValueAtTime(2704, now);
        const overtoneGain = ctx.createGain();
        overtoneGain.gain.setValueAtTime(0.14, now);

        const env = ctx.createGain();
        // Compensa a atenuação natural do filtro subaquático global em 1350 Hz (15m / 50m)
        const peak = Math.min(0.62, 0.52 * Math.max(0.32, atten));
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(peak, now + 0.003);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);

        osc.connect(env);
        overtone.connect(overtoneGain);
        overtoneGain.connect(env);
        env.connect(this.sfxGain);

        osc.start(now);
        overtone.start(now);
        osc.stop(now + 0.82);
        overtone.stop(now + 0.28);

        let ended = 0;
        const cleanup = () => {
            ended++;
            if (ended >= 2) {
                osc.disconnect();
                overtone.disconnect();
                overtoneGain.disconnect();
                env.disconnect();
            }
        };
        osc.onended = cleanup;
        overtone.onended = cleanup;
    }

    /**
     * Baixa de Tripulante / Alerta Crítico:
     * Tom curto e grave de alerta no HUD sem poluir a mixagem.
     */
    public playCrewCasualtyAlert(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain) return;
        const now = ctx.currentTime;

        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(196, now);
        osc.frequency.setValueAtTime(146.83, now + 0.11);

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(620, now);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.22, now + 0.01);
        env.gain.setValueAtTime(0.18, now + 0.105);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

        osc.connect(lp);
        lp.connect(env);
        env.connect(this.sfxGain);

        osc.start(now);
        osc.stop(now + 0.26);
        osc.onended = () => {
            osc.disconnect();
            lp.disconnect();
            env.disconnect();
        };
    }

    /** Sinal sonoro curto e solene de conclusão do reabastecimento na Base de Lorient. */
    public playResupplyComplete(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain) return;
        const now = ctx.currentTime;
        const notes = [293.66, 440.0]; // D4 -> A4 (quinta justa naval)

        for (let i = 0; i < notes.length; i++) {
            const t0 = now + i * 0.12;
            const osc = ctx.createOscillator();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(notes[i], t0);

            const env = ctx.createGain();
            env.gain.setValueAtTime(0.0001, t0);
            env.gain.linearRampToValueAtTime(0.18, t0 + 0.015);
            env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.36);

            osc.connect(env);
            env.connect(this.sfxGain);

            osc.start(t0);
            osc.stop(t0 + 0.38);
            osc.onended = () => {
                osc.disconnect();
                env.disconnect();
            };
        }
    }

    /** Alarme breve de avaria crítica em subsistema. */
    public playDamageAlarm(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || this.muted) {
            return;
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(640, now);
        osc.frequency.setValueAtTime(480, now + 0.14);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.16, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(now);
        osc.stop(now + 0.36);
        osc.onended = () => {
            osc.disconnect();
            gain.disconnect();
        };
    }

    /** Estalo metálico sutil de casco sob pressão em cota periscópica. */
    public playHullCreak(): void {
        const ctx = this.getRunningContext();
        if (!ctx || !this.sfxGain || this.muted) {
            return;
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(145, now);
        osc.frequency.exponentialRampToValueAtTime(68, now + 0.28);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.11, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(now);
        osc.stop(now + 0.32);
        osc.onended = () => {
            osc.disconnect();
            gain.disconnect();
        };
    }

    /** Encerra completamente o contexto e desconecta o barramento principal. */
    public dispose(): void {
        this.teardownSplashNodesImmediate();
        this.teardownGameplayLoops();
        try {
            this.musicGain?.disconnect();
            this.ambientGain?.disconnect();
            this.sfxGain?.disconnect();
            this.underwaterFilter?.disconnect();
            this.masterGain?.disconnect();
            this.compressor?.disconnect();
        } catch {
            // Ignora
        }
        if (this.ctx) {
            void this.ctx.close();
            this.ctx = null;
        }
        this.musicGain = null;
        this.ambientGain = null;
        this.sfxGain = null;
        this.underwaterFilter = null;
        this.masterGain = null;
        this.compressor = null;
    }
}

export const proceduralAudio = new ProceduralAudio();
