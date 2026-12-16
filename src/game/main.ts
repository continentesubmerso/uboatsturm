import { AUTO, Game, Scale, Types } from 'phaser';
import { Game as MainGame } from './scenes/Game';
import { HudScene } from './scenes/HudScene';

const config: Types.Core.GameConfig = {
    type: AUTO,
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
    parent: 'game-container',
    backgroundColor: '#0a1e2e',
    scale: {
        mode: Scale.RESIZE,
        autoCenter: Scale.NO_CENTER
    },
    physics: {
        default: 'arcade',
        arcade: {
            gravity: { x: 0, y: 0 },
            debug: false
        }
    },
    scene: [MainGame, HudScene]
};

const StartGame = (parent: string) => {
    return new Game({ ...config, parent });
};

export default StartGame;
