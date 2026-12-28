import Phaser from 'phaser';
import { Effects3D } from '../engine3d/Effects3D';
import { Node3D } from '../engine3d/ArcadeWorld3D';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import type {
    CrewStationId,
    CrewStationStatus,
    DeckCrewState,
    DepthState
} from '../GameTypes';

type CrewRole = CrewStationStatus['role'];

interface CrewMember {
    id: CrewStationId;
    role: CrewRole;
    active: boolean;
    exposed: boolean;
    index: number;
    stationX: number;
    stationY: number;
    stationZ: number;
    stationYaw: number;
    startX: number;
    startY: number;
    startZ: number;
    root: Node3D;
    upperBody: Node3D;
    leftArm: Node3D;
    rightArm: Node3D;
    leftLeg: Node3D;
    rightLeg: Node3D;
    shellProp?: Node3D;
}

interface DeckCrewHost {
    hullTiltNode: Node3D;
    gunGroup: Node3D;
    flakMountGroup: Node3D;
    gunShieldStarboardNode: Node3D;
    fx: Effects3D;
    getDepthState(): DepthState;
    isGunSlewing(): boolean;
    setGunSlewing(value: boolean): void;
    getGunCrankPhase(): number;
    isDeckGunReloading(): boolean;
    setDeckGunReloading(value: boolean): void;
    getDeckGunCooldown(): number;
    setDeckGunCooldown(value: number): void;
    onDeckGunReloaded(): void;
    isFlakReloading(): boolean;
    getFlakReloadProgress(): number;
    getFlakAzimuthRad(): number;
    getFlakElevationRad(): number;
    isFlakFiring(): boolean;
    localToWorld(x: number, y: number, z: number): { x: number; y: number; z: number };
}

export const CREW_SCALE = 0.805;

export interface DeckCrewRig {
    root: Node3D;
    upperBody: Node3D;
    leftArm: Node3D;
    rightArm: Node3D;
    leftLeg: Node3D;
    rightLeg: Node3D;
    shellProp?: Node3D;
}

export function buildDeckCrewRig(
    id: CrewStationId,
    role: CrewRole,
    index: number,
    maxDrawDist: number,
    includeShellProp: boolean
): DeckCrewRig {
    const uniformColor =
        role === 'lookout'
            ? index === 0
                ? 0x354752
                : 0x3e4f5b
            : role === 'flak'
              ? 0x46545e
              : index === 0
                ? 0x42515c
                : 0x4b565e;
    const root = new Node3D(null).setScale(CREW_SCALE);
    const leftLeg = new Node3D(null).setPosition(-0.2, 0.82, 0.02);
    const rightLeg = new Node3D(null).setPosition(0.2, 0.82, 0.02);
    leftLeg.add(
        new Node3D('viic-unit-box', 0x252c31)
            .setPosition(0, -0.38, 0)
            .setScale(0.26, 0.82, 0.3)
    );
    rightLeg.add(
        new Node3D('viic-unit-box', 0x252c31)
            .setPosition(0, -0.38, 0)
            .setScale(0.26, 0.82, 0.3)
    );
    const upperBody = new Node3D(null).setPosition(0, 0.98, 0);
    const torso = new Node3D('viic-unit-box', uniformColor)
        .setPosition(0, 0.57, 0)
        .setScale(0.72, 1.12, 0.46);
    const head = new Node3D('viic-cyl-8', 0xcaa783)
        .setPosition(0, 1.47, 0)
        .setScale(0.32, 0.38, 0.32);
    const cap = new Node3D('viic-cyl-8', 0x242d34)
        .setPosition(0, 1.66, -0.02)
        .setScale(0.34, 0.12, 0.36);
    const leftArm = new Node3D(null).setPosition(-0.43, 0.8, -0.02);
    const rightArm = new Node3D(null).setPosition(0.43, 0.8, -0.02);
    leftArm.add(
        new Node3D('viic-unit-box', uniformColor)
            .setPosition(0, -0.3, 0)
            .setScale(0.22, 0.68, 0.24)
    );
    rightArm.add(
        new Node3D('viic-unit-box', uniformColor)
            .setPosition(0, -0.3, 0)
            .setScale(0.22, 0.68, 0.24)
    );
    const upperParts = [torso, head, cap, leftArm, rightArm];
    if (role === 'lookout') {
        upperParts.push(
            new Node3D('viic-unit-box', 0x778893)
                .setPosition(-0.16, 1.44, -0.34)
                .setScale(0.16, 0.15, 0.25),
            new Node3D('viic-unit-box', 0x778893)
                .setPosition(0.16, 1.44, -0.34)
                .setScale(0.16, 0.15, 0.25),
            new Node3D('viic-unit-box', 0x77d7e8)
                .setPosition(-0.16, 1.44, -0.49)
                .setScale(0.1, 0.1, 0.06),
            new Node3D('viic-unit-box', 0x77d7e8)
                .setPosition(0.16, 1.44, -0.49)
                .setScale(0.1, 0.1, 0.06)
        );
    }
    let shellProp: Node3D | undefined;
    if (includeShellProp && id === 'gunner_loader') {
        shellProp = new Node3D(null).setPosition(0, 0.42, -0.48);
        shellProp.add([
            new Node3D('viic-cyl-8', 0xd8ad48)
                .setPosition(0, 0, 0.15)
                .setScale(0.115, 0.56, 0.115)
                .setRotation(Math.PI * 0.5, 0, 0),
            new Node3D('viic-cone-8', 0x46525c)
                .setPosition(0, 0, -0.25)
                .setScale(0.11, 0.34, 0.11)
                .setRotation(-Math.PI * 0.5, 0, 0),
            new Node3D('viic-cyl-8', 0xf2ca52)
                .setPosition(0, 0, -0.41)
                .setScale(0.055, 0.1, 0.055)
                .setRotation(Math.PI * 0.5, 0, 0)
        ]);
        shellProp.visible = false;
        upperParts.push(shellProp);
    } else if (includeShellProp && id === 'flak_loader') {
        shellProp = new Node3D(null).setPosition(0, 0.34, -0.34);
        shellProp.add([
            new Node3D('viic-unit-box', 0x4c5860)
                .setPosition(0, 0, 0)
                .setScale(0.35, 0.42, 0.18),
            new Node3D('viic-unit-box', 0x9a8457)
                .setPosition(0.18, 0.18, -0.02)
                .setScale(0.12, 0.28, 0.16)
        ]);
        shellProp.visible = false;
        upperParts.push(shellProp);
    }
    upperBody.add(upperParts);
    root.maxDrawDist = maxDrawDist;
    root.add([leftLeg, rightLeg, upperBody]);
    return {
        root,
        upperBody,
        leftArm,
        rightArm,
        leftLeg,
        rightLeg,
        shellProp
    };
}
const GUN_MOUNT_Y = 1.52;
const GUN_MOUNT_Z = -10.8;
const FLAK_MOUNT_X = 0;
const FLAK_MOUNT_Z = 6.05;
const FLAK_DECK_Y = 3.22;
const FLAK_MAX_ABS_X = 1.12;
const FLAK_MIN_Z = 4.95;
const FLAK_MAX_Z = 7.25;
export class DeckCrewSystem {
    public state: DeckCrewState = 'MANNED';

