import Phaser from 'phaser';
import type {
    CatalinaAlertStatus,
    DeckGunStatus,
    FlakGunStatus,
    GunnerCameraMode,
    ReticleTarget,
    ScreenProjection
} from '../GameTypes';

interface GunnerOverlayCallbacks {
    onEnter: () => void;
    onEnterFlak: () => void;
    onFire: () => void;
    onFlakTrigger: (held: boolean) => void;
    onCrashDive: () => void;
    onReturnToOrbit: () => void;
}

export class GunnerOverlay extends Phaser.GameObjects.Container {
    private readonly blocker: Phaser.GameObjects.Rectangle;
    private readonly graphic: Phaser.GameObjects.Graphics;
    private readonly readout: Phaser.GameObjects.Text;
    private readonly reticleReadout: Phaser.GameObjects.Text;
    private readonly reticleTargetMarker: Phaser.GameObjects.Arc;
    private readonly readoutBackground: Phaser.GameObjects.Rectangle;
    private readonly entryLabel: Phaser.GameObjects.Text;
    private readonly flakEntryLabel: Phaser.GameObjects.Text;
    private readonly fireLabel: Phaser.GameObjects.Text;
    private readonly flakFireLabel: Phaser.GameObjects.Text;
    private readonly crashLabel: Phaser.GameObjects.Text;
    private readonly orbitLabel: Phaser.GameObjects.Text;
    private readonly entryHit: Phaser.GameObjects.Rectangle;
    private readonly flakEntryHit: Phaser.GameObjects.Rectangle;
    private readonly fireHit: Phaser.GameObjects.Rectangle;
    private readonly flakFireHit: Phaser.GameObjects.Rectangle;
    private readonly crashHit: Phaser.GameObjects.Rectangle;
    private readonly orbitHit: Phaser.GameObjects.Rectangle;
    private readonly callbacks: GunnerOverlayCallbacks;
    private screenWidth = 0;
    private screenHeight = 0;
    private blend = 0;
    private mode: GunnerCameraMode = 'ORBIT_3P';
    private canEnter = false;
    private canEnterFlak = false;
    private gunStatus?: DeckGunStatus;
    private flakStatus?: FlakGunStatus;
    private reticleTarget: ReticleTarget | null = null;
    private catalinaStatus?: CatalinaAlertStatus;
    private catalinaScreen?: ScreenProjection;
    private activeLookoutCount = 0;
    private lastReticleKind: ReticleTarget['kind'] | null = null;
    private lastReticleDistance = Number.NaN;
    private lastReticleHasDistance = false;
    private lastReadoutAzimuth = Number.NaN;
    private lastReadoutRange = Number.NaN;
    private lastReadoutHasTarget: boolean | undefined;
    private lastReadoutHasDistance: boolean | undefined;
    private lastReadoutCalibrated: boolean | undefined;
    private lastFireAmmo = Number.NaN;
    private lastFireCanFire: boolean | undefined;
    private lastFireReloadSeconds = Number.NaN;
    private lastFlakAmmo = Number.NaN;
    private lastFlakMagazine = Number.NaN;
    private lastFlakReloading: boolean | undefined;
    private lastFlakBlocked: boolean | undefined;
    private lastFlakTargetLabel = '';
    private lastFlakReadoutLabel = '';
    private labelUpdateTimer = 0;
    private lastPillWidth = Number.NaN;
    private lastPillHeight = Number.NaN;
    private lastPillCenterX = Number.NaN;
    private lastPillCenterY = Number.NaN;
    private lastPillHasTarget: boolean | undefined;
    private entryPressed = false;
    private flakEntryPressed = false;
    private firePressed = false;
    private flakFirePressed = false;
    private flakFirePointerId: number | null = null;
    private crashPressed = false;
    private orbitPressed = false;

