import Phaser from 'phaser';
import type { ConnStatus, EventSource, GameEvent, ServerMessage, Viewer } from '../shared/protocol.ts';
import { connectServer } from '../net.ts';
import { Sfx } from './audio.ts';
import { AvatarCache } from './avatars.ts';
import {
  CONFIG,
  giftEffect,
  FONT,
  GAME_H,
  GAME_W,
  LAYOUT,
  TEAM,
  other,
  type GiftEffect,
  type Team,
  type UnitKind,
} from './config.ts';
import { Host } from './Host.ts';
import { LINES, Narrator, fill, fixedLines, pick } from './narrator.ts';
import { createAnimations, playFx, preloadSprites } from './sprites.ts';
import { makeTextures } from './textures.ts';
import { Unit, truncate } from './Unit.ts';

type Phase = 'playing' | 'intermission';
type PerTeam<T> = Record<Team, T>;

interface Donor {
  name: string;
  team: Team;
  coins: number;
}

const TEAMS: Team[] = ['red', 'blue'];
const D = { field: 0, hud: 2000, banner: 3000, overlay: 4000 };
const FEED_LINES = 6;

const EFFECT_LABEL: Record<GiftEffect, (n: number) => string> = {
  strong: (n) => `${n} lính mạnh`,
  giant: (n) => `${n} lính khổng lồ`,
  artillery: (n) => `pháo kích x${n}`,
  ultimate: (n) => (n > 1 ? `MƯA THIÊN THẠCH x${n}` : 'MƯA THIÊN THẠCH'),
};

const text = (size: number, color = '#ffffff', bold = true): Phaser.Types.GameObjects.Text.TextStyle => ({
  fontFamily: FONT,
  fontSize: `${size}px`,
  fontStyle: bold ? 'bold' : 'normal',
  color,
  stroke: '#000000',
  strokeThickness: Math.max(2, Math.round(size / 7)),
});

export class BattleScene extends Phaser.Scene {
  readonly sfx = new Sfx();
  private avatars!: AvatarCache;

  // --- round state -------------------------------------------------------
  private phase: Phase = 'playing';
  private round = 0;
  private roundEndsAt = 0;
  private intermissionEndsAt = 0;
  private wins: PerTeam<number> = { red: 0, blue: 0 };
  private baseHp: PerTeam<number> = { red: CONFIG.baseMaxHp, blue: CONFIG.baseMaxHp };
  private units: Unit[] = [];
  private teams = new Map<string, Team>();
  private members: PerTeam<number> = { red: 0, blue: 0 };
  private likes: PerTeam<number> = { red: 0, blue: 0 };
  private rageUntil: PerTeam<number> = { red: 0, blue: 0 };
  private donors = new Map<string, Donor>();
  private lastComment = new Map<string, number>();
  private lastShare = new Map<string, number>();
  /** Gifts and follows that arrive between rounds are applied when the next round starts. */
  private queued: { event: GameEvent; source: EventSource }[] = [];
  private nextBotAt = 0;

  // --- connection ------------------------------------------------------------
  private conn: ConnStatus = { state: 'idle', username: null, message: null };
  private socketOpen = false;
  private everConnected = false;

  // --- HUD -------------------------------------------------------------------
  private castles!: PerTeam<Phaser.GameObjects.Image>;
  private hpBars!: PerTeam<Phaser.GameObjects.Rectangle>;
  private hpLabels!: PerTeam<Phaser.GameObjects.Text>;
  private likeBars!: PerTeam<Phaser.GameObjects.Rectangle>;
  private likeLabels!: PerTeam<Phaser.GameObjects.Text>;
  private flags!: PerTeam<Phaser.GameObjects.Text>;
  private timerText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private feedText!: Phaser.GameObjects.Text;
  private donorText!: Phaser.GameObjects.Text;
  private connText!: Phaser.GameObjects.Text;
  private warning!: Phaser.GameObjects.Container;
  private warningText!: Phaser.GameObjects.Text;
  private overlay!: Phaser.GameObjects.Container;
  private overlayTitle!: Phaser.GameObjects.Text;
  private overlayBody!: Phaser.GameObjects.Text;
  private overlayCountdown!: Phaser.GameObjects.Text;
  private feed: string[] = [];
  private bannerQueue: (() => void)[] = [];
  private bannerBusy = false;

  // Voice host
  private readonly voice = new Narrator();
  private host!: Host;
  private nextHowToAt = 0;
  private lastCommentAt = 0;
  private quietSaid = false;
  private comebackSaid: PerTeam<boolean> = { red: false, blue: false };
  private lastSecondsSaid = false;
  private nextBattleTalkAt = 0;
  private nextBaseHitTalkAt = 0;
  private halfSaid: PerTeam<boolean> = { red: false, blue: false };
  private lastLeader: Team | null = null;
  // Crowd events are batched: with hundreds of viewers only a few names are read aloud.
  private joinBuf: PerTeam<string[]> = { red: [], blue: [] };
  private chatBuf: { name: string; text: string }[] = [];
  private thankBuf: { name: string; kind: 'follow' | 'share' }[] = [];
  private giftBuf: { name: string; gift: string }[] = [];
  private nextCrowdTalkAt = 0;

  constructor() {
    super('battle');
  }

  preload(): void {
    preloadSprites(this);
  }