    private readonly host: DeckCrewHost;
    private readonly members: CrewMember[] = [];
    private gunnerPointerMember?: CrewMember;
    private transitionElapsed = 0;
    private transitionDuration: number = BALANCE_CONFIG.crew.hatchTransition.normal.durationSec;
    private transitionStagger: number = BALANCE_CONFIG.crew.hatchTransition.normal.staggerSec;
    private animationTime = 0;
    private pointerCrankBlend = 0;
    private readonly stationPosition = { x: 0, y: 0, z: 0 };

    public constructor(host: DeckCrewHost) {
        this.host = host;
        this.createCrewMembers();
        this.setCrewStations();
    }

    public setGunnerPointerVisible(visible: boolean): void {
        const pointer = this.gunnerPointerMember;
        if (pointer) {
            pointer.root.visible =
                visible &&
                pointer.active &&
                this.host.getDepthState() === 'SURFACE' &&
                this.state === 'MANNED';
        }
        this.host.gunShieldStarboardNode.visible = visible;
    }

    public setFlakGunnerVisible(visible: boolean): void {
        const gunner = this.getMember('flak_gunner');
        if (gunner) {
            gunner.root.visible =
                visible &&
                gunner.active &&
                this.host.getDepthState() === 'SURFACE' &&
                this.state === 'MANNED';
        }
    }

    public getCrewStations(): CrewStationStatus[] {
        return this.members.map((member) => ({
            id: member.id,
            role: member.role,
            active: member.active
        }));
    }

    public isCrewStationActive(id: CrewStationId): boolean {
        for (let i = 0; i < this.members.length; i++) {
            if (this.members[i].id === id) return this.members[i].active;
        }
        return false;
    }

    public getActiveCount(role: CrewRole): number {
        let count = 0;
        for (let i = 0; i < this.members.length; i++) {
            const member = this.members[i];
            if (member.role === role && member.active) count++;
        }
        return count;
    }

    public getExposedCount(depthState: DepthState): number {
        if (depthState !== 'SURFACE') return 0;
        let count = 0;
        for (let i = 0; i < this.members.length; i++) {
            const member = this.members[i];
            if (member.active && member.exposed) count++;
        }
        return count;
    }

