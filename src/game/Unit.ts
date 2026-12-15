import Phaser from 'phaser';
import { CONFIG, FONT, type Team, type UnitKind, type UnitStats } from './config.ts';
import { LOOKS, SHEETS, animKey, type Action, type Sheet } from './sprites.ts';

const BAR_W = 34;
const BADGE = 26;

export class Unit extends Phaser.GameObjects.Container {
  readonly team: Team;
  readonly kind: UnitKind;
  readonly lane: number;
  readonly ownerId: string | null;
  readonly ranged: boolean;
  hp: number;
  maxHp: number;
  dmg: number;
  speed: number;
  range: number;
  radius: number;
  cooldownMs: number;
  lastAttack = 0;
  dead = false;

  private sprite: Phaser.GameObjects.Sprite;
  private sheet: Sheet;
  private attacking = false;
  private swing = 0;
  private badge: Phaser.GameObjects.Image | null = null;
  private hpFill: Phaser.GameObjects.Rectangle;
  private hpBack: Phaser.GameObjects.Rectangle;
  private growth = 1;
  /** distance from the feet to the top of the head, in world pixels */
  private headY: number;

  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    opts: { team: Team; kind: UnitKind; lane: number; ownerId: string | null; name?: string; avatarKey?: string | null },
  ) {
    super(scene, x, y);
    this.team = opts.team;
    this.kind = opts.kind;
    this.lane = opts.lane;
    this.ownerId = opts.ownerId;

    const s: UnitStats = CONFIG.units[opts.kind];
    this.hp = this.maxHp = s.hp;
    this.dmg = s.dmg;
    this.speed = s.speed;
    this.range = s.range;
    this.radius = s.radius;
    this.cooldownMs = s.cooldownMs;

    const look = LOOKS[opts.kind];
    const info = SHEETS[look.sheet];
    this.sheet = look.sheet;
    this.ranged = look.sheet === 'archer';
    this.headY = info.height * look.scale;

    if (opts.kind === 'giant') {
      const aura = scene.add.ellipse(0, 0, 90, 30, 0xffd166, 0.35);
      scene.tweens.add({ targets: aura, alpha: 0.1, duration: 600, yoyo: true, repeat: -1 });
      this.add(aura);
    }

    // Sprites face right: red faces right, blue is mirrored so the two armies face off.
    this.sprite = scene.add
      .sprite(0, 0, animKey(opts.team, look.sheet, 'run'))
      .setOrigin(...info.origin)
      .setScale(look.scale)
      .setFlipX(opts.team === 'blue');
    if (opts.kind === 'bot') this.sprite.setAlpha(0.85);
    this.add(this.sprite);
    this.play('run');

    const barY = -this.headY - 8;
    this.hpBack = scene.add.rectangle(0, barY, BAR_W, 5, 0x000000, 0.6);
    this.hpFill = scene.add.rectangle(-BAR_W / 2, barY, BAR_W, 5, 0x7bed9f).setOrigin(0, 0.5);
    this.add([this.hpBack, this.hpFill]);
    this.setHpBarVisible(false);

    if (opts.avatarKey) this.setAvatar(opts.avatarKey);

    if (opts.name && opts.kind !== 'bot') {
      const label = scene.add
        .text(0, 4, truncate(opts.name, 10), {
          fontFamily: FONT,
          fontSize: opts.kind === 'giant' ? '18px' : '13px',
          fontStyle: 'bold',
          color: '#ffffff',
          stroke: '#000000',
          strokeThickness: 3,
        })
        .setOrigin(0.5, 0);
      this.add(label);
      // Crowds of comment soldiers would bury the field in names: show theirs briefly on arrival.
      if (opts.kind === 'soldier') {
        scene.tweens.add({ targets: label, alpha: 0, delay: 2500, duration: 400 });
      }
    }
    scene.add.existing(this);
  }

  /** The viewer's avatar, shown as a round badge above the character's head. */
  setAvatar(key: string): void {
    if (this.kind === 'bot') return;
    const y = -this.headY - 26;
    if (this.badge) {
      this.badge.setTexture(key).setDisplaySize(BADGE, BADGE);
      return;
    }
    const ring = this.scene.add.image(0, y, 'ring').setDisplaySize(BADGE + 6, BADGE + 6).setTint(this.team === 'red' ? 0xff4757 : 0x3d8bff);
    this.badge = this.scene.add.image(0, y, key).setDisplaySize(BADGE, BADGE);
    this.add([ring, this.badge]);
  }

  set animSpeed(v: number) {
    this.sprite.anims.timeScale = v;
  }

  run(): void {
    if (!this.attacking) this.play('run');
  }

  hold(): void {
    if (!this.attacking) this.play('idle');
  }

  /** Plays one attack swing; the game applies the damage itself. */
  strike(): void {
    if (this.attacking) return;
    this.attacking = true;
    const action: Action = this.sheet === 'warrior' && this.swing++ % 2 ? 'attack2' : 'attack';
    this.sprite.play(animKey(this.team, this.sheet, action));
    this.sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
      this.attacking = false;
      if (!this.dead) this.play('idle');
    });
  }

  /** Returns true if this hit killed the unit. */
  takeDamage(amount: number): boolean {
    if (this.dead) return false;
    this.hp -= amount;
    this.setHpBarVisible(true);
    this.hpFill.width = BAR_W * Math.max(0, this.hp / this.maxHp);
    this.sprite.setTintFill(0xffffff);
    this.scene.time.delayedCall(60, () => this.sprite.clearTint());
    if (this.hp <= 0) {
      this.dead = true;
      return true;
    }
    return false;
  }

  /** No death animation in the pack: topple over and fade. */
  fall(onDone: () => void): void {
    this.sprite.anims.stop();
    this.setHpBarVisible(false);
    this.scene.tweens.add({
      targets: this.sprite,
      angle: this.team === 'red' ? 90 : -90,
      alpha: 0,
      duration: 350,
      ease: 'Quad.in',
    });
    this.scene.tweens.add({ targets: this, alpha: 0, delay: 200, duration: 200, onComplete: onDone });
  }

  /** Folds another unit's strength into this one (used when the side is at its unit cap). */
  absorb(kind: UnitKind): void {
    const s = CONFIG.units[kind];
    this.maxHp += s.hp;
    this.hp += s.hp;
    this.dmg += s.dmg * 0.6;
    this.growth = Math.min(1.8, this.growth + 0.06);
    this.hpFill.width = BAR_W * Math.max(0, this.hp / this.maxHp);
    this.scene.tweens.add({
      targets: this,
      scale: { from: this.growth * 1.25, to: this.growth },
      duration: 220,
      ease: 'Back.out',
    });
  }

  private play(action: 'idle' | 'run'): void {
    this.sprite.play(animKey(this.team, this.sheet, action), true);
  }

  private setHpBarVisible(v: boolean): void {
    this.hpBack.setVisible(v);
    this.hpFill.setVisible(v);
  }
}

export function truncate(s: string, n: number): string {
  const chars = [...s];
  return chars.length > n ? chars.slice(0, n - 1).join('') + '…' : s;
}