  create(): void {
    makeTextures(this);
    createAnimations(this);
    this.avatars = new AvatarCache(this, (userId, key) => {
      for (const u of this.units) if (u.ownerId === userId && !u.dead) u.setAvatar(key);
    });
    this.voice.warm(fixedLines());
    this.host = new Host(this, 632, 1140).setDepth(D.hud + 1);
    this.voice.onStart = (text, mood) => this.host.speak(text, mood);
    this.voice.onEnd = () => this.host.quiet();
    this.drawField();
    this.drawHud();
    this.startRound();

    connectServer(
      (msg) => this.onServerMessage(msg),
      (open) => {
        this.socketOpen = open;
        this.refreshConnection();
      },
    );
    this.refreshConnection();
  }

  // ===========================================================================
  // Server messages
  // ===========================================================================

  private onServerMessage(msg: ServerMessage): void {
    switch (msg.kind) {
      case 'status':
        this.conn = msg.status;
        if (msg.status.state === 'connected') this.everConnected = true;
        if (msg.status.state === 'idle') this.everConnected = false;
        this.refreshConnection();
        break;
      case 'command':
        if (msg.command.cmd === 'newRound') this.startRound();
        else if (this.phase === 'playing') this.endRound(this.leader());
        break;
      case 'event':
        this.handleEvent(msg.event, msg.source);
        break;
    }
  }

  private handleEvent(ev: GameEvent, source: EventSource): void {
    if (this.phase === 'intermission') {
      if (ev.type === 'comment') this.teamOf(ev.user, ev.text);
      else if (ev.type === 'gift' || ev.type === 'follow') {
        this.queued.push({ event: ev, source });
        if (ev.type === 'gift') this.pushFeed(`🎁 ${ev.user.name}: ${ev.giftName} x${ev.count} (ván sau)`);
      }
      return;
    }

    const now = this.time.now;
    switch (ev.type) {
      case 'comment': {
        const team = this.teamOf(ev.user, ev.text);
        if (now - (this.lastComment.get(ev.user.id) ?? -Infinity) < CONFIG.commentCooldownMs) return;
        this.lastComment.set(ev.user.id, now);
        this.spawnFor(ev.user, team, 'soldier');
        this.lastCommentAt = now;
        this.quietSaid = false;
        if (!parseTeam(ev.text) && ev.text.trim().length >= 2) {
          this.chatBuf.push({ name: ev.user.name, text: ev.text });
          if (this.chatBuf.length > 30) this.chatBuf.shift();
        }
        break;
      }
      case 'like': {
        const team = this.teamOf(ev.user);
        this.likes[team] += ev.count;
        while (this.likes[team] >= CONFIG.likesPerRage) {
          this.likes[team] -= CONFIG.likesPerRage;
          this.triggerRage(team);
        }
        break;
      }
      case 'follow': {
        const team = this.teamOf(ev.user);
        this.spawnFor(ev.user, team, 'elite');
        this.pushFeed(`➕ ${ev.user.name} follow → lính tinh nhuệ`);
        this.thankBuf.push({ name: ev.user.name, kind: 'follow' });
        break;
      }
      case 'share': {
        if (now - (this.lastShare.get(ev.user.id) ?? -Infinity) < CONFIG.shareCooldownMs) return;
        this.lastShare.set(ev.user.id, now);
        const team = this.teamOf(ev.user);
        this.spawnFor(ev.user, team, 'elite');
        this.pushFeed(`🔗 ${ev.user.name} share → lính tinh nhuệ`);
        this.thankBuf.push({ name: ev.user.name, kind: 'share' });
        break;
      }
      case 'gift':
        this.applyGift(ev);
        break;
    }
  }

  // ===========================================================================
  // Teams
  // ===========================================================================

  /** The viewer's side for this round; a "1"/"2" comment picks it, otherwise the smaller side. */
  private teamOf(user: Viewer, comment?: string): Team {
    const existing = this.teams.get(user.id);
    if (existing) return existing;

    const picked = comment ? parseTeam(comment) : null;
    let team: Team;
    if (picked) team = picked;
    else if (this.members.red !== this.members.blue) team = this.members.red < this.members.blue ? 'red' : 'blue';
    else team = Math.random() < 0.5 ? 'red' : 'blue';

    this.teams.set(user.id, team);
    this.members[team]++;
    if (picked) {
      this.joinBuf[team].push(user.name);
      this.pushFeed(`${team === 'red' ? '🔴' : '🔵'} ${user.name} vào phe ${TEAM[team].name}${this.phase === 'intermission' ? ' (ván sau)' : ''}`);
    }
    return team;
  }

  private leader(): Team | null {
    if (this.baseHp.red === this.baseHp.blue) return null;
    return this.baseHp.red > this.baseHp.blue ? 'red' : 'blue';
  }

  private isComeback(team: Team): boolean {
    return this.baseHp[team] / CONFIG.baseMaxHp < CONFIG.comebackHpRatio;
  }

  private isRaging(team: Team): boolean {
    return this.time.now < this.rageUntil[team];
  }

  // ===========================================================================
  // Spawning
  // ===========================================================================

  private spawnFor(user: Viewer, team: Team, kind: UnitKind): void {
    this.spawnUnit(team, kind, user);
  }

