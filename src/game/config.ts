// Every balance number lives here so the game can be tuned without touching logic.

export type Team = 'red' | 'blue';
export type UnitKind = 'bot' | 'soldier' | 'elite' | 'strong' | 'giant';
export type GiftEffect = 'strong' | 'giant' | 'artillery' | 'ultimate';

export const GAME_W = 720;
export const GAME_H = 1280;

export interface UnitStats {
  hp: number;
  dmg: number;
  /** pixels per second */
  speed: number;
  /** attack reach beyond both bodies, in pixels */
  range: number;
  radius: number;
  cooldownMs: number;
}

export const CONFIG = {
  roundSeconds: 240,
  intermissionSeconds: 15,
  baseMaxHp: 10000,

  /** Beyond this many units on one side, new units merge into existing ones instead. */
  maxUnitsPerTeam: 60,

  commentCooldownMs: 3000,
  shareCooldownMs: 15000,

  /** Likes a team must collect to trigger a short rage boost. */
  likesPerRage: 100,
  rageMs: 8000,
  rageMultiplier: 1.3,

  /** A side whose base is below this share of its HP gets gift effects multiplied. */
  comebackHpRatio: 0.25,
  comebackGiftMultiplier: 2,

  /** Filler units that keep the field alive when chat is quiet or the connection drops. */
  botIntervalMs: 4000,
  botIntervalOfflineMs: 2000,

  /** Minimum price (coins, of ONE gift) for each effect. Anything from 1 coin is 'strong'. */
  giftTiers: { giant: 10, artillery: 30, ultimate: 100 },
  /** Force a specific effect for a gift by its exact TikTok name, e.g. { Rose: 'strong' }. */
  giftOverrides: {} as Record<string, GiftEffect>,
  /** Caps so one huge streak cannot freeze the game; the rest is folded into the last one. */
  maxStrikesPerGift: 8,
  maxUltimatesPerGift: 4,

  /** The voice host reads the crowd (joins, comments, follows) at most this often. */
  voiceCrowdGapMs: 7000,

  units: {
    bot: { hp: 40, dmg: 6, speed: 42, range: 6, radius: 12, cooldownMs: 900 },
    soldier: { hp: 70, dmg: 9, speed: 46, range: 8, radius: 16, cooldownMs: 800 },
    elite: { hp: 130, dmg: 14, speed: 46, range: 150, radius: 16, cooldownMs: 900 },
    strong: { hp: 260, dmg: 22, speed: 52, range: 22, radius: 18, cooldownMs: 750 },
    giant: { hp: 1400, dmg: 65, speed: 30, range: 16, radius: 34, cooldownMs: 1100 },
  } satisfies Record<UnitKind, UnitStats>,

  artillery: { unitDamage: 180, radius: 170, baseDamage: 90 },
  ultimate: { unitDamage: 700, baseDamageRatio: 0.12 },
} as const;

export const TEAM = {
  red: { name: 'ĐỎ', color: 0xff4757, css: '#ff4757', dark: 0xa3172a, keyword: '1' },
  blue: { name: 'XANH', color: 0x3d8bff, css: '#3d8bff', dark: 0x1a4fa8, keyword: '2' },
} as const;

export const other = (t: Team): Team => (t === 'red' ? 'blue' : 'red');

// Vertical 9:16 layout: red base on top marching down, blue base at the bottom marching up.
export const LAYOUT = {
  lanes: [150, 360, 570],
  laneJitter: 34,
  /** castle centre */
  base: { red: 250, blue: 985 },
  /** feet position where new units appear, at the castle gate */
  spawn: { red: 350, blue: 905 },
  /** y a unit must reach to start hitting the enemy base */
  siege: { red: 880, blue: 365 },
  dir: { red: 1, blue: -1 },
} as const;

export const FONT = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';

/** Which effect a gift triggers: an override by exact name wins, otherwise its coin price. */
export function giftEffect(name: string, coins: number): GiftEffect {
  const forced = CONFIG.giftOverrides[name];
  if (forced) return forced;
  const t = CONFIG.giftTiers;
  if (coins >= t.ultimate) return 'ultimate';
  if (coins >= t.artillery) return 'artillery';
  if (coins >= t.giant) return 'giant';
  return 'strong';
}