    public inflictExposedCasualty(
        impactWorldX?: number,
        impactWorldZ?: number,
        preferredRole?: CrewRole
    ): { id: CrewStationId; role: CrewRole; remainingInRole: number } | null {
        if (this.host.getDepthState() !== 'SURFACE') return null;

        let preferredCount = 0;
        let availableCount = 0;
        for (let i = 0; i < this.members.length; i++) {
            const member = this.members[i];
            if (!member.active || !member.exposed) continue;
            availableCount++;
            if (member.role === preferredRole) preferredCount++;
        }
        if (availableCount === 0) return null;

        const usePreferred = preferredCount > 0;
        const candidateCount = usePreferred ? preferredCount : availableCount;
        let victim: CrewMember | undefined;
        if (impactWorldX !== undefined && impactWorldZ !== undefined) {
            let bestDistSq = Number.POSITIVE_INFINITY;
            for (let i = 0; i < this.members.length; i++) {
                const member = this.members[i];
                if (!member.active || !member.exposed || (usePreferred && member.role !== preferredRole)) {
                    continue;
                }
                const point = this.host.localToWorld(member.root.x, member.root.y + 1, member.root.z);
                const dx = point.x - impactWorldX;
                const dz = point.z - impactWorldZ;
                const distSq = dx * dx + dz * dz;
                if (distSq < bestDistSq) {
                    bestDistSq = distSq;
                    victim = member;
                }
            }
        } else {
            let selection = Math.floor(Math.random() * candidateCount);
            for (let i = 0; i < this.members.length; i++) {
                const member = this.members[i];
                if (
                    !member.active ||
                    !member.exposed ||
                    (usePreferred && member.role !== preferredRole)
                ) {
                    continue;
                }
                if (selection-- === 0) {
                    victim = member;
                    break;
                }
            }
        }
        if (!victim) return null;

        const point = this.host.localToWorld(victim.root.x, victim.root.y + 0.9, victim.root.z);
        this.host.fx.spawn('fire', {
            x: point.x,
            y: point.y,
            z: point.z,
            life: 0.22,
            s0: 0.28,
            s1: 0.72,
            a0: 0.9,
            color: 0xff9248,
            colorEnd: 0xa82010
        });
        for (let i = 0; i < 3; i++) {
            this.host.fx.spawn('debris', {
                x: point.x + Phaser.Math.FloatBetween(-0.2, 0.2),
                y: point.y,
                z: point.z + Phaser.Math.FloatBetween(-0.2, 0.2),
                vx: Phaser.Math.FloatBetween(-3.2, 3.2),
                vy: Phaser.Math.FloatBetween(2.2, 5.2),
                vz: Phaser.Math.FloatBetween(-3.2, 3.2),
                gravity: -20,
                life: 0.9,
                s0: 0.26,
                color: 0x354752
            });
        }
        this.setCrewStationActive(victim.id, false);
        return {
            id: victim.id,
            role: victim.role,
            remainingInRole: this.getActiveCount(victim.role)
        };
    }

    public setCrewStationActive(id: CrewStationId, active: boolean): void {
        const member = this.getMember(id);
        if (!member || member.active === active) return;
        member.active = active;
        if (!active) {
            member.exposed = false;
            member.root.visible = false;
            if (member.shellProp) member.shellProp.visible = false;
            if (this.getActiveCount('gunner') === 0) {
                this.host.setGunSlewing(false);
            }
        } else if (this.state === 'MANNED' && this.host.getDepthState() === 'SURFACE') {
            this.setCrewStations();
        }
    }

    public restoreAll(): void {
        for (let i = 0; i < this.members.length; i++) {
            const member = this.members[i];
            member.active = true;
            if (this.host.getDepthState() === 'SURFACE' && this.state === 'MANNED') {
                member.exposed = true;
                member.root.visible = true;
            }
        }
        if (this.host.getDepthState() === 'SURFACE' && this.state === 'MANNED') {
            this.setCrewStations();
        }
    }

    public beginRetraction(urgent: boolean): void {
        if (this.state === 'STOWED') return;
        if (this.countActive() === 0) {
            this.state = 'STOWED';
            return;
        }
        if (this.state === 'RETRACTING') {
            if (urgent) {
                this.transitionDuration = BALANCE_CONFIG.crew.hatchTransition.urgent.durationSec;
                this.transitionStagger = BALANCE_CONFIG.crew.hatchTransition.urgent.staggerSec;
            }
            return;
        }
        if (this.state === 'MANNED') this.setCrewStations();

        this.state = 'RETRACTING';
        this.transitionElapsed = 0;
        const transition = urgent
            ? BALANCE_CONFIG.crew.hatchTransition.urgent
            : BALANCE_CONFIG.crew.hatchTransition.normal;
        this.transitionDuration = transition.durationSec;
        this.transitionStagger = transition.staggerSec;
        for (let i = 0; i < this.members.length; i++) {
            const member = this.members[i];
            if (!member.active) {
                member.root.visible = false;
                continue;
            }
            this.resetMemberLimbs(member);
            member.startX = member.root.x;
            member.startY = member.root.y;
            member.startZ = member.root.z;
            member.root.visible = true;
        }
    }