  private spawnUnit(team: Team, kind: UnitKind, user: Viewer | null): void {
    const mine = this.units.filter((u) => u.team === team && !u.dead);
    if (mine.length >= CONFIG.maxUnitsPerTeam) {
      if (kind === 'bot') return;
      const own = user ? mine.filter((u) => u.ownerId === user.id) : [];
      const pool = own.length ? own : mine.filter((u) => u.kind !== 'bot');
      const target = Phaser.Utils.Array.GetRandom(pool.length ? pool : mine);
      target.absorb(kind);
      this.floatText(target.x, target.y - target.radius - 10, '+', TEAM[team].css, 26);
      this.playSpawnSound(kind);
      return;
    }

    const lane = Phaser.Math.Between(0, LAYOUT.lanes.length - 1);
    const x = LAYOUT.lanes[lane] + Phaser.Math.Between(-LAYOUT.laneJitter, LAYOUT.laneJitter);
    const y = LAYOUT.spawn[team] + Phaser.Math.Between(-12, 12);
    const unit = new Unit(this, x, y, {
      team,
      kind,
      lane,
      ownerId: user?.id ?? null,
      name: user?.name,
      avatarKey: user ? this.avatars.get(user) : null,
    });
    unit.setDepth(D.field + y);
    this.units.push(unit);
    this.tweens.add({ targets: unit, scale: { from: 0, to: 1 }, duration: 220, ease: 'Back.out' });
    this.playSpawnSound(kind);
  }

  private playSpawnSound(kind: UnitKind): void {
    if (kind === 'giant') this.sfx.giant();
    else if (kind === 'strong' || kind === 'elite') this.sfx.strong();
    else if (kind === 'soldier') this.sfx.spawn();
  }

  // ===========================================================================
  // Gifts
  // ===========================================================================

  private giftEffect(name: string, coins: number): GiftEffect {
    return giftEffect(name, coins);
  }

  private applyGift(ev: Extract<GameEvent, { type: 'gift' }>): void {
    const team = this.teamOf(ev.user);
    const effect = this.giftEffect(ev.giftName, ev.coins);
    const boosted = this.isComeback(team);
    const n = ev.count * (boosted ? CONFIG.comebackGiftMultiplier : 1);

    const donor = this.donors.get(ev.user.id) ?? { name: ev.user.name, team, coins: 0 };
    donor.coins += ev.coins * ev.count;
    this.donors.set(ev.user.id, donor);
    this.refreshDonors();

    this.pushFeed(`🎁 ${ev.user.name}: ${ev.giftName} x${ev.count} → ${EFFECT_LABEL[effect](n)}`);
    // Instant pre-generated hype for the effect, then a short live "thank you {name}".
    const name = speakName(ev.user.name);
    if (effect !== 'strong') {
      this.voice.say(pick(LINES.hype[effect]), 'high');
      this.voice.say(fill(pick(LINES.giftThanks), { name }), 'high', 'cheer');
    } else {
      this.giftBuf.push({ name: ev.user.name, gift: ev.count > 1 ? `${ev.count} ${ev.giftName}` : ev.giftName });
    }
    if (effect !== 'strong' || ev.coins * ev.count >= 10) {
      this.showBanner(ev.user, team, `tặng ${ev.giftName} x${ev.count}`, EFFECT_LABEL[effect](n) + (boosted ? '  ⚡x2' : ''));
    }

    switch (effect) {
      case 'strong':
        for (let i = 0; i < Math.min(n, 120); i++) this.spawnFor(ev.user, team, 'strong');
        break;
      case 'giant':
        for (let i = 0; i < Math.min(n, 30); i++) this.spawnFor(ev.user, team, 'giant');
        break;
      case 'artillery': {
        const k = Math.min(n, CONFIG.maxStrikesPerGift);
        for (let i = 0; i < k; i++) this.time.delayedCall(i * 350, () => this.artillery(team, n / k));
        break;
      }
      case 'ultimate': {
        const k = Math.min(n, CONFIG.maxUltimatesPerGift);
        for (let i = 0; i < k; i++) this.time.delayedCall(i * 2600, () => this.meteorShower(team, n / k));
        break;
      }
    }
  }

  private artillery(team: Team, power: number): void {
    if (this.phase !== 'playing') return;
    const enemy = other(team);
    const foes = this.units.filter((u) => u.team === enemy && !u.dead);
    // Aim at the enemy unit closest to our base: the most dangerous cluster.
    const target = foes.length
      ? foes.reduce((a, b) => (Math.abs(b.y - LAYOUT.base[team]) < Math.abs(a.y - LAYOUT.base[team]) ? b : a))
      : null;
    const tx = target?.x ?? GAME_W / 2;
    const ty = target?.y ?? LAYOUT.base[enemy];

    const rock = this.add.image(GAME_W / 2, LAYOUT.base[team], 'rock1').setDepth(D.banner - 1);
    this.tweens.add({ targets: rock, angle: 540, duration: 550 });
    this.tweens.add({
      targets: rock,
      x: tx,
      y: ty,
      scale: { from: 2, to: 1 },
      duration: 550,
      ease: 'Quad.in',
      onComplete: () => {
        rock.destroy();
        playFx(this, 'explosion1', tx, ty - 20, 1.4, D.banner - 2);
        this.explode(tx, ty, TEAM[team].color, 20);
        this.sfx.boom();
        this.cameras.main.shake(180, 0.006);
        const { unitDamage, radius, baseDamage } = CONFIG.artillery;
        for (const u of foes) {
          if (!u.dead && Phaser.Math.Distance.Between(u.x, u.y, tx, ty) <= radius) this.hurt(u, unitDamage * power);
        }
        if (!target) this.damageBase(enemy, baseDamage * power);
      },
    });
  }

