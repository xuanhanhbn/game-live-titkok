import Phaser from 'phaser';
import type { Team, UnitKind } from './config.ts';

// Sprites come from the Tiny Swords (Free Pack) by Pixel Frog, copied by `npm run assets`.
const BASE = 'assets/ts';

export type Sheet = 'pawn' | 'warrior' | 'archer' | 'lancer';
export type Action = 'idle' | 'run' | 'attack' | 'attack2';

interface SheetInfo {
  frame: number;
  /** frames per action, as measured in the pack */
  actions: Partial<Record<Action, number>>;
  /** feet position inside the frame, as a fraction of the frame */
  origin: [number, number];
  /** pixels from the feet to the top of the head, in frame pixels */
  height: number;
}

export const SHEETS: Record<Sheet, SheetInfo> = {
  pawn: { frame: 192, actions: { idle: 8, run: 6, attack: 4 }, origin: [0.52, 0.71], height: 76 },
  warrior: { frame: 192, actions: { idle: 8, run: 6, attack: 4, attack2: 4 }, origin: [0.52, 0.71], height: 90 },
  archer: { frame: 192, actions: { idle: 6, run: 4, attack: 8 }, origin: [0.5, 0.71], height: 90 },
  lancer: { frame: 320, actions: { idle: 12, run: 6, attack: 3 }, origin: [0.46, 0.625], height: 150 },
};

export interface Look {
  sheet: Sheet;
  scale: number;
}

/** Which character each unit tier uses, and how big it is drawn. */
export const LOOKS: Record<UnitKind, Look> = {
  bot: { sheet: 'pawn', scale: 0.42 },
  soldier: { sheet: 'warrior', scale: 0.55 },
  elite: { sheet: 'archer', scale: 0.55 },
  strong: { sheet: 'lancer', scale: 0.5 },
  giant: { sheet: 'warrior', scale: 1.15 },
};

export const FX = {
  explosion1: { frame: 192, frames: 8 },
  explosion2: { frame: 192, frames: 10 },
  fire: { frame: 64, frames: 8 },
  dust: { frame: 64, frames: 8 },
} as const;
export type FxKey = keyof typeof FX;

export const animKey = (team: Team, sheet: Sheet, action: Action) => `${team}_${sheet}_${action}`;

const PIXEL_KEYS: string[] = [];

export function preloadSprites(scene: Phaser.Scene): void {
  const sheet = (key: string, url: string, size: number, height = size) => {
    scene.load.spritesheet(key, `${BASE}/${url}`, { frameWidth: size, frameHeight: height });
    PIXEL_KEYS.push(key);
  };
  const image = (key: string, url: string) => {
    scene.load.image(key, `${BASE}/${url}`);
    PIXEL_KEYS.push(key);
  };

  for (const team of ['red', 'blue'] as Team[]) {
    for (const [name, info] of Object.entries(SHEETS) as [Sheet, SheetInfo][]) {
      for (const action of Object.keys(info.actions) as Action[]) {
        sheet(animKey(team, name, action), `${team}/${name}_${action}.png`, info.frame);
      }
    }
    image(`${team}_arrow`, `${team}/arrow.png`);
    image(`${team}_castle`, `${team}/castle.png`);
    image(`${team}_tower`, `${team}/tower.png`);
  }
  for (const [key, info] of Object.entries(FX)) sheet(`fx_${key}`, `fx/${key}.png`, info.frame);
  sheet('tilemap', 'terrain/tilemap.png', 64);
  sheet('bush', 'terrain/bush.png', 128);
  image('rock1', 'terrain/rock1.png');
  image('rock2', 'terrain/rock2.png');
}

export function createAnimations(scene: Phaser.Scene): void {
  // Keep pixel art crisp while text and generated shapes stay smooth.
  for (const key of PIXEL_KEYS) scene.textures.get(key).setFilter(Phaser.Textures.FilterMode.NEAREST);

  const make = (key: string, frameRate: number, repeat: number) => {
    if (scene.anims.exists(key)) return;
    scene.anims.create({ key, frames: scene.anims.generateFrameNumbers(key), frameRate, repeat });
  };
  for (const team of ['red', 'blue'] as Team[]) {
    for (const [name, info] of Object.entries(SHEETS) as [Sheet, SheetInfo][]) {
      for (const action of Object.keys(info.actions) as Action[]) {
        const attack = action.startsWith('attack');
        make(animKey(team, name, action), attack ? 12 : 10, attack ? 0 : -1);
      }
    }
  }
  for (const key of Object.keys(FX)) make(`fx_${key}`, 14, 0);
  make('bush', 8, -1);
}

/** Plays a one-shot effect animation and removes it when done. */
export function playFx(scene: Phaser.Scene, key: FxKey, x: number, y: number, scale = 1, depth = 0): Phaser.GameObjects.Sprite {
  const s = scene.add.sprite(x, y, `fx_${key}`).setScale(scale).setDepth(depth);
  s.play(`fx_${key}`);
  s.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => s.destroy());
  return s;
}