    public beginManning(): void {
        if (this.countActive() === 0) {
            this.state = 'MANNED';
            return;
        }
        this.state = 'MANNING';
        this.transitionElapsed = 0;
        this.transitionDuration = BALANCE_CONFIG.crew.hatchTransition.normal.durationSec;
        this.transitionStagger = BALANCE_CONFIG.crew.hatchTransition.normal.staggerSec;
        for (let i = 0; i < this.members.length; i++) {
            const member = this.members[i];
            this.resetMemberLimbs(member);
            member.exposed = false;
            member.root.setPosition(0, 3.45, -0.3);
            member.root.setScale(0);
            member.root.visible = false;
        }
    }

    public update(dt: number): void {
        this.animationTime += dt;
        if (this.state === 'MANNED') {
            this.updateMannedCrewAnimations(dt);
            return;
        }
        if (this.state === 'STOWED') return;

        this.transitionElapsed += dt;
        const retracting = this.state === 'RETRACTING';
        const activeCount = this.countActive();
        let allComplete = true;
        for (let order = 0; order < activeCount; order++) {
            const member = this.getActiveInTransitionOrder(order, retracting);
            const progress = Phaser.Math.Clamp(
                (this.transitionElapsed - order * this.transitionStagger) /
                    this.transitionDuration,
                0,
                1
            );
            if (progress < 1) allComplete = false;
            if (!retracting && progress <= 0) {
                member.root.visible = false;
                continue;
            }
            member.root.visible = progress < 1 || !retracting;
            const eased = progress * progress * (3 - 2 * progress);
            if (retracting) {
                this.positionCrewEntering(member, eased);
                member.exposed = progress < 0.84;
                const shrink = Math.max(
                    0,
                    1 - Phaser.Math.Clamp((progress - 0.78) / 0.22, 0, 1)
                );
                member.root.setScale(CREW_SCALE * shrink);
            } else {
                this.positionCrewEmerging(member, eased);
                member.exposed = progress > 0.16;
                member.root.setScale(CREW_SCALE * Phaser.Math.Clamp(progress / 0.22, 0, 1));
            }
            const swing = Math.sin(this.transitionElapsed * 12 + order * 1.4) * 0.68;
            member.upperBody.setRotation(-0.14, 0, 0);
            member.leftArm.setRotation(1.25 + swing, 0, 0);
            member.rightArm.setRotation(1.25 - swing, 0, 0);
            member.leftLeg.setRotation(-swing, 0, 0);
            member.rightLeg.setRotation(swing, 0, 0);
        }

        const totalDuration =
            Math.max(0, activeCount - 1) * this.transitionStagger +
            this.transitionDuration;
        if (allComplete || this.transitionElapsed >= totalDuration) {
            if (retracting) {
                this.state = 'STOWED';
                for (let i = 0; i < this.members.length; i++) {
                    const member = this.members[i];
                    member.exposed = false;
                    member.root.visible = false;
                    member.root.setScale(CREW_SCALE);
                }
            } else {
                this.state = 'MANNED';
                this.setCrewStations();
            }
        }
    }

    public setCrewStations(): void {
        const onSurface = this.host.getDepthState() === 'SURFACE';
        for (let i = 0; i < this.members.length; i++) {
            const member = this.members[i];
            if (!member.active) {
                member.exposed = false;
                member.root.visible = false;
                continue;
            }
            member.exposed = onSurface;
            member.root.visible = true;
            member.root.setScale(CREW_SCALE);
            this.resetMemberLimbs(member);
            this.positionAtStation(member);
        }
    }

    private createCrewMembers(): void {
        this.gunnerPointerMember = this.createCrewMember(
            'gunner_pointer',
            'gunner',
            0,
            [-0.78, GUN_MOUNT_Y, 0.18],
            -0.58
        );
        this.members.push(
            this.createCrewMember('lookout_port', 'lookout', 0, [-0.55, 4.32, -0.45], 0.35),
            this.createCrewMember('lookout_starboard', 'lookout', 1, [0.55, 4.32, 0.35], -2.35),
            this.gunnerPointerMember,
            this.createCrewMember(
                'gunner_loader',
                'gunner',
                1,
                [0.32, GUN_MOUNT_Y, 1.08],
                0.22
            ),
            this.createCrewMember('flak_gunner', 'flak', 0, [-0.88, 3.22, 5.48], 0.18),
            this.createCrewMember('flak_loader', 'flak', 1, [0.96, 3.22, 6.62], -0.12)
        );
    }

