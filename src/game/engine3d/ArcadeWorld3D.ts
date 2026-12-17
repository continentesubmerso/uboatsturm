import Phaser from 'phaser';
import { MeshGeometryData } from './Geometry3D';

export class Node3D {
    public x = 0;
    public y = 0;
    public z = 0;

    public rotationX = 0;
    public rotationY = 0;
    public rotationZ = 0;

    public scaleX = 1;
    public scaleY = 1;
    public scaleZ = 1;

    public color = 0xffffff;
    public alpha = 1;
    public visible = true;
    public unlit = false;
    public doubleSided = false;
    /** Desenha uma grade de referência em coordenadas do mundo (usado no leito marinho) */
    public grid = false;
    /** Distância máxima de renderização a partir da câmera em metros (0 = sem limite; poda subárvore) */
    public maxDrawDist = 0;
    /** Raio da esfera envolvente em metros para poda rápida atrás da câmera (0 = desativado) */
    public cullRadius = 0;
    /** Congela matrizes locais/mundo de subárvores estáticas (costas, falésias, bunkers) para zero custo de CPU por frame */
    public matrixFrozen = false;

    public geometryKey: string | null;
    public parent: Node3D | null = null;
    public readonly children: Node3D[] = [];

    public readonly localMatrix = new Phaser.Math.Matrix4();
    public readonly worldMatrix = new Phaser.Math.Matrix4();

    constructor(geometryKey: string | null = null, color = 0xffffff) {
        this.geometryKey = geometryKey;
        this.color = color;
    }

    public setPosition(x: number, y: number, z: number): this {
        this.x = x;
        this.y = y;
        this.z = z;
        return this;
    }

    public setRotation(rx: number, ry: number, rz: number): this {
        this.rotationX = rx;
        this.rotationY = ry;
        this.rotationZ = rz;
        return this;
    }

    public setScale(sx: number, sy = sx, sz = sx): this {
        this.scaleX = sx;
        this.scaleY = sy;
        this.scaleZ = sz;
        return this;
    }

    public setColor(hex: number): this {
        this.color = hex;
        return this;
    }

    public setAlpha(a: number): this {
        this.alpha = a;
        return this;
    }

    public add(child: Node3D | Node3D[]): this {
        if (Array.isArray(child)) {
            for (const c of child) {
                this.addSingle(c);
            }
        } else {
            this.addSingle(child);
        }
        return this;
    }

    public remove(child: Node3D): this {
        const idx = this.children.indexOf(child);
        if (idx !== -1) {
            this.children.splice(idx, 1);
            child.parent = null;
        }
        return this;
    }

    public updateMatrices(parentWorld?: Phaser.Math.Matrix4): void {
        if (this.matrixFrozen) {
            return;
        }
        this.localMatrix
            .identity()
            .translateXYZ(this.x, this.y, this.z)
            .rotateY(this.rotationY)
            .rotateX(this.rotationX)
            .rotateZ(this.rotationZ)
            .scaleXYZ(this.scaleX, this.scaleY, this.scaleZ);

        if (parentWorld) {
            this.worldMatrix.copy(parentWorld).multiply(this.localMatrix);
        } else {
            this.worldMatrix.copy(this.localMatrix);
        }

        for (let i = 0; i < this.children.length; i++) {
            const c = this.children[i];
            if (c.visible && !c.matrixFrozen) {
                c.updateMatrices(this.worldMatrix);
            }
        }
    }

    /** Pré-calcula as matrizes desta subárvore estática uma única vez e congela atualizações futuras. */
    public freezeStaticSubtree(parentWorld?: Phaser.Math.Matrix4): void {
        this.matrixFrozen = false;
        this.localMatrix
            .identity()
            .translateXYZ(this.x, this.y, this.z)
            .rotateY(this.rotationY)
            .rotateX(this.rotationX)
            .rotateZ(this.rotationZ)
            .scaleXYZ(this.scaleX, this.scaleY, this.scaleZ);

        if (parentWorld) {
            this.worldMatrix.copy(parentWorld).multiply(this.localMatrix);
        } else {
            this.worldMatrix.copy(this.localMatrix);
        }

        for (let i = 0; i < this.children.length; i++) {
            this.children[i].freezeStaticSubtree(this.worldMatrix);
        }
        this.matrixFrozen = true;
    }

    private addSingle(child: Node3D): void {
        if (child.parent) {
            child.parent.remove(child);
        }
        child.parent = this;
        this.children.push(child);
    }
}

interface GPUGeometryEntry {
    data: MeshGeometryData;
    buffer: WebGLBuffer | null;
}

interface MeshProgramInfo {
    program: WebGLProgram;
    aPos: number;
    aNormal: number;
    uViewProj: WebGLUniformLocation | null;
    uModel: WebGLUniformLocation | null;
    uColor: WebGLUniformLocation | null;
    uAlpha: WebGLUniformLocation | null;
    uUnlit: WebGLUniformLocation | null;
    uGrid: WebGLUniformLocation | null;
    uUnderwater: WebGLUniformLocation | null;
    uSunDir: WebGLUniformLocation | null;
    uCamPos: WebGLUniformLocation | null;
    uFogColor: WebGLUniformLocation | null;
    uFogNear: WebGLUniformLocation | null;
    uFogFar: WebGLUniformLocation | null;
}

interface OceanProgramInfo {
    program: WebGLProgram;
    aGridXZ: number;
    uViewProj: WebGLUniformLocation | null;
    uCenterXZ: WebGLUniformLocation | null;
    uTime: WebGLUniformLocation | null;
    uSunDir: WebGLUniformLocation | null;
    uCamPos: WebGLUniformLocation | null;
    uFogColor: WebGLUniformLocation | null;
    uFogNear: WebGLUniformLocation | null;
    uFogFar: WebGLUniformLocation | null;
}

interface SkyMeshProgramInfo {
    program: WebGLProgram;
    aPos: number;
    aColorMix: number;
    uViewProj: WebGLUniformLocation | null;
    uModel: WebGLUniformLocation | null;
    uFogColor: WebGLUniformLocation | null;
    uFogFade: WebGLUniformLocation | null;
}

const SKY_MESH_VERT = `
attribute vec3 aPos;
attribute vec4 aColorMix;

uniform mat4 uViewProj;
uniform mat4 uModel;
uniform vec3 uFogColor;
uniform float uFogFade;

varying vec3 vColor;

void main() {
    float fogWeight = clamp(aColorMix.a + uFogFade * (1.0 - aColorMix.a), 0.0, 1.0);
    vColor = mix(aColorMix.rgb, uFogColor, fogWeight);
    gl_Position = uViewProj * (uModel * vec4(aPos, 1.0));
}
`;

const SKY_MESH_FRAG = `
precision mediump float;
varying vec3 vColor;

void main() {
    gl_FragColor = vec4(vColor, 1.0);
}
`;

const OCEAN_VERT = `
attribute vec2 aGridXZ;
uniform mat4 uViewProj;
uniform vec2 uCenterXZ;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vNormal;

float waveHeight(vec2 p, float t) {
    float w1 = sin(p.x * 0.11 + p.y * 0.07 + t * 1.45) * 0.26;
    float w2 = cos(p.x * 0.06 - p.y * 0.13 + t * 1.15) * 0.20;
    float w3 = sin((p.x + p.y) * 0.24 - t * 2.1) * 0.07;
    return w1 + w2 + w3;
}

void main() {
    vec2 worldXZ = aGridXZ + uCenterXZ;
    float radialDist = length(aGridXZ);
    float waveAmp = 1.0 - smoothstep(680.0, 1900.0, radialDist);
    float h = waveHeight(worldXZ, uTime) * waveAmp;

    float eps = 0.6;
    float hx = (waveHeight(worldXZ + vec2(eps, 0.0), uTime) * waveAmp) - h;
    float hz = (waveHeight(worldXZ + vec2(0.0, eps), uTime) * waveAmp) - h;
    vNormal = normalize(vec3(-hx / eps, 1.0, -hz / eps));

    vWorldPos = vec3(worldXZ.x, h, worldXZ.y);
    gl_Position = uViewProj * vec4(vWorldPos, 1.0);
}
`;

