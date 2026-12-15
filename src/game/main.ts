import Phaser from 'phaser';
import { BattleScene } from './BattleScene.ts';
import { GAME_H, GAME_W } from './config.ts';

const scene = new BattleScene();

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: GAME_W,
  height: GAME_H,
  backgroundColor: '#14233f',
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [scene],
});
// Handy for checking FPS / unit count from the browser console.
(window as unknown as { game: Phaser.Game }).game = game;

// Browsers only allow audio after a click; OBS browser sources allow it right away.
const hint = document.getElementById('sound-hint')!;
const unlock = () => {
  scene.sfx.unlock();
  setTimeout(() => {
    if (scene.sfx.running) hint.remove();
  }, 100);
};
unlock();
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', unlock);