    private createCrewMember(
        id: CrewStationId,
        role: CrewRole,
        index: number,
        station: [number, number, number],
        stationYaw: number
    ): CrewMember {
        const [stationX, stationY, stationZ] = station;
        const rig = buildDeckCrewRig(id, role, index, 230, true);
        rig.root.setPosition(stationX, stationY, stationZ);
        this.host.hullTiltNode.add(rig.root);
        return {
            id,
            role,
            active: true,
            exposed: true,
            index,
            stationX,
            stationY,
            stationZ,
            stationYaw,
            startX: stationX,
            startY: stationY,
            startZ: stationZ,
            root: rig.root,
            upperBody: rig.upperBody,
            leftArm: rig.leftArm,
            rightArm: rig.rightArm,
            leftLeg: rig.leftLeg,
            rightLeg: rig.rightLeg,
            shellProp: rig.shellProp
        };
    }

    private updateMannedCrewAnimations(dt: number): void {
        const onSurface = this.host.getDepthState() === 'SURFACE';
        const activeGunners = this.getActiveCount('gunner');
        if (this.host.isDeckGunReloading() && onSurface && activeGunners > 0) {
            const reloadRate = activeGunners >= 2 ? 1 : 0.5;
            const cooldown = Math.max(0, this.host.getDeckGunCooldown() - reloadRate * dt);
            this.host.setDeckGunCooldown(cooldown);
            if (cooldown <= 0) {
                this.host.setDeckGunReloading(false);
                this.host.onDeckGunReloaded();
            }
        }
        this.pointerCrankBlend = moveTowards(
            this.pointerCrankBlend,
            this.host.isGunSlewing() ? 1 : 0,
            7.5 * dt
        );
        const reloadDuration =
            activeGunners === 1
                ? BALANCE_CONFIG.submarine.deckGun88.reloadSec * 2
                : BALANCE_CONFIG.submarine.deckGun88.reloadSec;
        const reloadProgress = this.host.isDeckGunReloading()
            ? Phaser.Math.Clamp(
                  1 - this.host.getDeckGunCooldown() / reloadDuration,
                  0,
                  1
              )
            : 1;

        for (let i = 0; i < this.members.length; i++) {
            const member = this.members[i];
            if (!member.active) {
                member.exposed = false;
                member.root.visible = false;
                continue;
            }
            member.exposed = onSurface;
            member.root.visible = true;
            member.root.setScale(CREW_SCALE);
            if (member.role === 'lookout') {
                this.positionAtStation(member);
                const scan = Math.sin(this.animationTime * 0.8 + member.index * 2.2) * 0.26;
                member.upperBody.setRotation(-0.04, scan, 0);
                member.leftArm.setRotation(2.15, 0, 0);
                member.rightArm.setRotation(2.15, 0, 0);
                continue;
            }
            if (member.role === 'flak') {
                this.positionAtStation(member);
                if (member.id === 'flak_gunner') {
                    const elev = this.host.getFlakElevationRad();
                    const firing = this.host.isFlakFiring();
                    const recoil = firing ? Math.sin(this.animationTime * 48) * 0.08 : 0;
                    const watch = Math.sin(this.animationTime * 1.15) * 0.045;
                    const elevTilt = Phaser.Math.Clamp((elev - 0.35) * 0.35, -0.18, 0.28);
                    member.upperBody.setRotation(-0.08 - elevTilt + watch + recoil, watch, 0);
                    member.leftArm.setRotation(1.42 + elevTilt + watch - recoil, 0, -0.08);
                    member.rightArm.setRotation(1.42 + elevTilt - watch - recoil, 0, 0.08);
                    member.root.rotationY = member.stationYaw;
                } else {
                    member.root.rotationY = member.stationYaw;
                    this.animateFlakLoader(member, this.host.getFlakReloadProgress());
                }
                continue;
            }
            if (member.id === 'gunner_pointer') {
                this.positionAtStation(member);
                const blend = this.pointerCrankBlend;
                const phase = this.host.getGunCrankPhase();
                const sin = Math.sin(phase);
                const cos = Math.cos(phase);
                member.upperBody.setRotation(
                    -0.16 - blend * (0.09 + 0.11 * cos),
                    blend * 0.13 * sin,
                    blend * 0.08 * cos
                );
                member.leftArm.setRotation(1.48 + blend * 0.48 * sin, 0, -0.1 + blend * 0.15 * cos);
                member.rightArm.setRotation(1.48 + blend * 0.48 * cos, 0, 0.1 - blend * 0.15 * sin);
                continue;
            }
            this.animateLoader(member, reloadProgress);
        }
    }