  /** Ultimate: the sky darkens and flaming rocks rain on every enemy, then one hits their castle. */
  private meteorShower(team: Team, power: number): void {
    if (this.phase !== 'playing') return;
    const enemy = other(team);
    this.sfx.ultimate();
    this.cameras.main.flash(250, 255, 170, 60);
    const dark = this.add.rectangle(0, 0, GAME_W, GAME_H, 0x1a0b00, 0).setOrigin(0).setDepth(D.banner - 3);
    this.tweens.add({ targets: dark, fillAlpha: 0.45, duration: 300, yoyo: true, hold: 1600, onComplete: () => dark.destroy() });

    const foes = this.units.filter((u) => u.team === enemy && !u.dead).slice(0, 40);
    // Extra meteors land on random spots of the enemy half so the shower always looks full.
    const spots = foes.map((u) => ({ x: u.x, y: u.y, unit: u as Unit | null }));
    const top = enemy === 'red' ? LAYOUT.spawn.red : GAME_H / 2;
    for (let i = spots.length; i < 12; i++) {
      spots.push({ x: Phaser.Math.Between(60, GAME_W - 60), y: Phaser.Math.Between(top, top + 280), unit: null });
    }
    spots.forEach((spot, i) =>
      this.time.delayedCall(200 + Math.random() * 1100, () =>
        this.meteor(spot.x, spot.y, 1, i % 3 === 0, () => {
          if (spot.unit && !spot.unit.dead) this.hurt(spot.unit, CONFIG.ultimate.unitDamage * power);
        }),
      ),
    );

    this.time.delayedCall(1600, () => {
      const y = LAYOUT.base[enemy];
      this.meteor(GAME_W / 2, y, 2.4, true, () => {
        if (this.phase !== 'playing') return;
        playFx(this, 'explosion2', GAME_W / 2 - 70, y, 1.6, D.banner - 2);
        playFx(this, 'explosion2', GAME_W / 2 + 70, y + 10, 1.6, D.banner - 2);
        this.cameras.main.shake(450, 0.016);
        this.damageBase(enemy, CONFIG.baseMaxHp * CONFIG.ultimate.baseDamageRatio * power);
      });
    });
  }

  private meteor(x: number, y: number, size: number, loud: boolean, onImpact: () => void): void {
    const fire = this.add.sprite(0, -18 * size, 'fx_fire').setScale(1.4 * size).setAngle(180);
    fire.play({ key: 'fx_fire', repeat: -1 });
    const rock = this.add.image(0, 0, 'rock2').setScale(0.9 * size);
    const m = this.add.container(x + 140, y - 700, [fire, rock]).setDepth(D.banner - 1).setAngle(20);
    this.tweens.add({
      targets: m,
      x,
      y,
      duration: 550,
      ease: 'Quad.in',
      onComplete: () => {
        m.destroy();
        playFx(this, 'explosion2', x, y - 30 * size, 1.1 * size, D.banner - 2);
        if (loud) this.sfx.boom();
        onImpact();
      },
    });
  }

  private triggerRage(team: Team): void {
    this.rageUntil[team] = this.time.now + CONFIG.rageMs;
    this.sfx.rage();
    this.pushFeed(`🔥 Phe ${TEAM[team].name} CUỒNG NỘ nhờ thả tim!`);
    this.voice.say(fill(pick(LINES.rage), { team: TEAM[team].name }));
    this.floatText(GAME_W / 2, team === 'red' ? 340 : 900, `🔥 ${TEAM[team].name} CUỒNG NỘ!`, TEAM[team].css, 44);
  }

  // ===========================================================================
  // Simulation
  // ===========================================================================

  update(time: number, delta: number): void {
    this.host.tick(time, this.voice.level());
    if (this.phase === 'intermission') {
      const left = Math.max(0, Math.ceil((this.intermissionEndsAt - time) / 1000));
      this.overlayCountdown.setText(`Ván mới sau ${left}s`);
      if (time >= this.intermissionEndsAt) this.startRound();
      return;
    }

    this.simulate(time, Math.min(delta, 100) / 1000);
    this.spawnBots(time);

    const left = Math.max(0, this.roundEndsAt - time);
    this.timerText.setText(formatTime(left)).setColor(left < 30_000 ? '#ff6b6b' : '#ffffff');
    this.refreshHud();
    this.hostTick(time, left);
    if (left <= 0) this.endRound(this.leader());
  }

  /**
   * Speaks for the crowd at most once every few seconds and only when the host is free:
   * a big wave of joins becomes one pre-generated line, otherwise one name or one comment
   * is picked from what arrived since the last time. Everything else is dropped.
   */
  private crowdTalk(time: number): void {
    if (time < this.nextCrowdTalkAt || this.voice.busy()) return;
    this.nextCrowdTalkAt = time + CONFIG.voiceCrowdGapMs;

    const joins = this.joinBuf.red.length + this.joinBuf.blue.length;
    const thanks = this.thankBuf;
    const chat = this.chatBuf;
    const joinBuf = this.joinBuf;
    this.joinBuf = { red: [], blue: [] };
    this.thankBuf = [];
    this.chatBuf = [];

    const gifts = this.giftBuf;
    this.giftBuf = [];

    if (gifts.length >= 3) {
      this.voice.say(pick(LINES.giftWave), 'normal', 'cheer');
    } else if (gifts.length) {
      const g = gifts[0];
      this.voice.say(fill(pick(LINES.giftSmall), { name: speakName(g.name), gift: g.gift }), 'normal', 'cheer');
    } else if (joins >= 3) {
      const team: Team = joinBuf.red.length >= joinBuf.blue.length ? 'red' : 'blue';
      this.voice.say(fill(pick(LINES.joinWave), { team: TEAM[team].name }), 'normal');
    } else if (thanks.length) {
      const t = pick(thanks);
      if (thanks.length >= 3) this.voice.say(pick(LINES.thanksWave), 'normal', 'cheer');
      else this.voice.say(fill(pick(t.kind === 'follow' ? LINES.follow : LINES.share), { name: speakName(t.name) }), 'normal', 'cheer');
    } else if (chat.length) {
      // Prefer a meaningful message over "haha"/"gg".
      const good = chat.filter((c) => c.text.trim().length >= 6);
      const c = pick(good.length ? good : chat);
      this.voice.say(fill(pick(LINES.comment), { name: speakName(c.name), text: c.text.slice(0, 80) }), 'low');
    } else if (joins > 0) {
      const team: Team = joinBuf.red.length ? 'red' : 'blue';
      this.voice.say(fill(pick(LINES.join), { name: speakName(joinBuf[team][0]), team: TEAM[team].name }), 'low');
    }
  }

