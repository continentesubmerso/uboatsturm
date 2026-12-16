import * as Phaser from 'phaser';

export interface SubmarineTelemetry {
    /** Potência comandada na manete (-1 a +1) */
    throttleCommand: number;
    /** Potência efetiva atual dos motores (-1 a +1) */
    enginePower: number;
    /** Ângulo comandado na manete de leme (-35° a +35°) */
    rudderCommandDeg: number;
    /** Ângulo físico atual da porta do leme (-35° a +35°) */
    rudderAngleDeg: number;
    /** Velocidade longitudinal em nós (positivos adiante, negativos a ré) */
    speedKnots: number;
    /** Velocidade longitudinal em px/s */
    forwardSpeedPx: number;
    /** Rumo náutico em graus (000° = Norte/Cima, 090° = Leste/Direita) */
    headingDeg: number;
}

/**
 * U-Boot Tipo VIIC (Kriegsmarine) desenhado proceduralmente em Phaser 4.
 * Orientação local: proa em +X (0 rad), popa em -X, bombordo em -Y, boreste em +Y.
 */
export class Submarine extends Phaser.GameObjects.Container {
    public static readonly MAX_RUDDER_DEG = 35;
    private static readonly MAX_AHEAD_SPEED = 177; // 17.7 nós (10 px/s = 1 nó)
    private static readonly MAX_ASTERN_SPEED = 76; // 7.6 nós a ré
    private static readonly PX_PER_KNOT = 10;

    // Comandos recebidos exclusivamente das manetes
    private throttleCommand = 0;
    private rudderCommandDeg = 0;

    // Estado hidrodinâmico interno
    private enginePower = 0;
    private rudderAngleDeg = 0;
    private forwardSpeed = 0;
    private lateralSpeed = 0;
    private angularVelocityRad = 0;

    // Partes visuais articuladas / animadas
    private rudderGraphic: Phaser.GameObjects.Graphics;
    private propWashGraphic: Phaser.GameObjects.Graphics;
    private propPhase = 0;

    // Emissores de partículas (esteira, ondas de proa e exaustão diesel)
    private sternWakeEmitter: Phaser.GameObjects.Particles.ParticleEmitter;
    private bowWaveEmitter: Phaser.GameObjects.Particles.ParticleEmitter;
    private dieselSmokeEmitter: Phaser.GameObjects.Particles.ParticleEmitter;

    private wakeTimer = 0;
    private smokeTimer = 0;

    constructor(scene: Phaser.Scene, x: number, y: number) {
        super(scene, x, y);

        this.setSize(140, 20);
        scene.add.existing(this);
        scene.physics.add.existing(this);

        const body = this.body as Phaser.Physics.Arcade.Body;
        body.setCircle(16, 54, -6);
        body.setAllowGravity(false);
        body.setVelocity(0, 0);

        this.ensureParticleTextures();
        this.createWakeEmitters();

        // Ordem de camadas dentro do Container (baixo -> topo)
        this.propWashGraphic = scene.add.graphics();
        this.rudderGraphic = this.createRudderGraphic();
        const hullGraphic = this.createHullAndDeckGraphic();
        const deckGunGraphic = this.createDeckGunGraphic();
        const conningTowerGraphic = this.createConningTowerGraphic();

        this.add([
            this.propWashGraphic,
            this.rudderGraphic,
            hullGraphic,
            deckGunGraphic,
            conningTowerGraphic
        ]);

        this.setDepth(10);
    }

    /**
     * Define a ordem da Manete de Potência (-1.0 = Toda a Ré, 0 = Parado, +1.0 = Toda Adiante).
     */
    public setThrottleCommand(value: number): void {
        this.throttleCommand = Phaser.Math.Clamp(value, -1, 1);
    }

    /**
     * Define a ordem da Manete de Leme em graus (-35° Bombordo a +35° Boreste).
     */
    public setRudderCommand(degrees: number): void {
        this.rudderCommandDeg = Phaser.Math.Clamp(
            degrees,
            -Submarine.MAX_RUDDER_DEG,
            Submarine.MAX_RUDDER_DEG
        );
    }

    public getTelemetry(): SubmarineTelemetry {
        // Em coordenadas de tela: 0 rad = Leste (090°), -PI/2 = Norte (000°)
        const compassDeg = Phaser.Math.Wrap(
            Phaser.Math.RadToDeg(this.rotation) + 90,
            0,
            360
        );

        return {
            throttleCommand: this.throttleCommand,
            enginePower: this.enginePower,
            rudderCommandDeg: this.rudderCommandDeg,
            rudderAngleDeg: this.rudderAngleDeg,
            speedKnots: this.forwardSpeed / Submarine.PX_PER_KNOT,
            forwardSpeedPx: this.forwardSpeed,
            headingDeg: compassDeg
        };
    }