    private animateLoader(member: CrewMember, progress: number): void {
        let lunge = 0;
        if (this.host.isDeckGunReloading() && progress < 1) {
            if (progress < 0.28) {
                const t = smoothstep01(progress / 0.28);
                member.upperBody.setRotation(lerp(-0.1, -0.84, t), lerp(0, -0.38, t), 0);
                member.leftArm.setRotation(lerp(1.32, 1.5, t), 0, 0.12 * t);
                member.rightArm.setRotation(lerp(1.32, 1.56, t), 0, -0.12 * t);
                if (member.shellProp) {
                    member.shellProp.visible = progress >= 0.17;
                    member.shellProp.setPosition(0.06, 0.3, -0.44);
                }
            } else if (progress < 0.56) {
                const t = smoothstep01((progress - 0.28) / 0.28);
                member.upperBody.setRotation(lerp(-0.84, -0.16, t), lerp(-0.38, 0.06, t), 0);
                member.leftArm.setRotation(lerp(1.5, 1.64, t), 0, lerp(0.12, 0.24, t));
                member.rightArm.setRotation(lerp(1.56, 1.54, t), 0, lerp(-0.12, -0.24, t));
                if (member.shellProp) {
                    member.shellProp.visible = true;
                    member.shellProp.setPosition(lerp(0.06, -0.02, t), lerp(0.3, 0.53, t), lerp(-0.44, -0.52, t));
                }
            } else if (progress < 0.82) {
                const t = smoothstep01((progress - 0.56) / 0.26);
                lunge = 0.22 * Math.sin(t * Math.PI * 0.5);
                member.upperBody.setRotation(lerp(-0.16, -0.5, t), 0.06 * (1 - t), 0);
                member.leftArm.setRotation(lerp(1.64, 1.92, t), 0, 0.22 * (1 - t * 0.4));
                member.rightArm.setRotation(lerp(1.54, 1.98, t), 0, -0.22 * (1 - t * 0.4));
                if (member.shellProp) {
                    member.shellProp.visible = progress < 0.79;
                    member.shellProp.setPosition(-0.03, 0.54, lerp(-0.52, -0.96, t));
                }
            } else {
                const t = smoothstep01((progress - 0.82) / 0.18);
                lunge = 0.22 * (1 - t);
                member.upperBody.setRotation(lerp(-0.5, -0.1, t), 0, 0);
                member.leftArm.setRotation(lerp(1.92, 1.32, t), 0, 0.12 * (1 - t));
                member.rightArm.setRotation(lerp(1.98, 1.32, t), 0, -0.12 * (1 - t));
                if (member.shellProp) member.shellProp.visible = false;
            }
        } else {
            member.upperBody.setRotation(-0.1, 0, 0);
            member.leftArm.setRotation(1.32, 0, 0);
            member.rightArm.setRotation(1.32, 0, 0);
            if (member.shellProp) member.shellProp.visible = false;
        }
        const pos = this.setGunnerStationPosition(member, lunge, this.stationPosition);
        member.root.setPosition(pos.x, pos.y, pos.z);
        member.root.rotationY = this.host.gunGroup.rotationY + member.stationYaw;
    }

    private animateFlakLoader(member: CrewMember, progress: number): void {
        if (this.host.isFlakReloading() && progress < 1) {
            const lift = smoothstep01(Phaser.Math.Clamp(progress / 0.78, 0, 1));
            const seat = smoothstep01(Phaser.Math.Clamp((progress - 0.62) / 0.38, 0, 1));
            member.upperBody.setRotation(lerp(-0.08, -0.54, lift) * (1 - seat), 0.05, 0);
            member.leftArm.setRotation(lerp(1.42, 1.94, lift) * (1 - seat) + 1.42 * seat, 0, 0.16);
            member.rightArm.setRotation(lerp(1.42, 1.9, lift) * (1 - seat) + 1.42 * seat, 0, -0.16);
            if (member.shellProp) {
                member.shellProp.visible = progress < 0.78;
                member.shellProp.setPosition(0, lerp(0.34, 0.68, lift), lerp(-0.34, -0.78, lift));
            }
        } else {
            member.upperBody.setRotation(-0.08, 0, 0);
            member.leftArm.setRotation(1.42, 0, -0.08);
            member.rightArm.setRotation(1.42, 0, 0.08);
            if (member.shellProp) member.shellProp.visible = false;
        }
        member.root.rotationY = member.stationYaw;
    }

