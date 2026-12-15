import Phaser from 'phaser';

/** Small shapes the sprite pack doesn't have: hit sparks and the avatar badge ring. */
export function makeTextures(scene: Phaser.Scene): void {
  const g = scene.make.graphics({}, false);

  g.fillStyle(0xffffff, 1).fillCircle(8, 8, 8);
  g.generateTexture('spark', 16, 16);

  g.clear();
  g.fillStyle(0xffffff, 1).fillCircle(32, 32, 32);
  g.generateTexture('ring', 64, 64);

  g.destroy();
}