    public update(_time: number, delta: number): void {
        const dt = Math.min(delta / 1000, 0.05);

        // 1. Resposta gradual dos motores diesel / elétricos à ordem do telégrafo
        const engineSlewRate = 0.55; // ~1.8s de 0 a 100%
        this.enginePower = this.moveTowards(
            this.enginePower,
            this.throttleCommand,
            engineSlewRate * dt
        );

        // 2. Máquina do leme: velocidade realista de deflexão (~24°/s)
        const rudderSlewRate = 24;
        this.rudderAngleDeg = this.moveTowards(
            this.rudderAngleDeg,
            this.rudderCommandDeg,
            rudderSlewRate * dt
        );

        // Atualiza deflexão visual da porta do leme (negativo gira bordo de fuga p/ +Y = Boreste)
        this.rudderGraphic.setRotation(
            Phaser.Math.DegToRad(-this.rudderAngleDeg)
        );

        // 3. Hidrodinâmica longitudinal (empuxo vs arrasto da água + arrasto de curva)
        const baseDrag = 0.38;
        const rudderRatio = Math.abs(this.rudderAngleDeg) / Submarine.MAX_RUDDER_DEG;
        const turnDragMultiplier = 1 + 0.22 * rudderRatio * rudderRatio;
        const effectiveDrag = baseDrag * turnDragMultiplier;

        const maxTargetSpeed =
            this.enginePower >= 0
                ? this.enginePower * Submarine.MAX_AHEAD_SPEED
                : this.enginePower * Submarine.MAX_ASTERN_SPEED;

        const thrustAccel = maxTargetSpeed * baseDrag;
        this.forwardSpeed += (thrustAccel - this.forwardSpeed * effectiveDrag) * dt;

        if (Math.abs(this.enginePower) < 0.005 && Math.abs(this.forwardSpeed) < 0.35) {
            this.forwardSpeed = 0;
        }

        // 4. Hidrodinâmica de giro: fluxo d'água no leme = seguimento do casco + fluxo dos hélices
        const propSlipstream = Math.max(0, this.enginePower) * 38;
        const waterFlowOverRudder = this.forwardSpeed + propSlipstream;
        const flowAuthority = Phaser.Math.Clamp(
            waterFlowOverRudder / Submarine.MAX_AHEAD_SPEED,
            -0.65,
            1.0
        );

        const rudderNorm = this.rudderAngleDeg / Submarine.MAX_RUDDER_DEG;
        const maxTurnRateRad = Phaser.Math.DegToRad(27);
        const targetAngularVel = rudderNorm * flowAuthority * maxTurnRateRad;

        this.angularVelocityRad = Phaser.Math.Linear(
            this.angularVelocityRad,
            targetAngularVel,
            1 - Math.exp(-2.8 * dt)
        );

        this.rotation = Phaser.Math.Angle.Wrap(
            this.rotation + this.angularVelocityRad * dt
        );

        // 5. Abatimento lateral (popa escorrega sutilmente para fora da curva)
        const targetLeeway = -this.angularVelocityRad * this.forwardSpeed * 0.14;
        this.lateralSpeed = Phaser.Math.Linear(
            this.lateralSpeed,
            targetLeeway,
            1 - Math.exp(-3.4 * dt)
        );

        // 6. Aplica vetor velocidade no corpo Arcade Physics
        const cos = Math.cos(this.rotation);
        const sin = Math.sin(this.rotation);
        const vx = cos * this.forwardSpeed - sin * this.lateralSpeed;
        const vy = sin * this.forwardSpeed + cos * this.lateralSpeed;

        const body = this.body as Phaser.Physics.Arcade.Body;
        body.setVelocity(vx, vy);

        // 7. Animação de cavitação dos hélices e emissão de esteira/fumaça
        this.updatePropellerWash(dt);
        this.updateParticles(delta);
    }

    private moveTowards(current: number, target: number, maxStep: number): number {
        const diff = target - current;
        if (Math.abs(diff) <= maxStep) {
            return target;
        }
        return current + Math.sign(diff) * maxStep;
    }