    constructor(scene: Phaser.Scene, callbacks: GunnerOverlayCallbacks) {
        super(scene, 0, 0);
        scene.add.existing(this);
        this.setDepth(1890);
        this.callbacks = callbacks;

        this.blocker = scene.add
            .rectangle(0, 0, scene.scale.width, scene.scale.height, 0x000000, 0)
            .setInteractive(
                new Phaser.Geom.Rectangle(0, 0, scene.scale.width, scene.scale.height),
                Phaser.Geom.Rectangle.Contains
            );
        this.graphic = scene.add.graphics();
        this.readout = scene.add
            .text(0, 0, '', {
                fontFamily: 'monospace',
                fontSize: '11px',
                fontStyle: 'bold',
                color: '#d8e8f4',
                align: 'center'
            })
            .setOrigin(0.5);
        this.reticleReadout = scene.add
            .text(0, 0, '', {
                fontFamily: 'monospace',
                fontSize: '8px',
                fontStyle: 'bold',
                color: '#ffe08a'
            })
            .setOrigin(0.5)
            .setVisible(false);
        this.reticleTargetMarker = scene.add
            .circle(0, 0, 3, 0xffdf83, 0.95)
            .setVisible(false);
        this.readoutBackground = scene.add
            .rectangle(0, 0, 1, 16, 0x071018, 0.78)
            .setRounded(3)
            .setStrokeStyle(1, 0x718493, 0.72)
            .setVisible(false);
        this.entryLabel = scene.add
            .text(0, 0, '◎\n88mm', {
                fontFamily: 'monospace',
                fontSize: '10px',
                fontStyle: 'bold',
                color: '#bcd0e0',
                align: 'center'
            })
            .setOrigin(0.5);
        this.flakEntryLabel = scene.add
            .text(0, 0, '◎\n20mm', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#bcd0e0',
                align: 'center'
            })
            .setOrigin(0.5);
        this.fireLabel = scene.add
            .text(0, 0, 'FIRE 88MM', {
                fontFamily: 'monospace',
                fontSize: '14px',
                fontStyle: 'bold',
                color: '#ffe49e',
                align: 'center'
            })
            .setOrigin(0.5);
        this.flakFireLabel = scene.add
            .text(0, 0, 'BURST 20MM', {
                fontFamily: 'monospace',
                fontSize: '12px',
                fontStyle: 'bold',
                color: '#ffe49e',
                align: 'center'
            })
            .setOrigin(0.5);
        this.crashLabel = scene.add
            .text(0, 0, 'CRASH DIVE', {
                fontFamily: 'monospace',
                fontSize: '11px',
                fontStyle: 'bold',
                color: '#ff9b8e',
                align: 'center'
            })
            .setOrigin(0.5);
        this.orbitLabel = scene.add
            .text(0, 0, '3RD CAM', {
                fontFamily: 'monospace',
                fontSize: '10px',
                fontStyle: 'bold',
                color: '#7fe4ff',
                align: 'center'
            })
            .setOrigin(0.5);