const OCEAN_FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vWorldPos;
varying vec3 vNormal;

uniform vec3 uSunDir;
uniform vec3 uCamPos;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;

void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(uCamPos - vWorldPos);
    float dist = length(uCamPos - vWorldPos);
    float fogT = clamp((dist - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);

    if (uCamPos.y >= vWorldPos.y) {
        // ---- Vista de cima: superfície translúcida harmonizada com o céu diurno do Atlântico ----
        vec3 L = normalize(-uSunDir);
        vec3 deepWater = vec3(0.04, 0.17, 0.28);
        vec3 crestWater = vec3(0.10, 0.32, 0.46);
        float crestFactor = clamp((vWorldPos.y + 0.45) * 1.1, 0.0, 1.0);
        vec3 baseCol = mix(deepWater, crestWater, crestFactor);

        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        baseCol = mix(baseCol, vec3(0.32, 0.52, 0.66), fresnel * 0.46);

        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 42.0);
        baseCol += vec3(0.55, 0.62, 0.68) * spec * 0.55;

        vec2 g25 = abs(fract(vWorldPos.xz / 25.0 - 0.5) - 0.5) / 0.025;
        float line25 = 1.0 - clamp(min(g25.x, g25.y), 0.0, 1.0);
        vec2 g100 = abs(fract(vWorldPos.xz / 100.0 - 0.5) - 0.5) / 0.012;
        float line100 = 1.0 - clamp(min(g100.x, g100.y), 0.0, 1.0);

        float gridFade25 = 1.0 - smoothstep(140.0, 480.0, dist);
        float gridFade100 = 1.0 - smoothstep(480.0, 1650.0, dist);
        baseCol = mix(baseCol, vec3(0.18, 0.46, 0.62), line25 * 0.18 * gridFade25);
        baseCol = mix(baseCol, vec3(0.32, 0.66, 0.84), line100 * 0.32 * gridFade100);

        vec3 col = mix(baseCol, uFogColor, fogT);

        // Mais transparente perto (olhando para baixo), opaca rumo ao horizonte expandido
        float alpha = mix(0.48, 0.98, smoothstep(22.0, 520.0, dist));
        alpha = mix(alpha, 1.0, max(fresnel * 0.6, fogT));
        gl_FragColor = vec4(col * alpha, alpha);
    } else {
        // ---- Vista de baixo: espelho prateado da superfície + janela de Snell ----
        float steep = clamp(-V.y, 0.0, 1.0);
        vec3 under = mix(vec3(0.05, 0.21, 0.26), vec3(0.45, 0.70, 0.72), pow(steep, 2.5));
        float ripple = 0.5 + 0.5 * sin(vWorldPos.x * 0.35 + vWorldPos.z * 0.27 + N.x * 14.0);
        under += vec3(0.05, 0.08, 0.08) * ripple * steep;

        vec3 col = mix(under, uFogColor, fogT);
        float alpha = 0.93;
        gl_FragColor = vec4(col * alpha, alpha);
    }
}
`;

const MESH_VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;

uniform mat4 uViewProj;
uniform mat4 uModel;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
    vec4 wp = uModel * vec4(aPos, 1.0);
    vWorldPos = wp.xyz;
    vec3 c0 = uModel[0].xyz;
    vec3 c1 = uModel[1].xyz;
    vec3 c2 = uModel[2].xyz;
    mat3 normalMat = mat3(
        c0 / max(dot(c0, c0), 1e-6),
        c1 / max(dot(c1, c1), 1e-6),
        c2 / max(dot(c2, c2), 1e-6)
    );
    vWorldNormal = normalMat * aNormal;
    gl_Position = uViewProj * wp;
}
`;

const MESH_FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

uniform vec3 uColor;
uniform float uAlpha;
uniform float uUnlit;
uniform float uGrid;
uniform float uUnderwater;
uniform vec3 uSunDir;
uniform vec3 uCamPos;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;