    private ensureParticleTextures(): void {
        if (!this.scene.textures.exists('sub-foam')) {
            const g = this.scene.make.graphics({}, false);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(8, 8, 7);
            g.generateTexture('sub-foam', 16, 16);
            g.destroy();
        }

        if (!this.scene.textures.exists('sub-smoke')) {
            const g = this.scene.make.graphics({}, false);
            g.fillStyle(0xffffff, 0.85);
            g.fillCircle(10, 10, 9);
            g.generateTexture('sub-smoke', 20, 20);
            g.destroy();
        }
    }

    private createWakeEmitters(): void {
        this.sternWakeEmitter = this.scene.add.particles(0, 0, 'sub-foam', {
            emitting: false,
            lifespan: { min: 1400, max: 2400 },
            speed: { min: 6, max: 22 },
            scale: { start: 0.28, end: 1.15 },
            alpha: { start: 0.5, end: 0 },
            tint: [0xdbf3ff, 0xa8dcf0, 0xffffff]
        });
        this.sternWakeEmitter.setDepth(4);

        this.bowWaveEmitter = this.scene.add.particles(0, 0, 'sub-foam', {
            emitting: false,
            lifespan: { min: 700, max: 1200 },
            speed: { min: 10, max: 26 },
            scale: { start: 0.18, end: 0.75 },
            alpha: { start: 0.42, end: 0 },
            tint: [0xe8f9ff, 0xbbe6f7]
        });
        this.bowWaveEmitter.setDepth(5);

        this.dieselSmokeEmitter = this.scene.add.particles(0, 0, 'sub-smoke', {
            emitting: false,
            lifespan: { min: 900, max: 1600 },
            speed: { min: 8, max: 24 },
            scale: { start: 0.2, end: 0.85 },
            alpha: { start: 0.32, end: 0 },
            tint: [0x2a2f33, 0x3d4347, 0x1e2224]
        });
        this.dieselSmokeEmitter.setDepth(14);
    }

    private updatePropellerWash(dt: number): void {
        this.propWashGraphic.clear();
        const powerAbs = Math.abs(this.enginePower);
        if (powerAbs < 0.03) {
            return;
        }

        this.propPhase += dt * (8 + powerAbs * 24);
        const pulse = 0.5 + 0.5 * Math.sin(this.propPhase);
        const len = 4 + powerAbs * 9;

        // Cavitação dos dois hélices de popa (bombordo e boreste)
        this.propWashGraphic.fillStyle(0xd8f4ff, 0.22 + powerAbs * 0.28);
        this.propWashGraphic.fillEllipse(-64 - len * 0.4, -3.1, len, 2.2 + pulse * 0.9);
        this.propWashGraphic.fillEllipse(-64 - len * 0.4, 3.1, len, 2.2 + (1 - pulse) * 0.9);
    }

    private updateParticles(delta: number): void {
        const speedAbs = Math.abs(this.forwardSpeed);
        const powerAbs = Math.abs(this.enginePower);

        this.wakeTimer += delta;
        if (this.wakeTimer >= 55) {
            this.wakeTimer = 0;

            // Esteira dos hélices na popa
            if (speedAbs > 6 || powerAbs > 0.08) {
                const stern = this.localToWorld(-65, 0);
                const count = powerAbs > 0.6 ? 2 : 1;
                for (let i = 0; i < count; i++) {
                    const jitterX = Phaser.Math.FloatBetween(-2.5, 2.5);
                    const jitterY = Phaser.Math.FloatBetween(-2.5, 2.5);
                    this.sternWakeEmitter.emitParticleAt(
                        stern.x + jitterX,
                        stern.y + jitterY,
                        1
                    );
                }
            }

            // Bigode de espuma na proa quando navegando avante
            if (this.forwardSpeed > 28) {
                const portBow = this.localToWorld(58, -3.2);
                const stbdBow = this.localToWorld(58, 3.2);
                this.bowWaveEmitter.emitParticleAt(portBow.x, portBow.y, 1);
                this.bowWaveEmitter.emitParticleAt(stbdBow.x, stbdBow.y, 1);
            }
        }

        // Exaustão dos motores diesel a meia-nau/popa da vela
        this.smokeTimer += delta;
        const smokeInterval = Math.max(70, 220 - powerAbs * 150);
        if (powerAbs > 0.04 && this.smokeTimer >= smokeInterval) {
            this.smokeTimer = 0;
            const portExhaust = this.localToWorld(-22, -4.8);
            const stbdExhaust = this.localToWorld(-22, 4.8);
            this.dieselSmokeEmitter.emitParticleAt(portExhaust.x, portExhaust.y, 1);
            if (Phaser.Math.Between(0, 100) > 35) {
                this.dieselSmokeEmitter.emitParticleAt(stbdExhaust.x, stbdExhaust.y, 1);
            }
        }
    }