        this.entryHit = this.createHitArea(scene, this.callbacks.onEnter, () => {
            this.entryPressed = true;
        }, () => this.entryPressed, () => {
            this.entryPressed = false;
        });
        this.flakEntryHit = this.createHitArea(scene, this.callbacks.onEnterFlak, () => {
            this.flakEntryPressed = true;
        }, () => this.flakEntryPressed, () => {
            this.flakEntryPressed = false;
        });
        this.fireHit = this.createHitArea(scene, this.callbacks.onFire, () => {
            this.firePressed = true;
        }, () => this.firePressed, () => {
            this.firePressed = false;
        });
        this.flakFireHit = scene.add.rectangle(0, 0, 1, 1, 0xffffff, 0).setInteractive();
        this.flakFireHit.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN,
            (
                pointer: Phaser.Input.Pointer,
                _x: number,
                _y: number,
                event: Phaser.Types.Input.EventData
            ) => {
                event.stopPropagation();
                if (this.flakFirePointerId !== null) return;
                this.flakFirePointerId = pointer.id;
                this.flakFirePressed = true;
                this.callbacks.onFlakTrigger(true);
            }
        );
        scene.input.on(Phaser.Input.Events.POINTER_UP, this.releaseFlakTrigger, this);
        scene.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.releaseFlakTrigger, this);
        this.crashHit = this.createHitArea(scene, this.callbacks.onCrashDive, () => {
            this.crashPressed = true;
        }, () => this.crashPressed, () => {
            this.crashPressed = false;
        });
        this.orbitHit = this.createHitArea(scene, this.callbacks.onReturnToOrbit, () => {
            this.orbitPressed = true;
        }, () => this.orbitPressed, () => {
            this.orbitPressed = false;
        });

        this.blocker.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, this.stopPointerEvent);
        this.blocker.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, this.stopPointerEvent);
        this.blocker.on(Phaser.Input.Events.GAMEOBJECT_POINTER_WHEEL, this.stopWheelEvent);
        this.add([
            this.blocker,
            this.graphic,
            this.readoutBackground,
            this.reticleTargetMarker,
            this.readout,
            this.reticleReadout,
            this.entryLabel,
            this.flakEntryLabel,
            this.fireLabel,
            this.flakFireLabel,
            this.crashLabel,
            this.orbitLabel,
            this.entryHit,
            this.flakEntryHit,
            this.fireHit,
            this.flakFireHit,
            this.crashHit,
            this.orbitHit
        ]);
        scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
    }

    public override destroy(fromScene?: boolean): void {
        this.scene?.input.off(Phaser.Input.Events.POINTER_UP, this.releaseFlakTrigger, this);
        this.scene?.input.off(
            Phaser.Input.Events.POINTER_UP_OUTSIDE,
            this.releaseFlakTrigger,
            this
        );
        this.scene?.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
        super.destroy(fromScene);
    }

    public layout(
        width: number,
        height: number,
        stationCenterX: number,
        stationCenterY: number,
        stationButtonWidth: number,
        stationButtonHeight: number,
        stationGap: number
    ): void {
        this.screenWidth = width;
        this.screenHeight = height;
        this.setHitArea(this.blocker, width, height, width / 2, height / 2);
        const stationOffset = (stationButtonWidth + stationGap) * 0.5;
        const leftStationX = stationCenterX - stationOffset;
        const rightStationX = stationCenterX + stationOffset;
        this.setHitArea(
            this.entryHit,
            stationButtonWidth,
            stationButtonHeight,
            leftStationX,
            stationCenterY
        );
        this.entryLabel.setPosition(leftStationX, stationCenterY);
        this.setHitArea(
            this.flakEntryHit,
            stationButtonWidth,
            stationButtonHeight,
            rightStationX,
            stationCenterY
        );
        this.flakEntryLabel.setPosition(rightStationX, stationCenterY);
        this.setHitArea(this.fireHit, 190, 64, 112, height - 45);
        this.fireLabel.setPosition(112, height - 48);
        this.setHitArea(this.flakFireHit, 190, 64, 112, height - 45);
        this.flakFireLabel.setPosition(112, height - 48);
        this.setHitArea(this.crashHit, 108, 52, 72, height - 121);
        this.crashLabel.setPosition(72, height - 121);
        this.setHitArea(this.orbitHit, 112, 52, 192, height - 121);
        this.orbitLabel.setPosition(192, height - 121);
        this.layoutReadoutPill();
        this.redraw();
    }

    public update(
        mode: GunnerCameraMode,
        blend: number,
        canEnter: boolean,
        canEnterFlak: boolean,
        gunStatus: DeckGunStatus,
        flakStatus: FlakGunStatus,
        reticleTarget: ReticleTarget | null,
        catalinaStatus: CatalinaAlertStatus,
        catalinaScreen: ScreenProjection,
        activeLookoutCount: number,
        dt: number,
        displayMode: GunnerCameraMode = mode
    ): void {
        const modeChanged = this.mode !== displayMode;
        this.mode = displayMode;
        this.blend = Phaser.Math.Clamp(blend, 0, 1);
        this.canEnter = canEnter;
        this.canEnterFlak = canEnterFlak;
        this.gunStatus = gunStatus;
        this.flakStatus = flakStatus;
        this.reticleTarget = reticleTarget;
        this.catalinaStatus = catalinaStatus;
        this.catalinaScreen = catalinaScreen;
        this.activeLookoutCount = activeLookoutCount;
        if (modeChanged) {
            this.labelUpdateTimer = 0.1;
            this.refreshReadouts();
        }
        this.labelUpdateTimer += dt;
        if (this.labelUpdateTimer >= 0.1) {
            this.labelUpdateTimer %= 0.1;
            this.refreshReadouts();
        }

        const enteringOrInCamera = mode !== 'ORBIT_3P' || blend > 0.001;
        this.blocker.setVisible(enteringOrInCamera);
        this.entryHit.setVisible(!enteringOrInCamera);
        this.entryLabel.setVisible(!enteringOrInCamera);
        this.flakEntryHit.setVisible(!enteringOrInCamera);
        this.flakEntryLabel.setVisible(!enteringOrInCamera);
        const cameraControlsVisible = enteringOrInCamera && blend > 0.12;
        this.fireHit.setVisible(cameraControlsVisible && mode === 'GUNNER_88');
        this.fireLabel.setVisible(cameraControlsVisible && mode === 'GUNNER_88');
        this.flakFireHit.setVisible(cameraControlsVisible && mode === 'GUNNER_20');
        this.flakFireLabel.setVisible(cameraControlsVisible && mode === 'GUNNER_20');
        this.crashHit.setVisible(enteringOrInCamera && blend > 0.12);
        this.crashLabel.setVisible(enteringOrInCamera && blend > 0.12);
        this.orbitHit.setVisible(enteringOrInCamera && blend > 0.12);
        this.orbitLabel.setVisible(enteringOrInCamera && blend > 0.12);
        if (mode !== 'GUNNER_20' && this.flakFirePointerId !== null) {
            this.releaseFlakTriggerById(this.flakFirePointerId);
        }
        this.redraw();
    }

    private createHitArea(
        scene: Phaser.Scene,
        onActivate: () => void,
        onDown: () => void,
        isPressed: () => boolean,
        onUp: () => void
    ): Phaser.GameObjects.Rectangle {
        const hit = scene.add.rectangle(0, 0, 1, 1, 0xffffff, 0).setInteractive();
        hit.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN,
            (
                _pointer: Phaser.Input.Pointer,
                _x: number,
                _y: number,
                event: Phaser.Types.Input.EventData
            ) => {
                event.stopPropagation();
                onDown();
            }
        );
        hit.on(
            Phaser.Input.Events.GAMEOBJECT_POINTER_UP,
            (
                _pointer: Phaser.Input.Pointer,
                _x: number,
                _y: number,
                event: Phaser.Types.Input.EventData
            ) => {
                event.stopPropagation();
                const activate = isPressed();
                onUp();
                if (activate) {
                    onActivate();
                }
            }
        );
        hit.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
            onUp();
        });
        return hit;
    }

    private readonly releaseFlakTrigger = (pointer: Phaser.Input.Pointer): void => {
        if (pointer.id === this.flakFirePointerId) {
            this.releaseFlakTriggerById(pointer.id);
        }
    };

    private releaseFlakTriggerById(pointerId: number): void {
        if (this.flakFirePointerId !== pointerId) return;
        this.flakFirePointerId = null;
        this.flakFirePressed = false;
        this.callbacks.onFlakTrigger(false);
    }

    private setHitArea(
        hit: Phaser.GameObjects.Rectangle,
        width: number,
        height: number,
        x: number,
        y: number
    ): void {
        hit.setSize(width, height).setPosition(x, y);
        hit.setInteractive(
            new Phaser.Geom.Rectangle(0, 0, width, height),
            Phaser.Geom.Rectangle.Contains
        );
    }

    private readonly stopPointerEvent = (
        _pointer: Phaser.Input.Pointer,
        _x: number,
        _y: number,
        event: Phaser.Types.Input.EventData
    ): void => {
        event.stopPropagation();
    };

    private readonly stopWheelEvent = (
        _pointer: Phaser.Input.Pointer,
        _dx: number,
        _dy: number,
        _dz: number,
        event: Phaser.Types.Input.EventData
    ): void => {
        event.stopPropagation();
    };

    private scopeRadius(height: number): number {
        return Math.min(height * 0.36, this.screenWidth * 0.27, Math.max(0, height * 0.5 - 61));
    }

    private redraw(): void {
        const g = this.graphic;
        g.clear();
        const alpha = smoothstep(Phaser.Math.Clamp((this.blend - 0.55) / 0.45, 0, 1));
        this.reticleReadout.setAlpha(alpha);
        this.reticleTargetMarker.setAlpha(alpha);
        this.readoutBackground.setAlpha(alpha);
        if (alpha <= 0.001) {
            this.readout.setVisible(false);
            this.reticleReadout.setVisible(false);
            this.reticleTargetMarker.setVisible(false);
            this.readoutBackground.setVisible(false);
        }
        if (alpha > 0.001) {
            const cx = this.screenWidth / 2;
            const cy = this.screenHeight / 2;
            const radius = this.scopeRadius(this.screenHeight);
            g.setAlpha(alpha);
            if (this.mode === 'GUNNER_20') {
                this.drawFlakReticle(g, cx, cy, radius);
                this.reticleTargetMarker.setVisible(false);
                this.reticleReadout.setVisible(!!this.catalinaStatus?.inScene);
            } else {
                g.lineStyle(2, 0x0b141b, 0.72);
                g.strokeCircle(cx, cy, radius + 3);
                g.lineStyle(1.2, 0x85a4b5, 0.62);
                g.strokeCircle(cx, cy, radius);
                g.lineStyle(1, 0x9bb7c5, 0.46);
                g.lineBetween(cx - radius, cy, cx + radius, cy);
                g.lineBetween(cx, cy - radius, cx, cy + radius);

                for (let i = -4; i <= 4; i++) {
                    if (i === 0) continue;
                    const x = cx + (i * radius) / 5;
                    const tick = i % 2 === 0 ? 9 : 5;
                    g.lineStyle(1, 0xb6ccd6, 0.65);
                    g.lineBetween(x, cy - tick, x, cy + tick);
                    const y = cy + (i * radius) / 5;
                    g.lineBetween(cx - tick, y, cx + tick, y);
                }

                const actualOffsetDeg = this.gunStatus
                    ? Phaser.Math.Angle.WrapDegrees(
                          this.gunStatus.actualBearingDeg - this.gunStatus.desiredBearingDeg
                      )
                    : 0;
                const actualOffsetX = Phaser.Math.Clamp(
                    (Math.tan(Phaser.Math.DegToRad(actualOffsetDeg)) /
                        Math.tan(Phaser.Math.DegToRad(13))) *
                        radius *
                        0.5,
                    -radius * 0.7,
                    radius * 0.7
                );
                g.fillStyle(0x7fe4ff, 0.95);
                g.fillCircle(cx, cy, 3.2);
                g.lineStyle(1.5, 0x7fe4ff, 0.78);
                g.strokeCircle(cx, cy, 10);
                g.fillStyle(0xffb84d, 0.98);
                g.fillCircle(cx + actualOffsetX, cy, 3.8);

                const target = this.reticleTarget;
                if (target) {
                    const targetAngle = Phaser.Math.DegToRad(target.bearingDeg);
                    this.reticleTargetMarker
                        .setPosition(
                            cx + Math.sin(targetAngle) * (radius - 7),
                            cy - Math.cos(targetAngle) * (radius - 7)
                        )
                        .setVisible(true);
                    this.reticleReadout.setVisible(this.lastReticleKind !== null);
                } else {
                    this.reticleReadout.setVisible(false);
                    this.reticleTargetMarker.setVisible(false);
                }
            }
            this.readout.setVisible(true);
            this.readoutBackground.setVisible(true);
        }
        g.setAlpha(1);

        this.redrawButton(
            this.entryHit,
            this.entryLabel,
            this.canEnter,
            this.entryPressed,
            this.canEnter ? 0x0b2028 : 0x071018,
            this.canEnter ? 0x62b6d9 : 0x3b5060
        );
        this.redrawButton(
            this.flakEntryHit,
            this.flakEntryLabel,
            this.canEnterFlak,
            this.flakEntryPressed,
            this.canEnterFlak ? 0x0b2028 : 0x071018,
            this.canEnterFlak ? 0x62b6d9 : 0x3b5060
        );
        const status = this.gunStatus;
        const ready = !!status?.canFire;
        const aligned =
            !!status &&
            Math.abs(
                Phaser.Math.Angle.WrapDegrees(
                    status.actualBearingDeg - status.desiredBearingDeg
                )
            ) <= 3;
        this.redrawButton(
            this.fireHit,
            this.fireLabel,
            ready,
            this.firePressed,
            ready && aligned ? 0x3b3014 : ready ? 0x2a2111 : 0x071018,
            ready && aligned ? 0xffd26a : ready ? 0xe6b450 : 0x3b5060
        );
        const flak = this.flakStatus;
        const flakReady = !!flak?.canFire;
        const flakAligned =
            !!flak &&
            Math.abs(
                Phaser.Math.Angle.WrapDegrees(
                    flak.actualAzimuthDeg - flak.desiredAzimuthDeg
                )
            ) <= 3 &&
            Math.abs(flak.actualElevationDeg - flak.desiredElevationDeg) <= 2;
        this.redrawButton(
            this.flakFireHit,
            this.flakFireLabel,
            flakReady,
            this.flakFirePressed,
            flakReady && flakAligned ? 0x3b3014 : flakReady ? 0x2a2111 : 0x071018,
            flakReady && flakAligned ? 0xffd26a : flakReady ? 0xe6b450 : 0x3b5060
        );
        if (flak?.isReloading && this.flakFireHit.visible) {
            const progress = Phaser.Math.Clamp(flak.reloadProgress, 0, 1);
            const barWidth = (this.flakFireHit.width - 18) * progress;
            this.graphic.fillStyle(0x6dff9e, 0.9);
            this.graphic.fillRoundedRect(
                this.flakFireHit.x - this.flakFireHit.width * 0.5 + 9,
                this.flakFireHit.y + this.flakFireHit.height * 0.5 - 8,
                barWidth,
                2.5,
                1
            );
        }
        this.redrawButton(this.crashHit, this.crashLabel, true, this.crashPressed, 0x281113, 0xd8564c);
        this.redrawButton(this.orbitHit, this.orbitLabel, true, this.orbitPressed, 0x102230, 0x62b6d9);

        if (this.entryLabel.visible) {
            this.entryLabel.setAlpha(this.canEnter ? 1 : 0.42);
        }
        if (this.flakEntryLabel.visible) {
            this.flakEntryLabel.setAlpha(this.canEnterFlak ? 1 : 0.42);
        }
        const textAlpha = alpha;
        this.readout.setAlpha(textAlpha);
    }

    private refreshReadouts(): void {
        if (this.mode === 'GUNNER_20') {
            const cat = this.catalinaStatus;
            const inScene = !!cat?.inScene;
            let targetLabel = '';
            if (inScene && cat) {
                targetLabel = cat.suppressed
                    ? 'CATALINA • EVADING'
                    : this.activeLookoutCount >= 1
                      ? `TARGET: CATALINA ${Math.round(cat.distanceM)}m`
                      : 'TARGET: CATALINA ---m';
            }
            if (targetLabel !== this.lastFlakTargetLabel) {
                this.reticleReadout.setText(targetLabel);
                this.lastFlakTargetLabel = targetLabel;
            }
            this.reticleReadout.setColor(
                cat?.suppressed ? '#ffb84d' : '#ff8278'
            );

            const flak = this.flakStatus;
            if (flak) {
                const azimuth = Math.round(flak.desiredAzimuthDeg);
                const elevation = Math.round(flak.desiredElevationDeg);
                const azSign = azimuth > 0 ? '+' : '';
                const elSign = elevation > 0 ? '+' : '';
                let readoutLabel: string;
                if (flak.isBlockedByTower) {
                    readoutLabel = 'TOWER — LINE OF FIRE BLOCKED';
                } else if (inScene) {
                    const formattedRange =
                        this.activeLookoutCount === 0
                            ? '---m'
                            : flak.effectiveRangeM < 0
                              ? 'LOW'
                              : `${Math.round(flak.effectiveRangeM)}m`;
                    readoutLabel = `RNG: ${formattedRange} • MAG ${flak.magazineAmmo}/${flak.magazineSize} (${flak.ammoRemaining}) • AZ ${azSign}${azimuth}°`;
                } else {
                    readoutLabel = `MAG ${flak.magazineAmmo}/${flak.magazineSize} (${flak.ammoRemaining}) • ELV ${elSign}${elevation}° • AZ ${azSign}${azimuth}°`;
                }
                if (readoutLabel !== this.lastFlakReadoutLabel) {
                    this.readout.setText(readoutLabel);
                    this.lastFlakReadoutLabel = readoutLabel;
                }
                const flakCalibrated = this.isFlakCalibrated();
                this.readout.setColor(
                    flak.isBlockedByTower
                        ? '#ff7770'
                        : flakCalibrated
                          ? '#6dff9e'
                          : '#d8e8f4'
                );

                if (
                    flak.magazineAmmo !== this.lastFlakMagazine ||
                    flak.ammoRemaining !== this.lastFlakAmmo ||
                    flak.isReloading !== this.lastFlakReloading ||
                    flak.isBlockedByTower !== this.lastFlakBlocked
                ) {
                    const reloadSeconds = Math.max(1, Math.ceil(flak.reloadRemainingSec));
                    this.flakFireLabel.setText(
                        flak.ammoRemaining <= 0
                            ? '20MM · NO AMMO'
                            : flak.isReloading
                              ? `RELOADING... ${reloadSeconds}s`
                              : `BURST 20MM · ${flak.magazineAmmo}/${flak.magazineSize}`
                    );
                    this.lastFlakMagazine = flak.magazineAmmo;
                    this.lastFlakAmmo = flak.ammoRemaining;
                    this.lastFlakReloading = flak.isReloading;
                    this.lastFlakBlocked = flak.isBlockedByTower;
                }
            }
            this.layoutReadoutPill();
            return;
        }

        const target = this.reticleTarget;
        if (!target) {
            if (this.lastReticleKind !== null) {
                this.reticleReadout.setText('');
                this.lastReticleKind = null;
                this.lastReticleDistance = 0;
                this.lastReticleHasDistance = false;
            }
        } else {
            const labelHasDistance = this.activeLookoutCount >= 1;
            const displayedDistance = labelHasDistance
                ? Math.round(target.distanceMeters)
                : 0;
            const kindChanged = target.kind !== this.lastReticleKind;
            if (
                kindChanged ||
                displayedDistance !== this.lastReticleDistance ||
                labelHasDistance !== this.lastReticleHasDistance
            ) {
                const kindLabel =
                    target.kind === 'merchant'
                        ? 'MERCHANT'
                        : target.kind === 'corvette'
                          ? 'CORVETTE'
                          : 'CATALINA';
                this.reticleReadout.setText(
                    labelHasDistance
                        ? `TARGET: ${kindLabel} ${displayedDistance}m`
                        : `TARGET: ${kindLabel} ---m`
                );
                this.lastReticleKind = target.kind;
                this.lastReticleDistance = displayedDistance;
                this.lastReticleHasDistance = labelHasDistance;
            }
            if (kindChanged) {
                this.reticleReadout.setColor(
                    target.kind === 'merchant'
                        ? '#ffe08a'
                        : target.kind === 'corvette'
                          ? '#ff7770'
                          : '#9eeaff'
                );
            }
        }

        const status = this.gunStatus;
        if (status) {
            const azimuth = Math.round(status.actualBearingDeg);
            const range = Math.round(status.rangeM);
            const hasTarget = target !== null;
            const hasDistance = !hasTarget || this.activeLookoutCount >= 1;
            if (
                azimuth !== this.lastReadoutAzimuth ||
                range !== this.lastReadoutRange ||
                hasTarget !== this.lastReadoutHasTarget ||
                hasDistance !== this.lastReadoutHasDistance
            ) {
                const formattedAzimuth = azimuth > 0 ? `+${azimuth}` : `${azimuth}`;
                const formattedRange = hasDistance ? `${range}m` : '---m';
                this.readout.setText(
                    hasTarget
                        ? `RNG: ${formattedRange}  •  AZ ${formattedAzimuth}°`
                        : `RNG ${formattedRange}  •  AZ ${formattedAzimuth}°`
                );
                this.lastReadoutAzimuth = azimuth;
                this.lastReadoutRange = range;
                this.lastReadoutHasTarget = hasTarget;
                this.lastReadoutHasDistance = hasDistance;
            }
            const calibrated =
                target !== null &&
                this.activeLookoutCount >= 1 &&
                Math.abs(status.rangeM - target.distanceMeters) <= 25;
            if (calibrated !== this.lastReadoutCalibrated) {
                this.readout.setColor(calibrated ? '#6dff9e' : '#d8e8f4');
                this.lastReadoutCalibrated = calibrated;
            }
            const reloadSeconds = status.canFire || status.ammoRemaining <= 0
                ? 0
                : Math.max(1, Math.ceil(status.reloadRemainingSec));
            if (
                status.canFire !== this.lastFireCanFire ||
                status.ammoRemaining !== this.lastFireAmmo ||
                reloadSeconds !== this.lastFireReloadSeconds
            ) {
                this.fireLabel.setText(
                    status.canFire
                        ? `FIRE 88MM · ${status.ammoRemaining}`
                        : status.ammoRemaining <= 0
                          ? '88MM · NO AMMO'
                          : `RELOAD · ${reloadSeconds}s · ${status.ammoRemaining}`
                );
                this.lastFireCanFire = status.canFire;
                this.lastFireAmmo = status.ammoRemaining;
                this.lastFireReloadSeconds = reloadSeconds;
            }
        }
        this.layoutReadoutPill();
    }

    private layoutReadoutPill(): void {
        const hasTarget =
            this.mode === 'GUNNER_20'
                ? !!this.catalinaStatus?.inScene
                : this.reticleTarget !== null;
        const pillHeight = hasTarget ? 34 : 22;
        const contentWidth = Math.max(
            this.readout.width,
            hasTarget ? this.reticleReadout.width : 0
        );
        const pillWidth = Math.min(contentWidth + 20, Math.max(0, this.screenWidth - 24));
        const centerX = this.screenWidth * 0.5;
        const centerY =
            this.screenHeight * 0.5 +
            this.scopeRadius(this.screenHeight) +
            7 +
            pillHeight * 0.5;
        if (
            pillWidth !== this.lastPillWidth ||
            pillHeight !== this.lastPillHeight ||
            centerX !== this.lastPillCenterX ||
            centerY !== this.lastPillCenterY ||
            hasTarget !== this.lastPillHasTarget
        ) {
            this.readoutBackground
                .setSize(pillWidth, pillHeight)
                .setPosition(centerX, centerY);
            this.readout.setPosition(centerX, hasTarget ? centerY + 8 : centerY);
            this.reticleReadout.setPosition(centerX, centerY - 8);
            this.lastPillWidth = pillWidth;
            this.lastPillHeight = pillHeight;
            this.lastPillCenterX = centerX;
            this.lastPillCenterY = centerY;
            this.lastPillHasTarget = hasTarget;
        }
    }

    private isFlakCalibrated(): boolean {
        const cat = this.catalinaStatus;
        const flak = this.flakStatus;
        if (!cat?.inScene || !flak || flak.isBlockedByTower || this.activeLookoutCount < 1) {
            return false;
        }
        if (flak.effectiveRangeM <= 0 || !Number.isFinite(flak.targetRelativeBearingDeg)) {
            return false;
        }

        const rangeToleranceM = Math.max(45, cat.distanceM * 0.08);
        return (
            Math.abs(flak.effectiveRangeM - cat.distanceM) <= rangeToleranceM &&
            Math.abs(
                Phaser.Math.Angle.WrapDegrees(
                    flak.actualAzimuthDeg - flak.targetRelativeBearingDeg
                )
            ) <= 5
        );
    }

    private drawFlakReticle(
        g: Phaser.GameObjects.Graphics,
        cx: number,
        cy: number,
        radius: number
    ): void {
        g.lineStyle(1.3, 0x9bb7c5, 0.72);
        g.strokeCircle(cx, cy, radius * 0.94);
        g.lineStyle(1, 0x9bb7c5, 0.42);
        g.strokeCircle(cx, cy, radius * 0.59);

        const gap = radius * 0.12;
        const armEnd = radius * 0.36;
        g.lineStyle(1, 0xb6ccd6, 0.62);
        g.lineBetween(cx - armEnd, cy, cx - gap, cy);
        g.lineBetween(cx + gap, cy, cx + armEnd, cy);
        g.lineBetween(cx, cy - armEnd, cx, cy - gap);
        g.lineBetween(cx, cy + gap, cx, cy + armEnd);
        g.fillStyle(0x7fe4ff, 0.85);
        g.fillCircle(cx, cy, 2.2);
        g.lineStyle(1.4, this.isFlakCalibrated() ? 0x5cff8f : 0xffb84d, 0.95);
        g.strokeCircle(cx, cy, 7);

        const flak = this.flakStatus;
        const azOffsetDeg = flak
            ? Phaser.Math.Angle.WrapDegrees(flak.actualAzimuthDeg - flak.desiredAzimuthDeg)
            : 0;
        const elOffsetDeg = flak ? flak.desiredElevationDeg - flak.actualElevationDeg : 0;
        const tanScale = Math.tan(Phaser.Math.DegToRad(13));
        const actualOffsetX = Phaser.Math.Clamp(
            (Math.tan(Phaser.Math.DegToRad(azOffsetDeg)) / tanScale) * radius * 0.5,
            -radius * 0.7,
            radius * 0.7
        );
        const actualOffsetY = Phaser.Math.Clamp(
            (Math.tan(Phaser.Math.DegToRad(elOffsetDeg)) / tanScale) * radius * 0.5,
            -radius * 0.7,
            radius * 0.7
        );
        g.fillStyle(0xffb84d, 0.98);
        g.fillCircle(cx + actualOffsetX, cy + actualOffsetY, 3.5);

        this.drawCatalinaEdgeArrow(g, cx, cy, radius);
    }

    private drawCatalinaEdgeArrow(
        g: Phaser.GameObjects.Graphics,
        cx: number,
        cy: number,
        radius: number
    ): void {
        if (!this.catalinaStatus?.inScene || !this.catalinaScreen) return;
        const screen = this.catalinaScreen;
        if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y) || screen.x < -9000) {
            return;
        }
        const dx = screen.x - cx;
        const dy = screen.y - cy;
        const distance = Math.hypot(dx, dy);
        if (screen.visible && distance <= radius * 0.78) return;
        if (distance < 1) return;

        const ux = dx / distance;
        const uy = dy / distance;
        const px = -uy;
        const py = ux;
        const tipX = cx + ux * radius * 0.86;
        const tipY = cy + uy * radius * 0.86;
        const baseX = tipX - ux * 12;
        const baseY = tipY - uy * 12;
        const color = this.catalinaStatus.suppressed ? 0xffb84d : 0xff5148;
        g.fillStyle(color, 0.96);
        g.beginPath();
        g.moveTo(tipX, tipY);
        g.lineTo(baseX + px * 6, baseY + py * 6);
        g.lineTo(baseX - px * 6, baseY - py * 6);
        g.closePath();
        g.fillPath();
    }

    private redrawButton(
        hit: Phaser.GameObjects.Rectangle,
        label: Phaser.GameObjects.Text,
        enabled: boolean,
        pressed: boolean,
        fill: number,
        stroke: number
    ): void {
        if (!hit.visible) {
            return;
        }
        const x = hit.x;
        const y = hit.y;
        const w = hit.width;
        const h = hit.height;
        const g = this.graphic;
        g.fillStyle(pressed ? stroke : fill, enabled ? 0.82 : 0.45);
        g.lineStyle(1.4, stroke, enabled ? 0.9 : 0.42);
        g.fillRoundedRect(x - w / 2, y - h / 2, w, h, 8);
        g.strokeRoundedRect(x - w / 2, y - h / 2, w, h, 8);
        label.setAlpha(hit.visible && enabled ? 1 : hit.visible ? 0.48 : 0);
    }
}

function smoothstep(value: number): number {
    return value * value * (3 - 2 * value);
}