void main() {
    vec3 litColor = uColor;

    if (uUnlit < 0.5) {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(-uSunDir);
        vec3 V = normalize(uCamPos - vWorldPos);

        float hemi = N.y * 0.5 + 0.5;
        vec3 ambient = mix(vec3(0.16, 0.24, 0.30), vec3(0.46, 0.52, 0.58), hemi);

        float diff = max(dot(N, L), 0.0);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 24.0) * 0.18;

        litColor = uColor * (ambient + vec3(0.78, 0.75, 0.68) * diff) + vec3(spec);
    }

    if (uGrid > 0.5) {
        vec2 g = abs(fract(vWorldPos.xz / 20.0 - 0.5) - 0.5) / 0.04;
        float line = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
        litColor = mix(litColor, litColor * 1.7 + vec3(0.02, 0.06, 0.06), line * 0.55);
    }

    // Absorção da água: partes submersas ficam azuladas e escurecem com a profundidade
    float submerged = 1.0 - smoothstep(-0.8, 0.25, vWorldPos.y);
    float depthF = clamp(-vWorldPos.y / 40.0, 0.0, 1.0);
    vec3 waterTint = vec3(0.05, 0.19, 0.26);
    vec3 seenFromAbove = mix(litColor, waterTint, submerged * (0.22 + 0.6 * depthF));
    vec3 seenFromBelow = mix(litColor * vec3(0.72, 0.92, 0.98), waterTint * 0.6, depthF * 0.55);
    litColor = mix(seenFromAbove, seenFromBelow, uUnderwater);

    float dist = length(uCamPos - vWorldPos);
    float fogT = clamp((dist - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
    vec3 finalCol = mix(litColor, uFogColor, fogT);

    gl_FragColor = vec4(finalCol * uAlpha, uAlpha);
}
`;

/**
 * Mundo 3D WebGL leve e nativo integrado diretamente ao Phaser 4 via `Extern`.
 * Suporta câmera acima e abaixo da superfície (modo subaquático automático).
 */
export class ArcadeWorld3D extends Phaser.GameObjects.Extern {
    public readonly root = new Node3D();

    public readonly cameraEye = new Phaser.Math.Vector3(0, 16, 48);
    public readonly cameraTarget = new Phaser.Math.Vector3(0, 2, 0);
    public readonly cameraUp = new Phaser.Math.Vector3(0, 1, 0);
    public fovDeg = 58;
    public near = 1.5;
    // Horizonte arcade amplo (5.600 m) com near=1.5 para máxima precisão do depth buffer
    public far = 5600;

    public readonly sunDirection = new Phaser.Math.Vector3(-0.48, -0.52, 0.71).normalize();

    // Névoa diurna suave azul-acinzentada calibrada com a escala dinâmica do Atlântico Norte
    // (no Mid-Atlantic Gap ambas as costas ficam além de fogFarSurface, ocultas e 100% podadas)
    public readonly fogColorSurface: [number, number, number] = [0.46, 0.61, 0.73];
    public fogNearSurface = 1700;
    public fogFarSurface = 3000;
    public readonly fogColorUnderwater: [number, number, number] = [0.02, 0.11, 0.16];
    public fogNearUnderwater = 14;
    public fogFarUnderwater = 210;

    /** 1 quando a câmera está abaixo da superfície (abismo), 0 acima */
    public underwaterBlend = 0;
    /** Fator extra de tonalidade azul-esverdeada em cota periscópica (0..1) */
    public periscopeAtmosphere = 0;

    /** Visibilidade da cúpula de céu diurno + disco solar (ativo apenas em 0m; false em 15m/50m) */
    public skyVisible = true;
    /** Visibilidade do anel distante de nuvens low-poly (ativo apenas em 0m; false em 15m/50m) */
    public cloudsVisible = true;
    /** Velocidade angular sutil de rotação do anel de nuvens (rad/s) */
    public cloudRotationSpeed = 0.0055;
    /** Dissolução suave do céu/nuvens na névoa durante transição de imersão (0 = céu limpo, 1 = névoa) */
    public skyFogFade = 0;

    private readonly fogColor: [number, number, number] = [0.46, 0.61, 0.73];
    private fogNear = 1700;
    private fogFar = 3000;
    private lastAspect = 1024 / 768;

    private skyAnchorX = 0;
    private skyAnchorZ = 0;
    private cloudRingYawRad = 0;

    private geometries = new Map<string, GPUGeometryEntry>();
    private glRef: WebGLRenderingContext | null = null;
    private meshProg: MeshProgramInfo | null = null;
    private oceanProg: OceanProgramInfo | null = null;
    private skyProg: SkyMeshProgramInfo | null = null;

    private skyDomeBuffer: WebGLBuffer | null = null;
    private skyDomeVertexCount = 0;
    private cloudRingBuffer: WebGLBuffer | null = null;
    private cloudRingVertexCount = 0;
    private oceanBuffer: WebGLBuffer | null = null;
    private oceanVertexCount = 0;

    private readonly projMatrix = new Phaser.Math.Matrix4();
    private readonly viewMatrix = new Phaser.Math.Matrix4();
    private readonly viewProjMatrix = new Phaser.Math.Matrix4();
    private readonly skyDomeMatrix = new Phaser.Math.Matrix4();
    private readonly cloudRingMatrix = new Phaser.Math.Matrix4();

    private readonly camForward = new Phaser.Math.Vector3();
    private readonly camRight = new Phaser.Math.Vector3();
    private readonly camTrueUp = new Phaser.Math.Vector3();

    private readonly opaqueQueue: Node3D[] = [];
    private readonly translucentQueue: Array<{ node: Node3D; distSq: number }> = [];
    private readonly translucentSorted: Node3D[] = [];

    private elapsedTimeSec = 0;

    constructor(scene: Phaser.Scene) {
        super(scene);
        scene.add.existing(this);
        this.setDepth(0);
    }

    /** Altura exata da onda oceânica em `(x, z)` (idêntica ao vertex shader da água). */
    public getWaveHeightAt(x: number, z: number): number {
        const t = this.elapsedTimeSec;
        const w1 = Math.sin(x * 0.11 + z * 0.07 + t * 1.45) * 0.26;
        const w2 = Math.cos(x * 0.06 - z * 0.13 + t * 1.15) * 0.2;
        const w3 = Math.sin((x + z) * 0.24 - t * 2.1) * 0.07;
        return w1 + w2 + w3;
    }

    public registerGeometry(key: string, data: MeshGeometryData): void {
        const prev = this.geometries.get(key);
        if (prev?.buffer && this.glRef) {
            this.glRef.deleteBuffer(prev.buffer);
        }
        this.geometries.set(key, { data, buffer: null });
    }

    public hasGeometry(key: string): boolean {
        return this.geometries.has(key);
    }

    public addMesh(geometryKey: string, color = 0xffffff, x = 0, y = 0, z = 0): Node3D {
        const node = new Node3D(geometryKey, color).setPosition(x, y, z);
        this.root.add(node);
        return node;
    }

    public addContainer(x = 0, y = 0, z = 0): Node3D {
        const node = new Node3D(null).setPosition(x, y, z);
        this.root.add(node);
        return node;
    }

    /** Atualiza a âncora horizontal (X/Z do submarino) seguida pelo anel distante de nuvens. */
    public setSkyAnchor(x: number, z: number): void {
        this.skyAnchorX = x;
        this.skyAnchorZ = z;
    }

    /** Ativa ou oculta cúpula de céu e nuvens conforme o nível de profundidade (true em 0m, false em 15m/50m). */
    public setSkyAndCloudsVisible(visible: boolean): void {
        this.skyVisible = visible;
        this.cloudsVisible = visible;
    }

    public override preUpdate(_time: number, delta: number): void {
        const dt = Math.min(delta / 1000, 0.05);
        this.elapsedTimeSec += dt;
        if (this.cloudsVisible) {
            this.cloudRingYawRad = Phaser.Math.Angle.Wrap(
                this.cloudRingYawRad + dt * this.cloudRotationSpeed
            );
        }
    }

    public override render(
        renderer: Phaser.Renderer.WebGL.WebGLRenderer,
        drawingContext: Phaser.Renderer.WebGL.DrawingContext
    ): void {
        const gl = renderer.gl;
        if (!gl) {
            return;
        }

        renderer.glWrapper.updateBindingsFramebuffer(
            { bindings: { framebuffer: drawingContext.framebuffer } },
            true
        );

        this.ensureGLResources(gl);
        if (!this.meshProg || !this.oceanProg || !this.skyProg) {
            return;
        }

        const vpWidth = drawingContext.width || renderer.width;
        const vpHeight = drawingContext.height || renderer.height;
        const aspect = vpWidth / Math.max(1, vpHeight);
        this.lastAspect = aspect;
        const fovyRad = Phaser.Math.DegToRad(this.fovDeg);

        gl.viewport(0, 0, vpWidth, vpHeight);

        this.projMatrix.perspective(fovyRad, aspect, this.near, this.far);
        this.viewMatrix.lookAt(this.cameraEye, this.cameraTarget, this.cameraUp);
        this.viewProjMatrix.copy(this.projMatrix).multiply(this.viewMatrix);

        this.camForward.copy(this.cameraTarget).subtract(this.cameraEye).normalize();
        this.camRight.copy(this.camForward).cross(this.cameraUp).normalize();
        this.camTrueUp.copy(this.camRight).cross(this.camForward).normalize();

        this.root.updateMatrices();
        this.updateUnderwaterState();

        gl.depthMask(true);
        gl.clearColor(this.fogColor[0], this.fogColor[1], this.fogColor[2], 1.0);
        gl.clearDepth(1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        // 1. Céu diurno low-poly + anel distante de nuvens (renderizados apenas em 0m; zero draw calls em 15m/50m)
        if ((this.skyVisible || this.cloudsVisible) && this.underwaterBlend < 0.99) {
            this.drawSkyAndClouds(gl);
        }

        // 2. Malhas opacas (inclusive as submersas, que a água translúcida tinge por cima)
        gl.disable(gl.BLEND);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);

        this.opaqueQueue.length = 0;
        this.translucentQueue.length = 0;
        this.collectRenderableNodes(this.root);
        this.drawMeshBatch(gl, this.opaqueQueue, true);

        // 3. Superfície do oceano translúcida (na superfície não bloqueia bolhas subaquáticas no depth buffer)
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(this.underwaterBlend > 0.5);
        this.drawOcean(gl);
        gl.depthMask(true);

        // 4. Partículas e malhas translúcidas, de trás para frente
        if (this.translucentQueue.length > 0) {
            this.translucentQueue.sort((a, b) => b.distSq - a.distSq);
            this.translucentSorted.length = 0;
            for (let i = 0; i < this.translucentQueue.length; i++) {
                this.translucentSorted.push(this.translucentQueue[i].node);
            }
            gl.depthMask(false);
            this.drawMeshBatch(gl, this.translucentSorted, false);
            gl.depthMask(true);
        }

        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }

    /** Projeta um ponto 3D do mundo para coordenadas de tela (pixels). */
    public projectToScreen(
        wx: number,
        wy: number,
        wz: number,
        screenWidth: number,
        screenHeight: number,
        out: { x: number; y: number; visible: boolean } = { x: 0, y: 0, visible: false }
    ): { x: number; y: number; visible: boolean } {
        const m = this.viewProjMatrix.val;
        const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        if (cw <= 0.08) {
            out.x = -9999;
            out.y = -9999;
            out.visible = false;
            return out;
        }
        const ndcX = cx / cw;
        const ndcY = cy / cw;
        out.x = (ndcX * 0.5 + 0.5) * screenWidth;
        out.y = (0.5 - ndcY * 0.5) * screenHeight;
        out.visible = ndcX >= -1.25 && ndcX <= 1.25 && ndcY >= -1.25 && ndcY <= 1.25;
        return out;
    }

    /**
     * Projeta um ponto 3D para a tela ou, caso esteja fora do campo de visão / atrás da câmera,
     * retorna também o vetor direcional 2D na tela a partir do centro da câmera (para indicadores 360°).
     */
    public projectToScreenWithDir(
        wx: number,
        wy: number,
        wz: number,
        screenWidth: number,
        screenHeight: number
    ): { x: number; y: number; inFront: boolean; onScreen: boolean; dirX: number; dirY: number } {
        const vx = wx - this.cameraEye.x;
        const vy = wy - this.cameraEye.y;
        const vz = wz - this.cameraEye.z;

        const rightDot = vx * this.camRight.x + vy * this.camRight.y + vz * this.camRight.z;
        const upDot = vx * this.camTrueUp.x + vy * this.camTrueUp.y + vz * this.camTrueUp.z;
        const fwdDot = vx * this.camForward.x + vy * this.camForward.y + vz * this.camForward.z;

        let dirX = rightDot;
        let dirY = -upDot;
        if (fwdDot <= 0) {
            // Alvo atrás da câmera: aponta para a borda lateral/inferior correspondente
            dirY = Math.max(0.35, dirY);
        }
        const dLen = Math.hypot(dirX, dirY);
        if (dLen > 1e-5) {
            dirX /= dLen;
            dirY /= dLen;
        } else {
            dirX = 0;
            dirY = 1;
        }

        const proj = this.projectToScreen(wx, wy, wz, screenWidth, screenHeight);
        const inFront = fwdDot > 0.1 && proj.visible;
        const onScreen =
            inFront &&
            proj.x >= 42 &&
            proj.x <= screenWidth - 42 &&
            proj.y >= 52 &&
            proj.y <= screenHeight - 76;

        return {
            x: proj.x,
            y: proj.y,
            inFront,
            onScreen,
            dirX,
            dirY
        };
    }

    /** Intersecta um raio da tela (mouse/ponteiro) com um plano horizontal `y = planeY`. */
    public screenToSeaPlane(
        screenX: number,
        screenY: number,
        screenWidth: number,
        screenHeight: number,
        planeY = 0
    ): { x: number; z: number } | null {
        const aspect = screenWidth > 0 && screenHeight > 0 ? screenWidth / screenHeight : this.lastAspect;
        const tanHalfFov = Math.tan(Phaser.Math.DegToRad(this.fovDeg) * 0.5);
        const ndcX = (screenX / Math.max(1, screenWidth)) * 2 - 1;
        const ndcY = 1 - (screenY / Math.max(1, screenHeight)) * 2;

        const rx =
            this.camForward.x +
            ndcX * aspect * tanHalfFov * this.camRight.x +
            ndcY * tanHalfFov * this.camTrueUp.x;
        const ry =
            this.camForward.y +
            ndcX * aspect * tanHalfFov * this.camRight.y +
            ndcY * tanHalfFov * this.camTrueUp.y;
        const rz =
            this.camForward.z +
            ndcX * aspect * tanHalfFov * this.camRight.z +
            ndcY * tanHalfFov * this.camTrueUp.z;

        const len = Math.hypot(rx, ry, rz);
        if (len < 1e-6) {
            return null;
        }
        const dy = ry / len;
        if (Math.abs(dy) < 1e-4) {
            return null;
        }
        const t = (planeY - this.cameraEye.y) / dy;
        if (t <= 0 || t > 5200) {
            return null;
        }
        return {
            x: this.cameraEye.x + (rx / len) * t,
            z: this.cameraEye.z + (rz / len) * t
        };
    }

    private updateUnderwaterState(): void {
        const waveAtEye = this.getWaveHeightAt(this.cameraEye.x, this.cameraEye.z);
        const uw = Phaser.Math.Clamp((waveAtEye - this.cameraEye.y + 0.6) / 2.2, 0, 1);
        this.underwaterBlend = uw;

        const periColor: [number, number, number] = [0.16, 0.37, 0.43];
        for (let i = 0; i < 3; i++) {
            const surfCol = Phaser.Math.Linear(
                this.fogColorSurface[i],
                periColor[i],
                this.periscopeAtmosphere * 0.65
            );
            this.fogColor[i] = Phaser.Math.Linear(
                surfCol,
                this.fogColorUnderwater[i],
                uw
            );
        }
        this.fogNear = Phaser.Math.Linear(this.fogNearSurface, this.fogNearUnderwater, uw);
        this.fogFar = Phaser.Math.Linear(this.fogFarSurface, this.fogFarUnderwater, uw);
    }

    private drawSkyAndClouds(gl: WebGLRenderingContext): void {
        const p = this.skyProg!;
        gl.useProgram(p.program);
        gl.disable(gl.BLEND);

        gl.uniformMatrix4fv(p.uViewProj, false, this.viewProjMatrix.val);
        gl.uniform3f(p.uFogColor, this.fogColor[0], this.fogColor[1], this.fogColor[2]);
        const effectiveFade = Phaser.Math.Clamp(
            Math.max(this.skyFogFade, this.underwaterBlend),
            0,
            1
        );
        gl.uniform1f(p.uFogFade, effectiveFade);

        gl.enableVertexAttribArray(p.aPos);
        gl.enableVertexAttribArray(p.aColorMix);

        // 1A. Cúpula celeste low-poly + disco solar discreto acompanhando X/Z da câmera
        if (this.skyVisible && this.skyDomeBuffer && this.skyDomeVertexCount > 0) {
            gl.disable(gl.DEPTH_TEST);
            gl.depthMask(false);
            gl.disable(gl.CULL_FACE);

            this.skyDomeMatrix
                .identity()
                .translateXYZ(this.cameraEye.x, 0, this.cameraEye.z);
            gl.uniformMatrix4fv(p.uModel, false, this.skyDomeMatrix.val);

            gl.bindBuffer(gl.ARRAY_BUFFER, this.skyDomeBuffer);
            gl.vertexAttribPointer(p.aPos, 3, gl.FLOAT, false, 28, 0);
            gl.vertexAttribPointer(p.aColorMix, 4, gl.FLOAT, false, 28, 12);
            gl.drawArrays(gl.TRIANGLES, 0, this.skyDomeVertexCount);
        }

        // 1B. Malha única mesclada de nuvens low-poly girando sutilmente ao redor do X/Z do submarino
        if (this.cloudsVisible && this.cloudRingBuffer && this.cloudRingVertexCount > 0) {
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LEQUAL);
            gl.depthMask(true);
            gl.enable(gl.CULL_FACE);
            gl.cullFace(gl.BACK);

            this.cloudRingMatrix
                .identity()
                .translateXYZ(this.skyAnchorX, 0, this.skyAnchorZ)
                .rotateY(this.cloudRingYawRad);
            gl.uniformMatrix4fv(p.uModel, false, this.cloudRingMatrix.val);

            gl.bindBuffer(gl.ARRAY_BUFFER, this.cloudRingBuffer);
            gl.vertexAttribPointer(p.aPos, 3, gl.FLOAT, false, 28, 0);
            gl.vertexAttribPointer(p.aColorMix, 4, gl.FLOAT, false, 28, 12);
            gl.drawArrays(gl.TRIANGLES, 0, this.cloudRingVertexCount);

            // Limpa apenas o depth buffer para que o horizonte celeste fique 100% ao fundo do mundo 3D
            gl.clear(gl.DEPTH_BUFFER_BIT);
        }

        gl.disableVertexAttribArray(p.aPos);
        gl.disableVertexAttribArray(p.aColorMix);
    }

    private drawOcean(gl: WebGLRenderingContext): void {
        const p = this.oceanProg!;
        gl.useProgram(p.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.oceanBuffer);
        gl.enableVertexAttribArray(p.aGridXZ);
        gl.vertexAttribPointer(p.aGridXZ, 2, gl.FLOAT, false, 8, 0);

        const snapStep = 160;
        const snapX = Math.round(this.cameraEye.x / snapStep) * snapStep;
        const snapZ = Math.round(this.cameraEye.z / snapStep) * snapStep;

        gl.uniformMatrix4fv(p.uViewProj, false, this.viewProjMatrix.val);
        gl.uniform2f(p.uCenterXZ, snapX, snapZ);
        gl.uniform1f(p.uTime, this.elapsedTimeSec);
        gl.uniform3f(p.uSunDir, this.sunDirection.x, this.sunDirection.y, this.sunDirection.z);
        gl.uniform3f(p.uCamPos, this.cameraEye.x, this.cameraEye.y, this.cameraEye.z);
        gl.uniform3f(p.uFogColor, this.fogColor[0], this.fogColor[1], this.fogColor[2]);
        gl.uniform1f(p.uFogNear, this.fogNear);
        gl.uniform1f(p.uFogFar, this.fogFar);

        gl.drawArrays(gl.TRIANGLES, 0, this.oceanVertexCount);
        gl.disableVertexAttribArray(p.aGridXZ);
    }

    private drawMeshBatch(gl: WebGLRenderingContext, nodes: Node3D[], allowCull: boolean): void {
        if (nodes.length === 0) {
            return;
        }

        const p = this.meshProg!;
        gl.useProgram(p.program);

        gl.uniformMatrix4fv(p.uViewProj, false, this.viewProjMatrix.val);
        gl.uniform3f(p.uSunDir, this.sunDirection.x, this.sunDirection.y, this.sunDirection.z);
        gl.uniform3f(p.uCamPos, this.cameraEye.x, this.cameraEye.y, this.cameraEye.z);
        gl.uniform3f(p.uFogColor, this.fogColor[0], this.fogColor[1], this.fogColor[2]);
        gl.uniform1f(p.uFogNear, this.fogNear);
        gl.uniform1f(p.uFogFar, this.fogFar);
        gl.uniform1f(p.uUnderwater, this.underwaterBlend);

        gl.enableVertexAttribArray(p.aPos);
        gl.enableVertexAttribArray(p.aNormal);

        let lastGeoKey: string | null = null;
        let lastEntry: GPUGeometryEntry | undefined;

        for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            if (!node.geometryKey) continue;

            if (node.geometryKey !== lastGeoKey) {
                lastGeoKey = node.geometryKey;
                lastEntry = this.geometries.get(lastGeoKey);
                if (!lastEntry) continue;

                if (!lastEntry.buffer) {
                    lastEntry.buffer = gl.createBuffer();
                    gl.bindBuffer(gl.ARRAY_BUFFER, lastEntry.buffer);
                    gl.bufferData(gl.ARRAY_BUFFER, lastEntry.data.vertices, gl.STATIC_DRAW);
                } else {
                    gl.bindBuffer(gl.ARRAY_BUFFER, lastEntry.buffer);
                }

                gl.vertexAttribPointer(p.aPos, 3, gl.FLOAT, false, 24, 0);
                gl.vertexAttribPointer(p.aNormal, 3, gl.FLOAT, false, 24, 12);
            }

            if (!lastEntry || lastEntry.data.vertexCount === 0) continue;

            if (allowCull && !node.doubleSided) {
                gl.enable(gl.CULL_FACE);
                gl.cullFace(gl.BACK);
            } else {
                gl.disable(gl.CULL_FACE);
            }

            const r = ((node.color >> 16) & 0xff) / 255;
            const g = ((node.color >> 8) & 0xff) / 255;
            const b = (node.color & 0xff) / 255;

            gl.uniformMatrix4fv(p.uModel, false, node.worldMatrix.val);
            gl.uniform3f(p.uColor, r, g, b);
            gl.uniform1f(p.uAlpha, node.alpha);
            gl.uniform1f(p.uUnlit, node.unlit ? 1 : 0);
            gl.uniform1f(p.uGrid, node.grid ? 1 : 0);

            gl.drawArrays(gl.TRIANGLES, 0, lastEntry.data.vertexCount);
        }

        gl.disableVertexAttribArray(p.aPos);
        gl.disableVertexAttribArray(p.aNormal);
    }

    private collectRenderableNodes(node: Node3D): void {
        if (!node.visible) {
            return;
        }

        const m = node.worldMatrix.val;
        const dx = m[12] - this.cameraEye.x;
        const dy = m[13] - this.cameraEye.y;
        const dz = m[14] - this.cameraEye.z;
        const distSq = dx * dx + dy * dy + dz * dz;

        if (node.maxDrawDist > 0 && distSq > node.maxDrawDist * node.maxDrawDist) {
            return;
        }

        if (node.cullRadius > 0) {
            const fwdDot =
                dx * this.camForward.x + dy * this.camForward.y + dz * this.camForward.z;
            if (fwdDot < -node.cullRadius) {
                return;
            }
        }

        if (node.geometryKey && node.alpha > 0.005) {
            if (node.alpha >= 0.995) {
                this.opaqueQueue.push(node);
            } else {
                this.translucentQueue.push({ node, distSq });
            }
        }

        for (let i = 0; i < node.children.length; i++) {
            this.collectRenderableNodes(node.children[i]);
        }
    }

    private ensureGLResources(gl: WebGLRenderingContext): void {
        if (this.glRef === gl && this.meshProg) {
            return;
        }
        this.glRef = gl;

        for (const entry of this.geometries.values()) {
            entry.buffer = null;
        }

        const skyProgram = this.compileProgram(gl, SKY_MESH_VERT, SKY_MESH_FRAG);
        this.skyProg = {
            program: skyProgram,
            aPos: gl.getAttribLocation(skyProgram, 'aPos'),
            aColorMix: gl.getAttribLocation(skyProgram, 'aColorMix'),
            uViewProj: gl.getUniformLocation(skyProgram, 'uViewProj'),
            uModel: gl.getUniformLocation(skyProgram, 'uModel'),
            uFogColor: gl.getUniformLocation(skyProgram, 'uFogColor'),
            uFogFade: gl.getUniformLocation(skyProgram, 'uFogFade')
        };

        const domeVerts = this.buildSkyDomeAndSunVertices();
        this.skyDomeVertexCount = domeVerts.length / 7;
        this.skyDomeBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.skyDomeBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, domeVerts, gl.STATIC_DRAW);

        const cloudVerts = this.buildMergedCloudRingVertices();
        this.cloudRingVertexCount = cloudVerts.length / 7;
        this.cloudRingBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.cloudRingBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, cloudVerts, gl.STATIC_DRAW);

        const oceanProgram = this.compileProgram(gl, OCEAN_VERT, OCEAN_FRAG);
        this.oceanProg = {
            program: oceanProgram,
            aGridXZ: gl.getAttribLocation(oceanProgram, 'aGridXZ'),
            uViewProj: gl.getUniformLocation(oceanProgram, 'uViewProj'),
            uCenterXZ: gl.getUniformLocation(oceanProgram, 'uCenterXZ'),
            uTime: gl.getUniformLocation(oceanProgram, 'uTime'),
            uSunDir: gl.getUniformLocation(oceanProgram, 'uSunDir'),
            uCamPos: gl.getUniformLocation(oceanProgram, 'uCamPos'),
            uFogColor: gl.getUniformLocation(oceanProgram, 'uFogColor'),
            uFogNear: gl.getUniformLocation(oceanProgram, 'uFogNear'),
            uFogFar: gl.getUniformLocation(oceanProgram, 'uFogFar')
        };

        const oceanVerts = this.buildMultiRingOceanVertices();
        this.oceanVertexCount = oceanVerts.length / 2;
        this.oceanBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.oceanBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, oceanVerts, gl.STATIC_DRAW);

        const meshProgram = this.compileProgram(gl, MESH_VERT, MESH_FRAG);
        this.meshProg = {
            program: meshProgram,
            aPos: gl.getAttribLocation(meshProgram, 'aPos'),
            aNormal: gl.getAttribLocation(meshProgram, 'aNormal'),
            uViewProj: gl.getUniformLocation(meshProgram, 'uViewProj'),
            uModel: gl.getUniformLocation(meshProgram, 'uModel'),
            uColor: gl.getUniformLocation(meshProgram, 'uColor'),
            uAlpha: gl.getUniformLocation(meshProgram, 'uAlpha'),
            uUnlit: gl.getUniformLocation(meshProgram, 'uUnlit'),
            uGrid: gl.getUniformLocation(meshProgram, 'uGrid'),
            uUnderwater: gl.getUniformLocation(meshProgram, 'uUnderwater'),
            uSunDir: gl.getUniformLocation(meshProgram, 'uSunDir'),
            uCamPos: gl.getUniformLocation(meshProgram, 'uCamPos'),
            uFogColor: gl.getUniformLocation(meshProgram, 'uFogColor'),
            uFogNear: gl.getUniformLocation(meshProgram, 'uFogNear'),
            uFogFar: gl.getUniformLocation(meshProgram, 'uFogFar')
        };
    }

    private compileProgram(gl: WebGLRenderingContext, vertSrc: string, fragSrc: string): WebGLProgram {
        const vs = this.compileShader(gl, gl.VERTEX_SHADER, vertSrc);
        const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
        const prog = gl.createProgram()!;
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            console.error('ArcadeWorld3D shader link error:', gl.getProgramInfoLog(prog));
        }
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return prog;
    }

    /**
     * Malha oceânica concêntrica multi-resolução (4 anéis com costura 2:1 sem frestas):
     * Cobre ±4.800 m (9,6 km × 9,6 km, área 11x maior que ±1.450 m) com ~54.3k vértices
     * (~17% menos vértices que a grade uniforme antiga de 64.9k) e ondas mais finas perto da câmera.
     */
    private buildMultiRingOceanVertices(): Float32Array {
        const rings: Array<{ inner: number; outer: number; step: number }> = [
            { inner: 0, outer: 400, step: 20 },
            { inner: 400, outer: 960, step: 40 },
            { inner: 960, outer: 2240, step: 80 },
            { inner: 2240, outer: 4800, step: 160 }
        ];

        const verts: number[] = [];
        const pushTri = (
            ax: number,
            az: number,
            bx: number,
            bz: number,
            cx: number,
            cz: number
        ) => {
            verts.push(ax, az, bx, bz, cx, cz);
        };

        for (const { inner, outer, step } of rings) {
            const cells = Math.round((outer * 2) / step);
            for (let gz = 0; gz < cells; gz++) {
                const z0 = -outer + gz * step;
                const z1 = z0 + step;
                const zm = (z0 + z1) * 0.5;
                for (let gx = 0; gx < cells; gx++) {
                    const x0 = -outer + gx * step;
                    const x1 = x0 + step;
                    const xm = (x0 + x1) * 0.5;

                    if (inner > 0 && x0 >= -inner && x1 <= inner && z0 >= -inner && z1 <= inner) {
                        continue;
                    }

                    if (inner > 0 && z1 === -inner && x0 >= -inner && x1 <= inner) {
                        // Costura 2:1 na borda Norte do anel interno (z = -inner)
                        pushTri(x0, z0, x0, z1, xm, z1);
                        pushTri(x0, z0, xm, z1, x1, z0);
                        pushTri(x1, z0, xm, z1, x1, z1);
                    } else if (inner > 0 && z0 === inner && x0 >= -inner && x1 <= inner) {
                        // Costura 2:1 na borda Sul do anel interno (z = +inner)
                        pushTri(x0, z0, x0, z1, xm, z0);
                        pushTri(xm, z0, x0, z1, x1, z1);
                        pushTri(xm, z0, x1, z1, x1, z0);
                    } else if (inner > 0 && x1 === -inner && z0 >= -inner && z1 <= inner) {
                        // Costura 2:1 na borda Oeste do anel interno (x = -inner)
                        pushTri(x0, z0, x1, zm, x1, z0);
                        pushTri(x0, z0, x0, z1, x1, zm);
                        pushTri(x0, z1, x1, z1, x1, zm);
                    } else if (inner > 0 && x0 === inner && z0 >= -inner && z1 <= inner) {
                        // Costura 2:1 na borda Leste do anel interno (x = +inner)
                        pushTri(x0, z0, x0, zm, x1, z0);
                        pushTri(x1, z0, x0, zm, x1, z1);
                        pushTri(x0, zm, x0, z1, x1, z1);
                    } else {
                        pushTri(x0, z0, x0, z1, x1, z1);
                        pushTri(x0, z0, x1, z1, x1, z0);
                    }
                }
            }
        }

        return new Float32Array(verts);
    }

    /**
     * Cúpula hemisférica low-poly (24 segmentos × 7 anéis = 312 triângulos) + disco solar low-poly (24 triângulos).
     * Layout por vértice: [x, y, z, r, g, b, fogMix] (7 floats).
     * Na linha do horizonte fogMix = 1.0 sincroniza 100% com `uFogColor`, eliminando qualquer corte entre mar e céu;
     * no zênite transita para azul diurno Atlântico controlado, preservando contraste máximo para o HUD superior.
     */
    private buildSkyDomeAndSunVertices(): Float32Array {
        const radius = 4950;
        const azSegments = 24;
        const elevDegStops = [-90, -20, -5.5, 0, 6.5, 15, 27, 43, 64, 90];
        const verts: number[] = [];

        const sampleGradient = (
            elevDeg: number,
            facetDelta: number
        ): [number, number, number, number] => {
            const stops: Array<{
                deg: number;
                r: number;
                g: number;
                b: number;
                fogMix: number;
            }> = [
                { deg: -90, r: 0.03, g: 0.11, b: 0.19, fogMix: 0.0 },
                { deg: -20, r: 0.04, g: 0.14, b: 0.23, fogMix: 0.08 },
                { deg: -5.5, r: 0.46, g: 0.61, b: 0.73, fogMix: 1.0 },
                { deg: 0, r: 0.46, g: 0.61, b: 0.73, fogMix: 1.0 },
                { deg: 6.5, r: 0.36, g: 0.55, b: 0.7, fogMix: 0.42 },
                { deg: 15, r: 0.25, g: 0.47, b: 0.65, fogMix: 0.12 },
                { deg: 27, r: 0.185, g: 0.395, b: 0.585, fogMix: 0.02 },
                { deg: 43, r: 0.14, g: 0.325, b: 0.515, fogMix: 0.0 },
                { deg: 64, r: 0.115, g: 0.285, b: 0.47, fogMix: 0.0 },
                { deg: 90, r: 0.105, g: 0.265, b: 0.445, fogMix: 0.0 }
            ];

            let s0 = stops[0];
            let s1 = stops[stops.length - 1];
            for (let i = 0; i < stops.length - 1; i++) {
                if (elevDeg >= stops[i].deg && elevDeg <= stops[i + 1].deg) {
                    s0 = stops[i];
                    s1 = stops[i + 1];
                    break;
                }
            }
            const span = Math.max(1e-4, s1.deg - s0.deg);
            const t = Phaser.Math.Clamp((elevDeg - s0.deg) / span, 0, 1);
            const r = Phaser.Math.Clamp(Phaser.Math.Linear(s0.r, s1.r, t) + facetDelta, 0, 1);
            const g = Phaser.Math.Clamp(Phaser.Math.Linear(s0.g, s1.g, t) + facetDelta, 0, 1);
            const b = Phaser.Math.Clamp(Phaser.Math.Linear(s0.b, s1.b, t) + facetDelta, 0, 1);
            const fogMix = Phaser.Math.Linear(s0.fogMix, s1.fogMix, t);
            return [r, g, b, fogMix];
        };

        const pushV = (
            x: number,
            y: number,
            z: number,
            c: [number, number, number, number]
        ) => {
            verts.push(x, y, z, c[0], c[1], c[2], c[3]);
        };

        const azStep = (Math.PI * 2) / azSegments;
        for (let ring = 0; ring < elevDegStops.length - 1; ring++) {
            const d0 = elevDegStops[ring];
            const d1 = elevDegStops[ring + 1];
            const p0 = Phaser.Math.DegToRad(d0);
            const p1 = Phaser.Math.DegToRad(d1);
            const y0 = Math.sin(p0) * radius;
            const r0 = Math.cos(p0) * radius;
            const y1 = Math.sin(p1) * radius;
            const r1 = Math.cos(p1) * radius;
            const isBottomCap = ring === 0;
            const isTopCap = ring === elevDegStops.length - 2;

            for (let a = 0; a < azSegments; a++) {
                const a0 = a * azStep;
                const a1 = (a + 1) * azStep;
                const x00 = Math.cos(a0) * r0;
                const z00 = Math.sin(a0) * r0;
                const x10 = Math.cos(a1) * r0;
                const z10 = Math.sin(a1) * r0;

                // Leve nuance entre facetas vizinhas acima do horizonte para reforçar o acabamento low-poly
                const facet = d0 >= 0 ? (((a + ring) % 2 === 0 ? 1 : -1) * 0.006) : 0;
                const c0 = sampleGradient(d0, facet);
                const c1 = sampleGradient(d1, facet);

                if (isBottomCap) {
                    const x01 = Math.cos(a0) * r1;
                    const z01 = Math.sin(a0) * r1;
                    const x11 = Math.cos(a1) * r1;
                    const z11 = Math.sin(a1) * r1;
                    pushV(0, -radius, 0, c0);
                    pushV(x11, y1, z11, c1);
                    pushV(x01, y1, z01, c1);
                } else if (isTopCap) {
                    pushV(x00, y0, z00, c0);
                    pushV(x10, y0, z10, c0);
                    pushV(0, radius, 0, c1);
                } else {
                    const x01 = Math.cos(a0) * r1;
                    const z01 = Math.sin(a0) * r1;
                    const x11 = Math.cos(a1) * r1;
                    const z11 = Math.sin(a1) * r1;

                    pushV(x00, y0, z00, c0);
                    pushV(x10, y0, z10, c0);
                    pushV(x11, y1, z11, c1);

                    pushV(x00, y0, z00, c0);
                    pushV(x11, y1, z11, c1);
                    pushV(x01, y1, z01, c1);
                }
            }
        }

        // Disco solar low-poly discreto (octógono + halo suave sem transparência) alinhado a -sunDirection
        const sunDirToSky = new Phaser.Math.Vector3(
            -this.sunDirection.x,
            -this.sunDirection.y,
            -this.sunDirection.z
        ).normalize();
        const sunElevDeg = Phaser.Math.RadToDeg(Math.asin(Phaser.Math.Clamp(sunDirToSky.y, -1, 1)));
        const sunDist = radius - 80;
        const cx = sunDirToSky.x * sunDist;
        const cy = sunDirToSky.y * sunDist;
        const cz = sunDirToSky.z * sunDist;

        const upRef = new Phaser.Math.Vector3(0, 1, 0);
        const tangentRight = new Phaser.Math.Vector3().copy(upRef).cross(sunDirToSky).normalize();
        const tangentUp = new Phaser.Math.Vector3().copy(sunDirToSky).cross(tangentRight).normalize();

        const sunSides = 8;
        const coreR = 112;
        const haloR = 285;
        const coreColor: [number, number, number, number] = [0.95, 0.91, 0.78, 0.04];
        const innerHaloColor: [number, number, number, number] = [0.64, 0.77, 0.86, 0.06];
        const outerHaloColor = sampleGradient(sunElevDeg, 0);

        for (let i = 0; i < sunSides; i++) {
            const t0 = (i / sunSides) * Math.PI * 2;
            const t1 = ((i + 1) / sunSides) * Math.PI * 2;
            const c0 = Math.cos(t0);
            const s0 = Math.sin(t0);
            const c1 = Math.cos(t1);
            const s1 = Math.sin(t1);

            const ix0 = cx + (tangentRight.x * c0 + tangentUp.x * s0) * coreR;
            const iy0 = cy + (tangentRight.y * c0 + tangentUp.y * s0) * coreR;
            const iz0 = cz + (tangentRight.z * c0 + tangentUp.z * s0) * coreR;

            const ix1 = cx + (tangentRight.x * c1 + tangentUp.x * s1) * coreR;
            const iy1 = cy + (tangentRight.y * c1 + tangentUp.y * s1) * coreR;
            const iz1 = cz + (tangentRight.z * c1 + tangentUp.z * s1) * coreR;

            const ox0 = cx + (tangentRight.x * c0 + tangentUp.x * s0) * haloR;
            const oy0 = cy + (tangentRight.y * c0 + tangentUp.y * s0) * haloR;
            const oz0 = cz + (tangentRight.z * c0 + tangentUp.z * s0) * haloR;

            const ox1 = cx + (tangentRight.x * c1 + tangentUp.x * s1) * haloR;
            const oy1 = cy + (tangentRight.y * c1 + tangentUp.y * s1) * haloR;
            const oz1 = cz + (tangentRight.z * c1 + tangentUp.z * s1) * haloR;

            // Anel externo do halo fundindo-se suavemente na cor exata do céu local (zero alpha blend)
            pushV(ix0, iy0, iz0, innerHaloColor);
            pushV(ox0, oy0, oz0, outerHaloColor);
            pushV(ox1, oy1, oz1, outerHaloColor);

            pushV(ix0, iy0, iz0, innerHaloColor);
            pushV(ox1, oy1, oz1, outerHaloColor);
            pushV(ix1, iy1, iz1, innerHaloColor);

            // Núcleo octogonal do disco solar
            pushV(cx, cy, cz, coreColor);
            pushV(ix0, iy0, iz0, coreColor);
            pushV(ix1, iy1, iz1, coreColor);
        }

        return new Float32Array(verts);
    }

    /**
     * Malha única mesclada estática de nuvens diurnas low-poly (agrupamentos esparsos de icosaedros
     * achatados na base com flat shading pré-calculado por face, opacos e sem sombras).
     * Renderizada em 1 único draw call e animada apenas pela rotação lenta do contêiner em Y.
     */
    private buildMergedCloudRingVertices(): Float32Array {
        const phi = (1 + Math.sqrt(5)) * 0.5;
        const invLen = 1 / Math.hypot(1, phi);
        const a = invLen;
        const b = phi * invLen;

        const icoVerts: Array<[number, number, number]> = [
            [-a, b, 0], [a, b, 0], [-a, -b, 0], [a, -b, 0],
            [0, -a, b], [0, a, b], [0, -a, -b], [0, a, -b],
            [b, 0, -a], [b, 0, a], [-b, 0, -a], [-b, 0, a]
        ];
        const icoFaces: Array<[number, number, number]> = [
            [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
            [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
            [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
            [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
        ];

        // Gerador determinístico leve para distribuição esparsa e natural no horizonte
        let seed = 0x51a7c9;
        const nextRand = (): number => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 4294967296;
        };
        const randRange = (min: number, max: number): number => min + (max - min) * nextRand();

        const sunL = new Phaser.Math.Vector3(
            -this.sunDirection.x,
            -this.sunDirection.y,
            -this.sunDirection.z
        ).normalize();

        const verts: number[] = [];
        const appendPuff = (
            cx: number,
            cy: number,
            cz: number,
            rx: number,
            ry: number,
            rz: number,
            yaw: number,
            fogMix: number
        ) => {
            const cosY = Math.cos(yaw);
            const sinY = Math.sin(yaw);

            const transformPt = (v: [number, number, number]): [number, number, number] => {
                const lx = v[0] * rx;
                // Achata levemente a metade inferior para formar base plana típica de cumulus marinhos
                const ly = (v[1] < 0 ? v[1] * 0.42 : v[1]) * ry;
                const lz = v[2] * rz;
                return [
                    cx + lx * cosY + lz * sinY,
                    cy + ly,
                    cz - lx * sinY + lz * cosY
                ];
            };

            for (let f = 0; f < icoFaces.length; f++) {
                const [i0, i1, i2] = icoFaces[f];
                const p0 = transformPt(icoVerts[i0]);
                let p1 = transformPt(icoVerts[i1]);
                let p2 = transformPt(icoVerts[i2]);

                let ux = p1[0] - p0[0];
                let uy = p1[1] - p0[1];
                let uz = p1[2] - p0[2];
                let vx = p2[0] - p0[0];
                let vy = p2[1] - p0[1];
                let vz = p2[2] - p0[2];

                let nx = uy * vz - uz * vy;
                let ny = uz * vx - ux * vz;
                let nz = ux * vy - uy * vx;

                const mx = (p0[0] + p1[0] + p2[0]) / 3 - cx;
                const my = (p0[1] + p1[1] + p2[1]) / 3 - cy;
                const mz = (p0[2] + p1[2] + p2[2]) / 3 - cz;

                // Garante orientação CCW externa para cullFace(BACK)
                if (nx * mx + ny * my + nz * mz < 0) {
                    const tmp = p1;
                    p1 = p2;
                    p2 = tmp;
                    nx = -nx;
                    ny = -ny;
                    nz = -nz;
                }

                const nLen = Math.max(1e-6, Math.hypot(nx, ny, nz));
                nx /= nLen;
                ny /= nLen;
                nz /= nLen;

                // Flat shading diurno: topo branco-azulado suave e base azul-ardósia discreta
                const upT = Phaser.Math.Clamp(ny * 0.5 + 0.5, 0, 1);
                const sunT = Phaser.Math.Clamp(nx * sunL.x + ny * sunL.y + nz * sunL.z, 0, 1);
                const shade = Phaser.Math.Clamp(upT * 0.68 + sunT * 0.32, 0, 1);

                // Base sombreada (#8aaac4) -> Meio (#bdd5e8) -> Topo iluminado (#dfeef8, sem branco estourado)
                const r = Phaser.Math.Linear(0.54, 0.875, shade);
                const g = Phaser.Math.Linear(0.665, 0.93, shade);
                const bl = Phaser.Math.Linear(0.77, 0.972, shade);
                const faceFog = Phaser.Math.Clamp(fogMix + (1 - upT) * 0.06, 0.04, 0.28);

                verts.push(
                    p0[0], p0[1], p0[2], r, g, bl, faceFog,
                    p1[0], p1[1], p1[2], r, g, bl, faceFog,
                    p2[0], p2[1], p2[2], r, g, bl, faceFog
                );
            }
        };

        const clusterCount = 14;
        for (let c = 0; c < clusterCount; c++) {
            const baseAngle = (c / clusterCount) * Math.PI * 2 + randRange(-0.12, 0.12);
            const dist = randRange(3400, 4280);
            const altY = randRange(165, 455);
            const clusterScale = randRange(0.88, 1.32);

            const cx = Math.cos(baseAngle) * dist;
            const cz = Math.sin(baseAngle) * dist;
            const tangentX = -Math.sin(baseAngle);
            const tangentZ = Math.cos(baseAngle);
            const radialX = Math.cos(baseAngle);
            const radialZ = Math.sin(baseAngle);
            const yaw = -baseAngle + randRange(-0.25, 0.25);

            const fogMix = Phaser.Math.Linear(
                0.18,
                0.06,
                Phaser.Math.Clamp((altY - 165) / 290, 0, 1)
            );

            // Domo central principal da nuvem
            const mainRx = randRange(125, 165) * clusterScale;
            const mainRy = randRange(52, 74) * clusterScale;
            const mainRz = randRange(82, 112) * clusterScale;
            appendPuff(cx, altY, cz, mainRx, mainRy, mainRz, yaw, fogMix);

            // 2 a 4 lóbulos laterais menores formando silhueta low-poly orgânica
            const lobeCount = 2 + Math.floor(nextRand() * 3);
            for (let l = 0; l < lobeCount; l++) {
                const sideSign = l % 2 === 0 ? -1 : 1;
                const tier = Math.floor(l / 2) + 1;
                const along = sideSign * randRange(85, 138) * tier * 0.78 * clusterScale;
                const depthOff = randRange(-38, 38) * clusterScale;
                const yOff = -randRange(6, 20) * tier * clusterScale;

                const lx = cx + tangentX * along + radialX * depthOff;
                const lz = cz + tangentZ * along + radialZ * depthOff;
                const lRx = mainRx * randRange(0.55, 0.78);
                const lRy = mainRy * randRange(0.54, 0.76);
                const lRz = mainRz * randRange(0.58, 0.82);

                appendPuff(lx, altY + yOff, lz, lRx, lRy, lRz, yaw + randRange(-0.3, 0.3), fogMix);
            }
        }

        return new Float32Array(verts);
    }

    private compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, src);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            console.error('ArcadeWorld3D shader compile error:', gl.getShaderInfoLog(shader));
        }
        return shader;
    }

    public override destroy(fromScene?: boolean): void {
        const gl = this.glRef;
        if (gl) {
            for (const entry of this.geometries.values()) {
                if (entry.buffer) gl.deleteBuffer(entry.buffer);
            }
            if (this.skyDomeBuffer) gl.deleteBuffer(this.skyDomeBuffer);
            if (this.cloudRingBuffer) gl.deleteBuffer(this.cloudRingBuffer);
            if (this.oceanBuffer) gl.deleteBuffer(this.oceanBuffer);
            if (this.meshProg) gl.deleteProgram(this.meshProg.program);
            if (this.oceanProg) gl.deleteProgram(this.oceanProg.program);
            if (this.skyProg) gl.deleteProgram(this.skyProg.program);
        }
        this.geometries.clear();
        super.destroy(fromScene);
    }
}