    private positionCrewEntering(member: CrewMember, t: number): void {
        const hatchZ = -0.3;
        if (member.role === 'lookout') {
            if (t < 0.56) {
                const step = t / 0.56;
                member.root.setPosition(
                    lerp(member.startX, 0, step),
                    lerp(member.startY, 4.34, step),
                    lerp(member.startZ, hatchZ, step)
                );
                member.root.rotationY = Math.atan2(member.startX, member.startZ - hatchZ);
            } else {
                member.root.setPosition(0, lerp(4.34, 3.35, (t - 0.56) / 0.44), hatchZ);
            }
            return;
        }
        if (member.role === 'flak') {
            if (t < 0.48) {
                const step = t / 0.48;
                member.root.setPosition(lerp(member.startX, 0, step), lerp(member.startY, 3.35, step), lerp(member.startZ, hatchZ, step));
            } else if (t < 0.82) {
                const climb = (t - 0.48) / 0.34;
                member.root.setPosition(0, lerp(3.35, 4.5, climb), hatchZ);
            } else {
                member.root.setPosition(0, lerp(4.5, 3.35, (t - 0.82) / 0.18), hatchZ);
            }
            return;
        }
        const ladderZ = -4.45;
        if (t < 0.46) {
            const run = t / 0.46;
            member.root.setPosition(lerp(member.startX, 0, run), lerp(member.startY, 1.56, run), lerp(member.startZ, ladderZ, run));
        } else if (t < 0.82) {
            const climb = (t - 0.46) / 0.36;
            member.root.setPosition(0, lerp(1.56, 4.5, climb) + Math.sin(climb * Math.PI) * 0.42, lerp(ladderZ, hatchZ, climb));
        } else {
            member.root.setPosition(0, lerp(4.5, 3.35, (t - 0.82) / 0.18), hatchZ);
        }
        member.root.rotationY = Math.PI;
    }

    private positionCrewEmerging(member: CrewMember, t: number): void {
        const hatchZ = -0.3;
        const station = this.setStationPosition(member, this.stationPosition);
        if (member.role === 'lookout') {
            if (t < 0.42) {
                member.root.setPosition(0, lerp(3.35, 4.34, t / 0.42), hatchZ);
            } else {
                const step = (t - 0.42) / 0.58;
                member.root.setPosition(lerp(0, station.x, step), lerp(4.34, station.y, step), lerp(hatchZ, station.z, step));
            }
            member.root.rotationY = member.stationYaw;
            return;
        }
        if (member.role === 'flak') {
            if (t < 0.48) {
                const step = t / 0.48;
                member.root.setPosition(0, lerp(3.35, 4.5, step), hatchZ);
            } else if (t < 0.82) {
                const step = (t - 0.48) / 0.34;
                member.root.setPosition(lerp(0, station.x, step), lerp(4.5, station.y, step), lerp(hatchZ, station.z, step));
            } else {
                const step = (t - 0.82) / 0.18;
                member.root.setPosition(lerp(station.x, station.x, step), station.y, lerp(station.z, station.z, step));
            }
            member.root.rotationY = member.stationYaw;
            return;
        }
        const ladderZ = -4.45;
        if (t < 0.22) {
            member.root.setPosition(0, lerp(3.35, 4.5, t / 0.22), hatchZ);
            member.root.rotationY = 0;
        } else if (t < 0.56) {
            const climb = (t - 0.22) / 0.34;
            member.root.setPosition(0, lerp(4.5, 1.56, climb) + Math.sin(climb * Math.PI) * 0.38, lerp(hatchZ, ladderZ, climb));
            member.root.rotationY = 0;
        } else {
            const run = (t - 0.56) / 0.44;
            member.root.setPosition(lerp(0, station.x, run), lerp(1.56, station.y, run), lerp(ladderZ, station.z, run));
            member.root.rotationY = Phaser.Math.Angle.RotateTo(0, this.host.gunGroup.rotationY + member.stationYaw, run * Math.PI);
        }
    }

    private positionAtStation(member: CrewMember): void {
        const position = this.setStationPosition(member, this.stationPosition);
        member.root.setPosition(position.x, position.y, position.z);
        if (member.role === 'gunner') {
            member.root.rotationY = this.host.gunGroup.rotationY + member.stationYaw;
            member.upperBody.rotationX = -0.12;
            member.leftArm.rotationX = 1.38;
            member.rightArm.rotationX = 1.38;
        } else {
            member.root.rotationY = member.stationYaw;
            member.leftArm.rotationX = 2.15;
            member.rightArm.rotationX = 2.15;
        }
    }

