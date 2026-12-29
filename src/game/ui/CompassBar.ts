import Phaser from 'phaser';
import { BALANCE_CONFIG } from '../config/balanceConfig';
import type { CompassMarker, DepthState } from '../GameTypes';

interface CardinalPoint {
    deg: number;
    label: string;
    major: boolean;
}

const CARDINALS: CardinalPoint[] = [
    { deg: 0, label: 'N', major: true },
    { deg: 45, label: 'NE', major: false },
    { deg: 90, label: 'E', major: true },
    { deg: 135, label: 'SE', major: false },
    { deg: 180, label: 'S', major: true },
    { deg: 225, label: 'SW', major: false },
    { deg: 270, label: 'W', major: true },
    { deg: 315, label: 'NW', major: false }
];

/**
 * Bússola Horizontal Minimalista (000°..359°) com marcadores discretos integrados.
 */
export class CompassBar extends Phaser.GameObjects.Container {
    public static readonly TAPE_W = 292;
    public static readonly TAPE_H = 24;
    private static readonly HALF_FOV_DEG = 72;
    private static readonly PX_PER_DEG = (CompassBar.TAPE_W * 0.5 - 12) / CompassBar.HALF_FOV_DEG;

    private readonly bgGraphic: Phaser.GameObjects.Graphics;
    private readonly dynamicGraphic: Phaser.GameObjects.Graphics;
    private readonly headingText: Phaser.GameObjects.Text;
    private readonly lorientText: Phaser.GameObjects.Text;
    private readonly freighterDistanceText: Phaser.GameObjects.Text;
    private readonly corvetteDistanceText: Phaser.GameObjects.Text;
    private readonly labelPool: Phaser.GameObjects.Text[] = [];
    private lastRoundedHeading = -1;
    private lastLorientLabel = '';
    private lastFreighterDistanceLabel = '';
    private lastCorvetteDistanceLabel = '';

    private blinkPhase = 0;

    constructor(scene: Phaser.Scene, x: number, y: number) {
        super(scene, x, y);
        scene.add.existing(this);

        this.bgGraphic = scene.add.graphics();
        const hw = CompassBar.TAPE_W * 0.5;
        const hh = CompassBar.TAPE_H * 0.5;
        this.bgGraphic.fillStyle(0x071018, 0.42);
        this.bgGraphic.lineStyle(0.85, 0x4b687c, 0.38);
        this.bgGraphic.fillRoundedRect(-hw, -hh, CompassBar.TAPE_W, CompassBar.TAPE_H, 6);
        this.bgGraphic.strokeRoundedRect(-hw, -hh, CompassBar.TAPE_W, CompassBar.TAPE_H, 6);

        this.dynamicGraphic = scene.add.graphics();

        for (let i = 0; i < 12; i++) {
            const txt = scene.add
                .text(0, 4, '', {
                    fontFamily: 'monospace',
                    fontSize: '9px',
                    fontStyle: 'bold',
                    color: '#bcd0e0'
                })
                .setOrigin(0.5)
                .setVisible(false);
            this.labelPool.push(txt);
        }

        const textShadow = {
            offsetX: 1,
            offsetY: 1,
            color: '#03080d',
            blur: 2,
            stroke: false,
            fill: true
        };

        this.headingText = scene.add
            .text(0, -17, '000°', {
                fontFamily: 'monospace',
                fontSize: '9px',
                fontStyle: 'bold',
                color: '#ffe082',
                shadow: textShadow
            })
            .setOrigin(0.5);

        this.lorientText = scene.add
            .text(0, 19, '', {
                fontFamily: 'monospace',
                fontSize: '8.5px',
                fontStyle: 'bold',
                color: '#8ce6f5',
                shadow: textShadow
            })
            .setOrigin(0.5)
            .setVisible(false);

        this.freighterDistanceText = scene.add
            .text(0, 19, '', {
                fontFamily: 'monospace',
                fontSize: '8.5px',
                fontStyle: 'bold',
                color: '#ffe082',
                shadow: textShadow
            })
            .setOrigin(0.5)
            .setVisible(false);
        this.corvetteDistanceText = scene.add
            .text(0, 19, '', {
                fontFamily: 'monospace',
                fontSize: '8.5px',
                fontStyle: 'bold',
                color: '#ff6259',
                shadow: textShadow
            })
            .setOrigin(0.5)
            .setVisible(false);

        this.add([
            this.bgGraphic,
            this.dynamicGraphic,
            ...this.labelPool,
            this.headingText,
            this.lorientText,
            this.freighterDistanceText,
            this.corvetteDistanceText
        ]);
    }