  /** Spoken guidance and colour commentary that is not tied to one viewer event. */
  private hostTick(time: number, left: number): void {
    for (const t of ['red', 'blue'] as const) {
      if (!this.comebackSaid[t] && this.isComeback(t)) {
        this.comebackSaid[t] = true;
        this.voice.say(fill(pick(LINES.comeback), { team: TEAM[t].name }), 'high', 'worried');
      }
    }
    if (!this.lastSecondsSaid && left <= 30_000) {
      this.lastSecondsSaid = true;
      this.voice.say(pick(LINES.lastSeconds), 'high');
    }
    for (const t of ['red', 'blue'] as const) {
      if (!this.halfSaid[t] && this.baseHp[t] <= CONFIG.baseMaxHp / 2) {
        this.halfSaid[t] = true;
        this.voice.say(fill(pick(LINES.baseHalf), { team: TEAM[t].name }), 'high', 'worried');
      }
    }
    // Lead changes only count once the gap is meaningful, so a see-saw does not spam.
    const gap = Math.abs(this.baseHp.red - this.baseHp.blue);
    const lead = gap > CONFIG.baseMaxHp * 0.05 ? this.leader() : this.lastLeader;
    if (lead && lead !== this.lastLeader) {
      if (this.lastLeader) this.voice.say(fill(pick(LINES.leadChange), { team: TEAM[lead].name }), 'high');
      this.lastLeader = lead;
    }
    this.crowdTalk(time);
    // Colour commentary on the fighting every so often.
    if (time >= this.nextBattleTalkAt) {
      this.nextBattleTalkAt = time + 14_000 + Math.random() * 8_000;
      const count = { red: 0, blue: 0 };
      for (const u of this.units) if (!u.dead) count[u.team]++;
      const big = count.red > count.blue * 1.6 ? 'red' : count.blue > count.red * 1.6 ? 'blue' : null;
      if (big && count[big] >= 8) this.voice.say(fill(pick(LINES.push), { team: TEAM[big].name }));
      else if (count.red + count.blue >= 10) this.voice.say(pick(LINES.clash));
    }
    if (!this.quietSaid && time - this.lastCommentAt > 40_000) {
      this.quietSaid = true;
      this.voice.say(pick(LINES.quiet));
    }
    if (time >= this.nextHowToAt) {
      this.nextHowToAt = time + 75_000;
      this.voice.say(pick(LINES.howTo));
    }
  }

  private simulate(time: number, dt: number): void {
    // Bucket living units by lane and side for cheap nearest-enemy lookups.
    const lanes = LAYOUT.lanes.map(() => ({ red: [] as Unit[], blue: [] as Unit[] }));
    for (const u of this.units) if (!u.dead) lanes[u.lane][u.team].push(u);

    for (const u of this.units) {
      if (u.dead) continue;
      const dir = LAYOUT.dir[u.team];
      const mult = this.isRaging(u.team) ? CONFIG.rageMultiplier : 1;
      const ready = time - u.lastAttack >= u.cooldownMs / mult;
      u.animSpeed = mult;

      let target: Unit | null = null;
      let best = Infinity;
      for (const e of lanes[u.lane][other(u.team)]) {
        if (e.dead) continue;
        const ahead = (e.y - u.y) * dir;
        const reach = u.radius * u.scale + e.radius * e.scale + u.range;
        if (ahead < -reach) continue; // already behind us
        const dist = Math.abs(e.y - u.y);
        if (dist <= reach && dist < best) {
          best = dist;
          target = e;
        }
      }

      if (target) {
        if (ready) {
          u.lastAttack = time;
          u.strike();
          if (u.ranged) this.shootArrow(u, target, u.dmg * mult);
          else {
            this.hurt(target, u.dmg * mult);
            this.sfx.hit();
          }
        } else u.hold();
      } else if ((u.y - LAYOUT.siege[u.team]) * dir >= 0) {
        if (ready) {
          u.lastAttack = time;
          u.strike();
          this.damageBase(other(u.team), u.dmg * mult);
        } else u.hold();
      } else {
        u.run();
        u.y += dir * u.speed * mult * dt;
        u.setDepth(D.field + u.y);
      }
    }

    if (this.units.some((u) => u.dead)) this.units = this.units.filter((u) => !u.dead);
  }

  private spawnBots(time: number): void {
    if (time < this.nextBotAt) return;
    const online = this.conn.state === 'connected' && this.socketOpen;
    this.nextBotAt = time + (online ? CONFIG.botIntervalMs : CONFIG.botIntervalOfflineMs);
    for (const team of TEAMS) {
      if (this.units.filter((u) => u.team === team).length < 20) this.spawnUnit(team, 'bot', null);
    }
  }