    private updateFlakStationTarget(member: CrewMember): void {
        const az = this.host.getFlakAzimuthRad();
        const dirX = Math.sin(az);
        const dirZ = -Math.cos(az);
        const rightX = Math.cos(az);
        const rightZ = Math.sin(az);

        if (member.id === 'flak_gunner') {
            const behind = 0.88;
            const side = -0.06;
            member.stationX = Phaser.Math.Clamp(
                FLAK_MOUNT_X - dirX * behind + rightX * side,
                -FLAK_MAX_ABS_X,
                FLAK_MAX_ABS_X
            );
            member.stationY = FLAK_DECK_Y;
            member.stationZ = Phaser.Math.Clamp(
                FLAK_MOUNT_Z - dirZ * behind + rightZ * side,
                FLAK_MIN_Z,
                FLAK_MAX_Z
            );
            member.stationYaw = -az;
        } else {
            const behind = 0.35;
            const side = 0.82;
            const x = Phaser.Math.Clamp(
                FLAK_MOUNT_X - dirX * behind + rightX * side,
                -FLAK_MAX_ABS_X,
                FLAK_MAX_ABS_X
            );
            const z = Phaser.Math.Clamp(
                FLAK_MOUNT_Z - dirZ * behind + rightZ * side,
                FLAK_MIN_Z,
                FLAK_MAX_Z
            );
            member.stationX = x;
            member.stationY = FLAK_DECK_Y;
            member.stationZ = z;
            member.stationYaw = -Math.atan2(FLAK_MOUNT_X - x, -(FLAK_MOUNT_Z - z));
        }
    }

    private setStationPosition(
        member: CrewMember,
        out: { x: number; y: number; z: number }
    ): { x: number; y: number; z: number } {
        if (member.role === 'flak') {
            this.updateFlakStationTarget(member);
        }
        if (member.role !== 'gunner') {
            out.x = member.stationX;
            out.y = member.stationY;
            out.z = member.stationZ;
            return out;
        }
        return this.setGunnerStationPosition(member, 0, out);
    }

    private setGunnerStationPosition(
        member: CrewMember,
        forwardOffset: number,
        out: { x: number; y: number; z: number }
    ): { x: number; y: number; z: number } {
        const angle = this.host.gunGroup.rotationY;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const localZ = member.stationZ - forwardOffset;
        const rawX = this.host.gunGroup.x + cos * member.stationX + sin * localZ;
        const rawZ = this.host.gunGroup.z - sin * member.stationX + cos * localZ;
        const z = Phaser.Math.Clamp(rawZ, -13.1, -8.3);
        const halfWidth = 1.55 + ((z + 15) / 15) * 0.2;
        const usableHalfWidth = Math.max(0.84, halfWidth - 0.44);
        const x = Phaser.Math.Clamp(rawX, -usableHalfWidth, usableHalfWidth);
        const dz = z - GUN_MOUNT_Z;
        const minClearance = 0.62;
        if (x * x + dz * dz < minClearance * minClearance) {
            const minAbsDz = Math.sqrt(Math.max(0.01, minClearance * minClearance - x * x));
            out.x = x;
            out.y = member.stationY;
            out.z = Phaser.Math.Clamp(GUN_MOUNT_Z + (dz >= 0 ? 1 : -1) * minAbsDz, -13.1, -8.3);
            return out;
        }
        out.x = x;
        out.y = member.stationY;
        out.z = z;
        return out;
    }

    private resetMemberLimbs(member: CrewMember): void {
        member.upperBody.setRotation(0, 0, 0);
        member.leftArm.setRotation(0, 0, 0);
        member.rightArm.setRotation(0, 0, 0);
        member.leftLeg.setRotation(0, 0, 0);
        member.rightLeg.setRotation(0, 0, 0);
        if (member.shellProp) member.shellProp.visible = false;
    }

    private countActive(): number {
        let count = 0;
        for (let i = 0; i < this.members.length; i++) {
            if (this.members[i].active) count++;
        }
        return count;
    }

    private getActiveInTransitionOrder(order: number, forward: boolean): CrewMember {
        let activeIndex = 0;
        for (
            let i = forward ? 0 : this.members.length - 1;
            forward ? i < this.members.length : i >= 0;
            i += forward ? 1 : -1
        ) {
            const member = this.members[i];
            if (!member.active) continue;
            if (activeIndex++ === order) return member;
        }
        return this.members[0];
    }

    private getMember(id: CrewStationId): CrewMember | undefined {
        for (let i = 0; i < this.members.length; i++) {
            if (this.members[i].id === id) return this.members[i];
        }
        return undefined;
    }
}

function moveTowards(current: number, target: number, maxStep: number): number {
    const diff = target - current;
    return Math.abs(diff) <= maxStep ? target : current + Math.sign(diff) * maxStep;
}

function lerp(from: number, to: number, t: number): number {
    return from + (to - from) * t;
}

function smoothstep01(value: number): number {
    const t = Phaser.Math.Clamp(value, 0, 1);
    return t * t * (3 - 2 * t);
}
