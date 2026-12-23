import Phaser from 'phaser';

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