  private shootArrow(from: Unit, to: Unit, damage: number): void {
    const sx = from.x;
    const sy = from.y - 30;
    const arrow = this.add
      .image(sx, sy, `${from.team}_arrow`)
      .setScale(0.6)
      .setDepth(D.field + Math.max(from.y, to.y) + 1)
      .setRotation(Phaser.Math.Angle.Between(sx, sy, to.x, to.y - 20));
    this.tweens.add({
      targets: arrow,
      x: to.x,
      y: to.y - 20,
      duration: 220,
      onComplete: () => {
        arrow.destroy();
        if (!to.dead) {
          this.hurt(to, damage);
          this.sfx.hit();
        }
      },
    });
  }

  private hurt(u: Unit, amount: number): void {
    if (!u.takeDamage(amount)) return;
    this.explode(u.x, u.y - 20, TEAM[u.team].color, u.kind === 'giant' ? 24 : 6);
    playFx(this, 'dust', u.x, u.y - 10, u.kind === 'giant' ? 2.2 : 1.2, D.field + u.y + 1);
    this.tweens.killTweensOf(u);
    u.fall(() => u.destroy());
  }

  private damageBase(team: Team, amount: number): void {
    if (this.phase !== 'playing') return;
    this.baseHp[team] = Math.max(0, this.baseHp[team] - amount);
    const castle = this.castles[team];
    castle.setTintFill(0xffffff);
    this.time.delayedCall(70, () => castle.clearTint());
    this.sfx.baseHit();
    const now = this.time.now;
    if (now >= this.nextBaseHitTalkAt && this.baseHp[team] > 0) {
      this.nextBaseHitTalkAt = now + 25_000;
      this.voice.say(fill(pick(LINES.baseHit), { team: TEAM[team].name }), 'normal', 'worried');
    }
    if (this.baseHp[team] <= 0) this.endRound(other(team));
  }

  // ===========================================================================
  // Rounds
  // ===========================================================================

  private startRound(): void {
    for (const u of this.units) {
      this.tweens.killTweensOf(u);
      u.destroy();
    }
    this.units = [];
    this.round++;
    this.phase = 'playing';
    this.roundEndsAt = this.time.now + CONFIG.roundSeconds * 1000;
    this.baseHp = { red: CONFIG.baseMaxHp, blue: CONFIG.baseMaxHp };
    this.likes = { red: 0, blue: 0 };
    this.rageUntil = { red: 0, blue: 0 };
    this.donors.clear();
    this.lastComment.clear();
    this.overlay?.setVisible(false);
    this.refreshDonors();
    this.scoreText?.setText(this.scoreLine());
    this.comebackSaid = { red: false, blue: false };
    this.lastSecondsSaid = false;
    this.halfSaid = { red: false, blue: false };
    this.lastLeader = null;
    this.nextBattleTalkAt = this.time.now + 20_000;
    this.chatBuf = [];
    this.thankBuf = [];
    this.lastCommentAt = this.time.now;
    this.nextHowToAt = this.time.now + 45_000;
    this.voice.say(fill(pick(LINES.roundStart), { n: this.round }), 'high');

    const queued = this.queued;
    this.queued = [];
    queued.forEach(({ event, source }, i) => this.time.delayedCall(400 + i * 300, () => this.handleEvent(event, source)));
  }

  private endRound(winner: Team | null): void {
    if (this.phase !== 'playing') return;
    this.phase = 'intermission';
    this.intermissionEndsAt = this.time.now + CONFIG.intermissionSeconds * 1000;
    if (winner) this.wins[winner]++;
    this.sfx.win();
    this.voice.say(winner ? fill(pick(LINES.roundEnd), { team: TEAM[winner].name }) : pick(LINES.draw), 'high', 'cheer');

    const top = [...this.donors.values()].sort((a, b) => b.coins - a.coins).slice(0, 3);
    const medals = ['🥇', '🥈', '🥉'];
    if (top[0]) this.voice.say(fill(pick(LINES.topDonor), { name: speakName(top[0].name) }), 'high', 'cheer');
    const lines = top.length
      ? ['🏆 VINH DANH NGƯỜI TẶNG QUÀ', '', ...top.map((d, i) => `${medals[i]} ${truncate(d.name, 16)} (${TEAM[d.team].name}) — ${d.coins} xu`)]
      : ['Ván này chưa có ai tặng quà…', 'Ván sau là cơ hội của bạn! 🎁'];
    lines.push('', '💬 Comment 1 vào ĐỎ · 2 vào XANH cho ván sau');

    this.overlayTitle
      .setText(winner ? `PHE ${TEAM[winner].name} THẮNG!` : 'HÒA!')
      .setColor(winner ? TEAM[winner].css : '#ffd166');
    this.overlayBody.setText(lines.join('\n'));
    this.overlay.setVisible(true).setAlpha(0);
    this.tweens.add({ targets: this.overlay, alpha: 1, duration: 300 });
    this.tweens.add({ targets: this.overlayTitle, scale: { from: 0.4, to: 1 }, duration: 500, ease: 'Back.out' });

    for (const u of this.units) this.tweens.add({ targets: u, alpha: 0.25, duration: 600 });
    this.scoreText.setText(this.scoreLine());

    // Sides are chosen per round, so the next round starts with fresh teams.
    this.teams.clear();
    this.members = { red: 0, blue: 0 };
  }

  private scoreLine(): string {
    return `Ván ${this.round} · ĐỎ ${this.wins.red} – ${this.wins.blue} XANH`;
  }

  // ===========================================================================
  // Drawing
  // ===========================================================================