    private toVector2Array(coords: Array<[number, number]>): Phaser.Math.Vector2[] {
        return coords.map(([x, y]) => new Phaser.Math.Vector2(x, y));
    }

    private localToWorld(lx: number, ly: number): { x: number; y: number } {
        const cos = Math.cos(this.rotation);
        const sin = Math.sin(this.rotation);
        return {
            x: this.x + cos * lx - sin * ly,
            y: this.y + sin * lx + cos * ly
        };
    }

    private createRudderGraphic(): Phaser.GameObjects.Graphics {
        // Articulado no eixo do leme na popa (x = -63, y = 0)
        const g = this.scene.add.graphics({ x: -63, y: 0 });
        g.fillStyle(0x23282c, 1);
        g.lineStyle(1, 0x101315, 1);
        g.fillRoundedRect(-11, -1.4, 11, 2.8, 1);
        g.strokeRoundedRect(-11, -1.4, 11, 2.8, 1);
        return g;
    }

    private createHullAndDeckGraphic(): Phaser.GameObjects.Graphics {
        const g = this.scene.add.graphics();

        // Lemes horizontais de popa (estabilizadores / Tiefenruder)
        g.fillStyle(0x373f45, 1);
        g.lineStyle(1, 0x181c1f, 1);
        g.beginPath();
        g.moveTo(-55, -8.5);
        g.lineTo(-62, -7.5);
        g.lineTo(-62, 7.5);
        g.lineTo(-55, 8.5);
        g.closePath();
        g.fillPath();
        g.strokePath();

        // Cubos dos dois hélices (bronze naval escuro)
        g.fillStyle(0x7a6538, 1);
        g.fillRect(-64, -4.2, 2.5, 2);
        g.fillRect(-64, 2.2, 2.5, 2);

        // Lemes hidroplanos de proa (retraídos junto ao casco dianteiro)
        g.fillStyle(0x3c444a, 1);
        g.fillRect(46, -6.2, 7, 1.6);
        g.fillRect(46, 4.6, 7, 1.6);

        // Silhueta externa do casco + tanques de sela (Satteltanks do Type VIIC)
        const hullPoints = this.toVector2Array([
            [70, 0], // Bico de proa atlântica
            [58, 3.4],
            [38, 6.2],
            [20, 7.4],
            [12, 9.2], // Bojo dianteiro do Satteltank
            [-16, 9.2], // Bojo traseiro do Satteltank
            [-26, 7.2],
            [-46, 5.0],
            [-61, 2.4],
            [-68, 0.9], // Popa afilada
            [-68, -0.9],
            [-61, -2.4],
            [-46, -5.0],
            [-26, -7.2],
            [-16, -9.2],
            [12, -9.2],
            [20, -7.4],
            [38, -6.2],
            [58, -3.4]
        ]);

        // Casco principal (Schlickgrau 58)
        g.fillStyle(0x4e575e, 1);
        g.lineStyle(1.4, 0x1a1f23, 1);
        g.fillPoints(hullPoints, true);
        g.strokePoints(hullPoints, true);

        // Realce lateral dos Satteltanks (tanques de lastro externos)
        g.fillStyle(0x5c666e, 1);
        g.fillRoundedRect(-17, -8.8, 29, 2.6, 1.2);
        g.fillRoundedRect(-17, 6.2, 29, 2.6, 1.2);

        // Convés superior vazado (Oberdeck em madeira escura/antracite)
        const cleanDeckPoints = this.toVector2Array([
            [64, 0],
            [50, 2.3],
            [24, 4.8],
            [-22, 4.8],
            [-48, 2.8],
            [-61, 1.0],
            [-61, -1.0],
            [-48, -2.8],
            [-22, -4.8],
            [24, -4.8],
            [50, -2.3]
        ]);

        g.fillStyle(0x2c3136, 1);
        g.lineStyle(1, 0x1e2226, 0.9);
        g.fillPoints(cleanDeckPoints, true);
        g.strokePoints(cleanDeckPoints, true);

        // Frisos longitudinais das ripas do convés
        g.lineStyle(0.7, 0x454d54, 0.85);
        g.lineBetween(-52, -1.8, 50, -1.8);
        g.lineBetween(-56, 0, 56, 0);
        g.lineBetween(-52, 1.8, 50, 1.8);

        // Fendas de alagamento (Flutschlitze) ao longo do costado
        g.fillStyle(0x181c1f, 0.9);
        for (let sx = -40; sx <= 44; sx += 7) {
            if (sx >= -18 && sx <= 14) {
                // Região dos Satteltanks (mais larga)
                g.fillRect(sx, -6.2, 4, 0.9);
                g.fillRect(sx, 5.3, 4, 0.9);
            } else {
                const halfY = sx > 14 ? 4.3 - (sx - 14) * 0.06 : 4.2 - (-18 - sx) * 0.05;
                g.fillRect(sx, -halfY, 3.5, 0.8);
                g.fillRect(sx, halfY - 0.8, 3.5, 0.8);
            }
        }

        // Corta-redes na proa (Netzsäge) e escotilha de carregamento de torpedos
        g.lineStyle(1.3, 0x707b82, 1);
        g.lineBetween(62, 0, 70, 0);
        g.fillStyle(0x202529, 1);
        g.fillCircle(38, 0, 1.7); // Escotilha dianteira
        g.fillCircle(-36, 0, 1.6); // Escotilha traseira

        return g;
    }

