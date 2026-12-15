import Phaser from 'phaser';
import { FONT } from './config.ts';

export type Mood = 'idle' | 'talk' | 'hype' | 'worried' | 'cheer';

const SKIN = 0xf2c6a0;
const SKIN_SHADE = 0xd9a47e;
const STEEL = 0xb8c4d6;
const STEEL_DARK = 0x6b7a90;
const GOLD = 0xffd166;
const RED = 0xff4757;
const BLUE = 0x3d8bff;
const HAIR = 0x2b1d18;

/**
 * The battle host: an original cartoon warrior drawn in code (no external art), sitting in
 * the bottom-right corner. Her mouth follows the voice level, her face follows the mood
 * of the line being spoken, and a label says the voice is AI.
 */
export class Host extends Phaser.GameObjects.Container {
  private readonly bodyG: Phaser.GameObjects.Graphics;
  private readonly face: Phaser.GameObjects.Graphics;
  private readonly bubble: Phaser.GameObjects.Container;
  private readonly bubbleText: Phaser.GameObjects.Text;
  private readonly bubbleBg: Phaser.GameObjects.Graphics;
  private mood: Mood = 'idle';
  private mouth = 0;
  private nextBlinkAt = 0;
  private blinkUntil = 0;
  private bubbleHideAt = 0;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    super(scene, x, y);
    this.bodyG = scene.add.graphics();
    this.face = scene.add.graphics();
    this.drawBody();

    this.bubbleBg = scene.add.graphics();
    this.bubbleText = scene.add
      .text(0, 0, '', { fontFamily: FONT, fontSize: '17px', color: '#1b1b2f', fontStyle: 'bold', wordWrap: { width: 250 }, align: 'center' })
      .setOrigin(0.5);
    this.bubble = scene.add.container(-130, -150, [this.bubbleBg, this.bubbleText]).setVisible(false);

    const label = scene.add
      .text(0, 104, '🎙️ Giọng dẫn: AI', { fontFamily: FONT, fontSize: '12px', color: '#cccccc' })
      .setOrigin(0.5);

    this.add([this.bodyG, this.face, label, this.bubble]);
    scene.add.existing(this);