  private drawField(): void {
    // Frame 10 of the tileset is the plain grass in the middle of the first island.
    this.add.tileSprite(0, 0, GAME_W, GAME_H, 'tilemap', 10).setOrigin(0).setDepth(-10);

    const g = this.add.graphics().setDepth(-9);
    g.lineStyle(2, 0x000000, 0.08);
    for (const x of LAYOUT.lanes) {
      for (let y = LAYOUT.spawn.red; y < LAYOUT.spawn.blue; y += 28) g.lineBetween(x, y, x, y + 14);
    }
    g.lineStyle(3, 0xffffff, 0.25).lineBetween(30, GAME_H / 2, GAME_W - 30, GAME_H / 2);

    // Bushes and rocks along both edges, placed the same way every time.
    const rnd = new Phaser.Math.RandomDataGenerator(['tiktok-live-battle']);
    for (let y = 380; y < 880; y += 95) {
      for (const x of [rnd.between(18, 40), rnd.between(GAME_W - 40, GAME_W - 18)]) {
        if (rnd.frac() < 0.65) {
          const b = this.add.sprite(x, y, 'bush').setScale(0.55).setDepth(D.field + y);
          b.play({ key: 'bush', startFrame: rnd.between(0, 7) });
        } else {
          this.add.image(x, y, rnd.pick(['rock1', 'rock2'])).setScale(0.8).setDepth(D.field + y);
        }
      }
    }

    this.castles = {} as PerTeam<Phaser.GameObjects.Image>;
    for (const team of TEAMS) {
      const y = LAYOUT.base[team];
      // Units north of a castle walk behind it, units south of it in front.
      const depth = D.field + y + 60;
      for (const dx of [-215, 215]) {
        this.add.image(GAME_W / 2 + dx, y - 10, `${team}_tower`).setScale(0.6).setDepth(depth);
      }
      this.castles[team] = this.add.image(GAME_W / 2, y, `${team}_castle`).setScale(0.72).setDepth(depth);
    }
  }

  private drawHud(): void {
    const hud = <T extends { setDepth(value: number): T }>(o: T): T => o.setDepth(D.hud);

    hud(this.add.rectangle(0, 0, GAME_W, 150, 0x000000, 0.45).setOrigin(0));
    hud(this.add.rectangle(0, 1075, GAME_W, GAME_H - 1075, 0x000000, 0.4).setOrigin(0));

    const barW = 280;
    const barX: PerTeam<number> = { red: 20, blue: GAME_W - 20 - barW };
    const mk = <T>(fn: (t: Team) => T): PerTeam<T> => ({ red: fn('red'), blue: fn('blue') });

    mk((t) => hud(this.add.rectangle(barX[t], 22, barW, 30, 0x000000, 0.6).setOrigin(0).setStrokeStyle(2, 0xffffff, 0.5)));
    this.hpBars = mk((t) => hud(this.add.rectangle(barX[t] + 2, 24, barW - 4, 26, TEAM[t].color).setOrigin(0)));
    this.hpLabels = mk((t) => hud(this.add.text(barX[t] + barW / 2, 37, '', text(17)).setOrigin(0.5)));
    mk((t) => hud(this.add.rectangle(barX[t], 60, barW, 10, 0x000000, 0.6).setOrigin(0)));
    this.likeBars = mk((t) => hud(this.add.rectangle(barX[t], 60, 0, 10, 0xffd166).setOrigin(0)));
    this.likeLabels = mk((t) => hud(this.add.text(barX[t] + barW / 2, 82, '', text(14, '#ffd166')).setOrigin(0.5)));
    this.flags = mk((t) => hud(this.add.text(barX[t] + barW / 2, 106, '', text(18, '#ffd166')).setOrigin(0.5)));

    this.timerText = hud(this.add.text(GAME_W / 2, 38, '4:00', text(36)).setOrigin(0.5));
    this.scoreText = hud(this.add.text(GAME_W / 2, 78, this.scoreLine(), text(14, '#dddddd')).setOrigin(0.5));
    hud(
      this.add
        .text(GAME_W / 2, 135, '💬 Comment 1 vào ĐỎ · 2 vào XANH   🎁 Quà = lính mạnh', text(19))
        .setOrigin(0.5),
    );

    this.feedText = hud(this.add.text(20, 1088, '', { ...text(17), lineSpacing: 6, wordWrap: { width: 300 } }));
    this.donorText = hud(this.add.text(330, 1088, '', { ...text(17, '#ffd166'), lineSpacing: 6 }));
    this.connText = hud(this.add.text(GAME_W - 12, GAME_H - 8, '', text(13, '#aaaaaa', false)).setOrigin(1, 1));

    this.warningText = this.add.text(0, 0, '', { ...text(22), align: 'center' }).setOrigin(0.5);
    const warnBg = this.add.rectangle(0, 0, 640, 80, 0xb00020, 0.85).setStrokeStyle(3, 0xffffff, 0.8);
    this.warning = this.add.container(GAME_W / 2, 610, [warnBg, this.warningText]).setDepth(D.overlay - 1).setVisible(false);
    this.tweens.add({ targets: this.warning, alpha: { from: 1, to: 0.55 }, duration: 700, yoyo: true, repeat: -1 });

    const dim = this.add.rectangle(0, 0, GAME_W, GAME_H, 0x000000, 0.72).setOrigin(0);
    this.overlayTitle = this.add.text(GAME_W / 2, 430, '', text(64)).setOrigin(0.5);
    this.overlayBody = this.add
      .text(GAME_W / 2, 520, '', { ...text(24), align: 'center', lineSpacing: 10 })
      .setOrigin(0.5, 0);
    this.overlayCountdown = this.add.text(GAME_W / 2, 900, '', text(28, '#ffd166')).setOrigin(0.5);
    this.overlay = this.add
      .container(0, 0, [dim, this.overlayTitle, this.overlayBody, this.overlayCountdown])
      .setDepth(D.overlay)
      .setVisible(false);

    this.refreshDonors();
  }