    public updateCompass(
        headingDeg: number,
        markers: CompassMarker[],
        dt: number,
        depthState: DepthState,
        activeLookoutCount: number,
        corvetteMarkers: CompassMarker[]
    ): void {
        this.blinkPhase += dt * 9.5;
        const blinkOn = Math.sin(this.blinkPhase) >= -0.15;

        const normHeading = Phaser.Math.Wrap(headingDeg, 0, 360);
        const roundedHeading = Math.round(normHeading) % 360;
        if (roundedHeading !== this.lastRoundedHeading) {
            this.lastRoundedHeading = roundedHeading;
            this.headingText.setText(`${roundedHeading.toString().padStart(3, '0')}°`);
        }

        const g = this.dynamicGraphic;
        g.clear();

        const halfSpan = CompassBar.HALF_FOV_DEG;
        const maxTapeX = CompassBar.TAPE_W * 0.5 - 10;
        const vesselSightingsEnabled = depthState !== 'SURFACE' || activeLookoutCount > 0;
        const surfaceDistancesEnabled = depthState !== 'SURFACE' || activeLookoutCount >= 2;
        let nearestFreighter: CompassMarker | null = null;
        let nearestCorvette: CompassMarker | null = null;
        let nearestFreighterDistance = BALANCE_CONFIG.sensors.compassVesselDistanceM + 1;
        let nearestCorvetteDistance = BALANCE_CONFIG.sensors.compassVesselDistanceM + 1;

        if (vesselSightingsEnabled) {
            for (let i = 0; i < markers.length; i++) {
                const marker = markers[i];
                const distance = marker.distanceM;
                if (
                    marker.visible !== false &&
                    marker.kind === 'freighter' &&
                    distance !== undefined &&
                    distance >= 0 &&
                    distance <= BALANCE_CONFIG.sensors.compassVesselDistanceM &&
                    distance < nearestFreighterDistance
                ) {
                    nearestFreighter = marker;
                    nearestFreighterDistance = distance;
                }
            }
            for (let i = 0; i < corvetteMarkers.length; i++) {
                const marker = corvetteMarkers[i];
                const distance = marker.distanceM;
                if (
                    marker.visible !== false &&
                    distance !== undefined &&
                    distance >= 0 &&
                    distance <= BALANCE_CONFIG.sensors.compassVesselDistanceM &&
                    distance < nearestCorvetteDistance
                ) {
                    nearestCorvette = marker;
                    nearestCorvetteDistance = distance;
                }
            }
        }

        let labelCursor = 0;
        const startDeg = Math.floor((normHeading - halfSpan) / 15) * 15;
        const endDeg = Math.ceil((normHeading + halfSpan) / 15) * 15;

        for (let rawDeg = startDeg; rawDeg <= endDeg; rawDeg += 15) {
            const diff = rawDeg - normHeading;
            if (Math.abs(diff) > halfSpan) continue;

            const tx = diff * CompassBar.PX_PER_DEG;
            const wrapped = ((rawDeg % 360) + 360) % 360;
            const edgeFade = 1 - Math.pow(Math.abs(diff) / halfSpan, 2.8) * 0.7;

            let cardinal: CardinalPoint | undefined;
            for (let c = 0; c < CARDINALS.length; c++) {
                if (CARDINALS[c].deg === wrapped) {
                    cardinal = CARDINALS[c];
                    break;
                }
            }
            const isMajor = Boolean(cardinal) || wrapped % 30 === 0;

            const tickCol = cardinal?.deg === 0 ? 0xff6b5e : cardinal ? 0xf0c05a : 0x678094;
            g.lineStyle(cardinal ? 1.4 : 1, tickCol, 0.75 * edgeFade);
            g.lineBetween(tx, -9, tx, cardinal ? -4 : -5.5);

            if (isMajor && labelCursor < this.labelPool.length) {
                const txt = this.labelPool[labelCursor++];
                txt.setVisible(true);
                txt.setPosition(tx, 3.5);
                txt.setAlpha(edgeFade);

                if (cardinal) {
                    txt.setText(cardinal.label);
                    txt.setFontSize(cardinal.major ? 10 : 8.5);
                    txt.setColor(
                        cardinal.deg === 0 ? '#ff7a6e' : cardinal.major ? '#ffd778' : '#9fc6df'
                    );
                } else {
                    txt.setText(wrapped.toString().padStart(3, '0'));
                    txt.setFontSize(8);
                    txt.setColor('#7b95a8');
                }
            }
        }

        for (let i = labelCursor; i < this.labelPool.length; i++) {
            this.labelPool[i].setVisible(false);
        }

        // Ponteiro central minimalista
        g.fillStyle(0xf0c05a, 0.95);
        g.fillTriangle(0, -6, -2.8, -10.5, 2.8, -10.5);

        // Marcadores compactos
        let sawLorient = false;
        for (let i = 0; i < markers.length; i++) {
            const m = markers[i];
            if (m.visible === false) continue;
            if (
                depthState === 'SURFACE' &&
                !vesselSightingsEnabled &&
                (m.kind === 'freighter' || m.kind === 'corvette')
            ) {
                continue;
            }
            const relDeg = Phaser.Math.Angle.WrapDegrees(m.bearingDeg - normHeading);
            const cx = Phaser.Math.Clamp(relDeg * CompassBar.PX_PER_DEG, -maxTapeX, maxTapeX);
            const atEdge = Math.abs(relDeg) > halfSpan;

            if (m.kind === 'lorient') {
                sawLorient = true;
                const hi = Boolean(m.highlighted);
                const iconCol = hi ? (blinkOn ? 0x6dff9e : 0xffd26a) : 0x72dce8;
                const iconAlpha = hi ? 1.0 : 0.86;

                if (atEdge) {
                    const d = Math.sign(relDeg) || 1;
                    g.fillStyle(iconCol, iconAlpha);
                    g.fillTriangle(cx + d * 4, -8.2, cx - d * 2.5, -11.4, cx - d * 2.5, -5.0);
                } else {
                    // Silhueta minimalista de bunker/base em Lorient
                    g.fillStyle(iconCol, iconAlpha);
                    g.fillRect(cx - 3.6, -10.8, 7.2, 4.6);
                    g.fillStyle(0x071018, 0.9);
                    g.fillRect(cx - 1.4, -8.8, 2.8, 2.6);
                }

                const distM = Math.max(0, m.distanceM ?? 0);
                const distStr =
                    distM >= 1000
                        ? `${(distM / 1000).toFixed(1)}km`
                        : `${Math.round(distM)}m`;
                const txt = hi ? `⚓BASE ${distStr}` : `⚓${distStr}`;
                if (txt !== this.lastLorientLabel) {
                    this.lastLorientLabel = txt;
                    this.lorientText.setText(txt);
                }
                const avoidCenterX = Phaser.Math.Clamp(cx, -maxTapeX + 20, maxTapeX - 20);
                const corvetteX = nearestCorvette
                    ? Phaser.Math.Clamp(
                          Phaser.Math.Angle.WrapDegrees(nearestCorvette.bearingDeg - normHeading) *
                              CompassBar.PX_PER_DEG,
                          -maxTapeX + 20,
                          maxTapeX - 20
                      )
                    : Number.NaN;
                this.lorientText.setPosition(
                    avoidCenterX,
                    Number.isFinite(corvetteX) && Math.abs(avoidCenterX - corvetteX) < 48
                        ? 29
                        : 19
                );
                this.lorientText.setColor(
                    hi ? (blinkOn ? '#6dff9e' : '#ffe082') : '#8ce6f5'
                );
                this.lorientText.setAlpha(hi ? 1 : 0.85);
                this.lorientText.setVisible(true);
            } else if (m.kind === 'freighter') {
                g.fillStyle(0xffd26a, 0.95);
                if (atEdge) {
                    const d = Math.sign(relDeg);
                    g.fillTriangle(cx + d * 3.5, -8, cx - d * 2.5, -11, cx - d * 2.5, -5);
                } else {
                    g.fillCircle(cx, -8.5, 2.6);
                }
            } else if (m.kind === 'unidentified') {
                g.fillStyle(0x9eb4c4, 0.72);
                if (atEdge) {
                    const d = Math.sign(relDeg) || 1;
                    g.fillTriangle(cx + d * 3, -8, cx - d * 2, -10.5, cx - d * 2, -5.5);
                } else {
                    g.fillCircle(cx, -8.5, 2.0);
                }
            } else if (m.kind === 'corvette') {
                g.fillStyle(0xff4747, blinkOn ? 1 : 0.72);
                if (atEdge) {
                    const d = Math.sign(relDeg) || 1;
                    g.fillTriangle(cx + d * 4, -8, cx - d * 3, -11.5, cx - d * 3, -4.5);
                } else {
                    g.fillCircle(cx, -8.5, 3);
                }
            } else if (m.kind === 'hydro-merchant' || m.kind === 'hydro-corvette') {
                const col = m.kind === 'hydro-corvette' ? 0xff4747 : 0xffe066;
                const hw = Math.max(4, ((m.arcWidthDeg ?? 12) * 0.5) * CompassBar.PX_PER_DEG);
                const x0 = Phaser.Math.Clamp(cx - hw, -maxTapeX, maxTapeX);
                const x1 = Phaser.Math.Clamp(cx + hw, -maxTapeX, maxTapeX);
                g.lineStyle(2.2, col, 0.9);
                g.lineBetween(x0, -8.5, x1, -8.5);
            } else if (m.kind === 'catalina') {
                if (m.blinking && !blinkOn) continue;
                g.fillStyle(0xff3b30, 1);
                g.fillTriangle(cx, -4.5, cx - 3.5, -10.5, cx + 3.5, -10.5);
            }
        }

        if (vesselSightingsEnabled) {
            for (let i = 0; i < corvetteMarkers.length; i++) {
                const m = corvetteMarkers[i];
                if (m.visible === false) continue;
                const relDeg = Phaser.Math.Angle.WrapDegrees(m.bearingDeg - normHeading);
                const cx = Phaser.Math.Clamp(relDeg * CompassBar.PX_PER_DEG, -maxTapeX, maxTapeX);
                const atEdge = Math.abs(relDeg) > halfSpan;
                g.fillStyle(0xff4747, blinkOn ? 1 : 0.72);
                if (atEdge) {
                    const d = Math.sign(relDeg) || 1;
                    g.fillTriangle(cx + d * 4, -8, cx - d * 3, -11.5, cx - d * 3, -4.5);
                } else {
                    g.fillCircle(cx, -8.5, 3);
                }
            }
        }

        this.freighterDistanceText.setVisible(false);
        this.corvetteDistanceText.setVisible(false);
        if (surfaceDistancesEnabled && nearestFreighter) {
            const dist = `${Math.round(nearestFreighterDistance)}m`;
            if (dist !== this.lastFreighterDistanceLabel) {
                this.lastFreighterDistanceLabel = dist;
                this.freighterDistanceText.setText(dist);
            }
            const relDeg = Phaser.Math.Angle.WrapDegrees(
                nearestFreighter.bearingDeg - normHeading
            );
            const x = Phaser.Math.Clamp(
                relDeg * CompassBar.PX_PER_DEG,
                -maxTapeX + 20,
                maxTapeX - 20
            );
            const nearCorvette =
                nearestCorvette &&
                Math.abs(
                    x -
                        Phaser.Math.Clamp(
                            Phaser.Math.Angle.WrapDegrees(
                                nearestCorvette.bearingDeg - normHeading
                            ) * CompassBar.PX_PER_DEG,
                            -maxTapeX + 20,
                            maxTapeX - 20
                        )
                ) < 48;
            this.freighterDistanceText.setPosition(x, nearCorvette ? 29 : 19);
            this.freighterDistanceText.setVisible(true);
        }
        if (surfaceDistancesEnabled && nearestCorvette) {
            const dist = `${Math.round(nearestCorvetteDistance)}m`;
            if (dist !== this.lastCorvetteDistanceLabel) {
                this.lastCorvetteDistanceLabel = dist;
                this.corvetteDistanceText.setText(dist);
            }
            const relDeg = Phaser.Math.Angle.WrapDegrees(
                nearestCorvette.bearingDeg - normHeading
            );
            const x = Phaser.Math.Clamp(
                relDeg * CompassBar.PX_PER_DEG,
                -maxTapeX + 20,
                maxTapeX - 20
            );
            this.corvetteDistanceText.setPosition(x, 19);
            this.corvetteDistanceText.setVisible(true);
        }
        if (!sawLorient) {
            this.lorientText.setVisible(false);
        }
    }
}