    // Gentle breathing so she never looks frozen.
    scene.tweens.add({ targets: [this.bodyG, this.face], y: -3, duration: 1600, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
  }

  /** Called when a line starts playing. */
  speak(text: string, mood: Mood): void {
    this.setMood(mood);
    this.bubbleText.setText(text);
    const w = Math.min(270, this.bubbleText.width + 28);
    const h = this.bubbleText.height + 20;
    this.bubbleBg
      .clear()
      .fillStyle(0xffffff, 0.95)
      .fillRoundedRect(-w / 2, -h / 2, w, h, 14)
      .fillTriangle(w / 2 - 40, h / 2 - 2, w / 2 - 12, h / 2 - 2, w / 2 + 6, h / 2 + 20);
    this.bubble.setVisible(true).setScale(0.6).setAlpha(0);
    this.scene.tweens.add({ targets: this.bubble, scale: 1, alpha: 1, duration: 180, ease: 'Back.out' });
    this.bubbleHideAt = Number.POSITIVE_INFINITY;
    if (mood === 'hype' || mood === 'cheer') {
      this.scene.tweens.add({ targets: this, angle: { from: -4, to: 4 }, duration: 90, yoyo: true, repeat: 3, onComplete: () => this.setAngle(0) });
    }
  }

  /** Called when a line finishes. */
  quiet(): void {
    this.bubbleHideAt = this.scene.time.now + 1200;
    this.setMood('idle');
  }

  setMood(mood: Mood): void {
    this.mood = mood;
  }

  /** level: 0..1 loudness of the voice right now. */
  tick(time: number, level: number): void {
    // Smooth so the jaw does not jitter, but opens fast on syllables.
    const target = Math.min(1, level * 2.2);
    this.mouth += (target - this.mouth) * (target > this.mouth ? 0.6 : 0.3);

    if (time >= this.nextBlinkAt) {
      this.blinkUntil = time + 120;
      this.nextBlinkAt = time + 2500 + Math.random() * 3000;
    }
    if (time >= this.bubbleHideAt) {
      this.bubbleHideAt = Number.POSITIVE_INFINITY;
      this.scene.tweens.add({ targets: this.bubble, alpha: 0, duration: 250, onComplete: () => this.bubble.setVisible(false) });
    }
    this.drawFace(time < this.blinkUntil);
  }

  // ---------------------------------------------------------------------------

  private drawBody(): void {
    const g = this.bodyG;
    // Cape: red on her right, blue on her left, the two armies.
    g.fillStyle(RED, 1).fillTriangle(-70, 10, 0, 0, -10, 90);
    g.fillStyle(BLUE, 1).fillTriangle(70, 10, 0, 0, 10, 90);
    // Torso armour
    g.fillStyle(STEEL_DARK, 1).fillRoundedRect(-48, 22, 96, 70, 16);
    g.fillStyle(STEEL, 1).fillRoundedRect(-42, 26, 84, 62, 14);
    g.fillStyle(GOLD, 1).fillCircle(0, 48, 9);
    g.lineStyle(3, GOLD, 1).strokeCircle(0, 48, 14);
    // Pauldrons
    for (const s of [-1, 1]) {
      g.fillStyle(STEEL_DARK, 1).fillEllipse(s * 50, 30, 44, 30);
      g.fillStyle(s < 0 ? RED : BLUE, 1).fillEllipse(s * 50, 27, 36, 22);
      g.fillStyle(GOLD, 1).fillCircle(s * 50, 27, 4);
    }
    // Neck
    g.fillStyle(SKIN_SHADE, 1).fillRect(-11, 6, 22, 20);
    // Hair behind the head
    g.fillStyle(HAIR, 1).fillEllipse(0, -20, 92, 96).fillRoundedRect(-46, -20, 22, 62, 10).fillRoundedRect(24, -20, 22, 62, 10);
    // Head
    g.fillStyle(SKIN, 1).fillEllipse(0, -22, 72, 80);
    // Helmet with a split red/blue plume
    g.fillStyle(RED, 1).fillEllipse(-10, -86, 26, 44);
    g.fillStyle(BLUE, 1).fillEllipse(10, -86, 26, 44);
    g.fillStyle(STEEL_DARK, 1).fillEllipse(0, -52, 86, 42);
    g.fillStyle(STEEL, 1).fillEllipse(0, -55, 80, 36);
    g.fillStyle(STEEL, 1).fillRect(-40, -55, 80, 12);
    g.fillStyle(GOLD, 1).fillRect(-40, -46, 80, 5).fillTriangle(-6, -46, 6, -46, 0, -30);
    // Hair fringe under the helmet
    g.fillStyle(HAIR, 1).fillTriangle(-36, -41, -8, -41, -30, -22).fillTriangle(36, -41, 8, -41, 30, -22);
  }

  private drawFace(blink: boolean): void {
    const g = this.face.clear();
    const m = this.mood;

    // Brows
    const browTilt = m === 'hype' ? 5 : m === 'worried' ? -5 : 0;
    const browY = m === 'cheer' ? -34 : -30;
    g.lineStyle(4, HAIR, 1);
    g.lineBetween(-24, browY - browTilt, -8, browY + browTilt);
    g.lineBetween(24, browY - browTilt, 8, browY + browTilt);

    // Eyes
    if (blink || m === 'cheer') {
      g.lineStyle(3, 0x1b1b2f, 1);
      if (m === 'cheer') {
        g.beginPath().arc(-15, -16, 6, Math.PI * 1.15, Math.PI * 1.85).strokePath();
        g.beginPath().arc(15, -16, 6, Math.PI * 1.15, Math.PI * 1.85).strokePath();
      } else {
        g.lineBetween(-21, -18, -9, -18).lineBetween(9, -18, 21, -18);
      }
    } else {
      const r = m === 'hype' || m === 'worried' ? 7 : 6;
      g.fillStyle(0xffffff, 1).fillEllipse(-15, -18, r * 2, r * 2 + 2).fillEllipse(15, -18, r * 2, r * 2 + 2);
      g.fillStyle(0x1b1b2f, 1).fillCircle(-15, -17, 4).fillCircle(15, -17, 4);
      g.fillStyle(0xffffff, 1).fillCircle(-13, -19, 1.5).fillCircle(17, -19, 1.5);
    }

    // Cheeks and war paint
    g.fillStyle(0xff8fa3, 0.45).fillCircle(-22, -4, 6).fillCircle(22, -4, 6);
    g.fillStyle(RED, 0.9).fillRect(-30, -10, 9, 3);
    g.fillStyle(BLUE, 0.9).fillRect(21, -10, 9, 3);

    // Mouth: opens with the voice; idle shape depends on mood.
    const open = this.mouth;
    if (open > 0.06) {
      const w = 10 + open * 10 + (m === 'hype' ? 4 : 0);
      const h = 3 + open * 16;
      g.fillStyle(0x6b1d2a, 1).fillEllipse(0, 6 + h / 2, w * 2, h);
      g.fillStyle(0xff7a8a, 1).fillEllipse(0, 6 + h * 0.8, w, h * 0.35);
    } else if (m === 'worried') {
      g.lineStyle(3, 0x6b1d2a, 1).beginPath().arc(0, 16, 8, Math.PI * 1.2, Math.PI * 1.8).strokePath();
    } else {
      g.lineStyle(3, 0x6b1d2a, 1).beginPath().arc(0, 2, 10, Math.PI * 0.2, Math.PI * 0.8).strokePath();
    }
  }
}