    private createDeckGunGraphic(): Phaser.GameObjects.Graphics {
        // Canhão naval 8,8 cm SK C/35 a vante da vela
        const g = this.scene.add.graphics({ x: 20, y: 0 });

        // Plataforma / reparo circular
        g.fillStyle(0x3a4147, 1);
        g.lineStyle(1, 0x181c1f, 1);
        g.fillCircle(0, 0, 3.4);
        g.strokeCircle(0, 0, 3.4);

        // Culatra / escudo
        g.fillStyle(0x525c63, 1);
        g.fillRoundedRect(-2, -2.1, 4.5, 4.2, 1);

        // Tubo do canhão apontado para vante
        g.fillStyle(0x636e75, 1);
        g.fillRect(2, -0.8, 13.5, 1.6);
        g.fillStyle(0x22272b, 1);
        g.fillRect(15, -1, 1.4, 2); // Boca do canhão

        return g;
    }

    private createConningTowerGraphic(): Phaser.GameObjects.Graphics {
        // Vela (Turm) + plataforma AA Wintergarten a ré
        const g = this.scene.add.graphics({ x: -1, y: 0 });

        // Plataforma Wintergarten (degrau inferior a ré da vela)
        g.fillStyle(0x464f56, 1);
        g.lineStyle(1, 0x1b2024, 1);
        g.fillRoundedRect(-18, -3.6, 12, 7.2, 2.6);
        g.strokeRoundedRect(-18, -3.6, 12, 7.2, 2.6);

        // Reparo Flak 20mm C/30 no Wintergarten
        g.fillStyle(0x262b2f, 1);
        g.fillCircle(-13.5, 0, 1.8);
        g.lineStyle(1.1, 0x262b2f, 1);
        g.lineBetween(-13.5, 0, -20.5, 0);

        // Corpo hidrodinâmico da vela (Turm em Hellgrau 50)
        const towerPoints = this.toVector2Array([
            [12, 0],
            [9.5, 2.6],
            [3, 3.8],
            [-7, 3.4],
            [-10, 2.2],
            [-10, -2.2],
            [-7, -3.4],
            [3, -3.8],
            [9.5, -2.6]
        ]);
        g.fillStyle(0x616c74, 1);
        g.lineStyle(1.2, 0x1c2125, 1);
        g.fillPoints(towerPoints, true);
        g.strokePoints(towerPoints, true);

        // Quebra-vento e passadiço aberto (Brücke)
        g.fillStyle(0x272d31, 1);
        g.fillEllipse(-0.5, 0, 12, 4.8);

        // Escotilha principal da torre
        g.fillStyle(0x111417, 1);
        g.lineStyle(0.9, 0x7d8890, 1);
        g.fillCircle(1.5, 0, 1.9);
        g.strokeCircle(1.5, 0, 1.9);

        // Periscópio de ataque (vante) e periscópio de observação (ré)
        g.fillStyle(0x95a1a8, 1);
        g.fillCircle(5.8, 0, 1.1);
        g.fillCircle(-3.2, -0.8, 1.2);

        return g;
    }

    public override destroy(fromScene?: boolean): void {
        this.sternWakeEmitter?.destroy();
        this.bowWaveEmitter?.destroy();
        this.dieselSmokeEmitter?.destroy();
        super.destroy(fromScene);
    }
}