  private refreshHud(): void {
    for (const t of TEAMS) {
      const ratio = this.baseHp[t] / CONFIG.baseMaxHp;
      this.hpBars[t].width = 276 * ratio;
      this.hpLabels[t].setText(`${TEAM[t].name}  ${Math.ceil(this.baseHp[t])}`);
      this.likeBars[t].width = 280 * (this.likes[t] / CONFIG.likesPerRage);
      this.likeLabels[t].setText(`❤️ ${this.likes[t]}/${CONFIG.likesPerRage} · 👥 ${this.members[t]}`);
      const flags: string[] = [];
      if (this.isRaging(t)) flags.push('🔥 CUỒNG NỘ');
      if (this.isComeback(t)) flags.push('⚡ QUÀ x2');
      this.flags[t].setText(flags.join('  '));
    }
  }

  private refreshDonors(): void {
    if (!this.donorText) return;
    const top = [...this.donors.values()].sort((a, b) => b.coins - a.coins).slice(0, 5);
    const lines = ['🏆 TOP QUÀ VÁN NÀY'];
    if (!top.length) lines.push('Chưa có ai…');
    top.forEach((d, i) => lines.push(`${i + 1}. ${truncate(d.name, 11)} ${d.coins}xu`));
    this.donorText.setText(lines.join('\n'));
  }

  private refreshConnection(): void {
    if (!this.connText) return;
    const { state, username } = this.conn;
    const label: Record<ConnStatus['state'], string> = {
      idle: 'CHẾ ĐỘ DEMO (chưa nối TikTok)',
      connecting: `Đang nối @${username}…`,
      connected: `● LIVE @${username}`,
      reconnecting: `Đang nối lại @${username}…`,
      ended: 'Phiên live đã kết thúc',
    };
    this.connText
      .setText(this.socketOpen ? label[state] : 'Mất kết nối máy chủ game')
      .setColor(state === 'connected' && this.socketOpen ? '#7bed9f' : '#aaaaaa');

    let warn: string | null = null;
    if (!this.socketOpen) warn = '⚠ Mất kết nối máy chủ game\nđang kết nối lại…';
    else if (this.everConnected && (state === 'reconnecting' || state === 'connecting'))
      warn = '⚠ Mất kết nối TikTok\nđang kết nối lại…';
    this.warning.setVisible(warn !== null);
    if (warn) this.warningText.setText(warn);
  }

  private pushFeed(line: string): void {
    this.feed.push(truncate(line, 40));
    if (this.feed.length > FEED_LINES) this.feed.shift();
    this.feedText.setText(this.feed.join('\n'));
  }

  private showBanner(user: Viewer, team: Team, action: string, effect: string): void {
    if (this.bannerQueue.length >= 5) return;
    this.bannerQueue.push(() => {
      // A low strip right under the HUD, over the red castle, so the battlefield stays visible.
      const bg = this.add.rectangle(0, 0, 690, 104, TEAM[team].dark, 0.92).setStrokeStyle(4, 0xffd166);
      const avatarKey = this.avatars.get(user);
      const tx = avatarKey ? 40 : 0;
      const head = this.add.text(tx, -22, `🎁 ${truncate(user.name, 16)} ${action}`, text(28, '#ffd166')).setOrigin(0.5);
      const fx = this.add.text(tx, 22, `→ ${effect}`, text(30)).setOrigin(0.5);
      const parts: Phaser.GameObjects.GameObject[] = [bg, head, fx];
      if (avatarKey) parts.push(this.add.image(-290, 0, avatarKey).setDisplaySize(76, 76));
      const box = this.add.container(GAME_W / 2, 212, parts).setDepth(D.banner).setScale(0.3).setAlpha(0);
      this.tweens.chain({
        targets: box,
        tweens: [
          { scale: 1, alpha: 1, duration: 250, ease: 'Back.out' },
          { scale: 1, duration: 1300 },
          { alpha: 0, y: 190, duration: 250 },
        ],
        onComplete: () => {
          box.destroy();
          this.bannerBusy = false;
          this.nextBanner();
        },
      });
    });
    this.nextBanner();
  }

  private nextBanner(): void {
    if (this.bannerBusy) return;
    const show = this.bannerQueue.shift();
    if (!show) return;
    this.bannerBusy = true;
    show();
  }

  private explode(x: number, y: number, tint: number, count: number): void {
    const p = this.add
      .particles(x, y, 'spark', {
        speed: { min: 60, max: 260 },
        lifespan: 500,
        scale: { start: 0.8, end: 0 },
        tint: [tint, 0xffffff, 0xffd166],
        emitting: false,
      })
      .setDepth(D.banner - 2);
    p.explode(count);
    this.time.delayedCall(700, () => p.destroy());
  }

  private floatText(x: number, y: number, s: string, color: string, size: number): void {
    const t = this.add.text(x, y, s, text(size, color)).setOrigin(0.5).setDepth(D.banner - 1);
    this.tweens.add({ targets: t, y: y - 50, alpha: 0, duration: 900, onComplete: () => t.destroy() });
  }
}

/** Display names are often full of symbols; read only the letters and digits. */
function speakName(name: string): string {
  const s = name.replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 24);
  return s || 'bạn';
}

function parseTeam(comment: string): Team | null {
  const word = comment
    .trim()
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)[0];
  if (word === '1' || word === 'do' || word === 'red') return 'red';
  if (word === '2' || word === 'xanh' || word === 'blue') return 'blue';
  return null;
}

function formatTime(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
