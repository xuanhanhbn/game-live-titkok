// Copies the sprites the game uses out of the Tiny Swords (Free Pack) download into
// public/assets/ts with short, stable names. The pack's license forbids redistributing
// its files, so both folders are git-ignored: run `npm run assets` after downloading.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pack = fs
  .readdirSync(path.join(root, 'assets-src'), { withFileTypes: true })
  .find((d) => d.isDirectory() && d.name.startsWith('Tiny Swords'));
if (!pack) {
  console.error('Không thấy thư mục "Tiny Swords (Free Pack)" trong assets-src/.');
  process.exit(1);
}
const src = path.join(root, 'assets-src', pack.name);
const out = path.join(root, 'public', 'assets', 'ts');

const files = {};
for (const [team, dir] of [['red', 'Red'], ['blue', 'Blue']]) {
  const u = `Units/${dir} Units`;
  Object.assign(files, {
    [`${team}/pawn_idle.png`]: `${u}/Pawn/Pawn_Idle Knife.png`,
    [`${team}/pawn_run.png`]: `${u}/Pawn/Pawn_Run Knife.png`,
    [`${team}/pawn_attack.png`]: `${u}/Pawn/Pawn_Interact Knife.png`,
    [`${team}/warrior_idle.png`]: `${u}/Warrior/Warrior_Idle.png`,
    [`${team}/warrior_run.png`]: `${u}/Warrior/Warrior_Run.png`,
    [`${team}/warrior_attack.png`]: `${u}/Warrior/Warrior_Attack1.png`,
    [`${team}/warrior_attack2.png`]: `${u}/Warrior/Warrior_Attack2.png`,
    [`${team}/archer_idle.png`]: `${u}/Archer/Archer_Idle.png`,
    [`${team}/archer_run.png`]: `${u}/Archer/Archer_Run.png`,
    [`${team}/archer_attack.png`]: `${u}/Archer/Archer_Shoot.png`,
    [`${team}/arrow.png`]: `${u}/Archer/Arrow.png`,
    [`${team}/lancer_idle.png`]: `${u}/Lancer/Lancer_Idle.png`,
    [`${team}/lancer_run.png`]: `${u}/Lancer/Lancer_Run.png`,
    [`${team}/lancer_attack.png`]: `${u}/Lancer/Lancer_${team === 'red' ? 'Down' : 'Up'}_Attack.png`,
    [`${team}/castle.png`]: `Buildings/${dir} Buildings/Castle.png`,
    [`${team}/tower.png`]: `Buildings/${dir} Buildings/Tower.png`,
  });
}
Object.assign(files, {
  'fx/explosion1.png': 'Particle FX/Explosion_01.png',
  'fx/explosion2.png': 'Particle FX/Explosion_02.png',
  'fx/fire.png': 'Particle FX/Fire_01.png',
  'fx/dust.png': 'Particle FX/Dust_01.png',
  'terrain/tilemap.png': 'Terrain/Tileset/Tilemap_color1.png',
  'terrain/bush.png': 'Terrain/Decorations/Bushes/Bushe1.png',
  'terrain/rock1.png': 'Terrain/Decorations/Rocks/Rock1.png',
  'terrain/rock2.png': 'Terrain/Decorations/Rocks/Rock2.png',
  'terrain/cloud.png': 'Terrain/Decorations/Clouds/Clouds_01.png',
});

let missing = 0;
for (const [to, from] of Object.entries(files)) {
  const a = path.join(src, from);
  if (!fs.existsSync(a)) {
    console.error(`Thiếu: ${from}`);
    missing++;
    continue;
  }
  fs.mkdirSync(path.dirname(path.join(out, to)), { recursive: true });
  fs.copyFileSync(a, path.join(out, to));
}
console.log(`Đã chép ${Object.keys(files).length - missing} file vào public/assets/ts`);
process.exit(missing ? 1 : 0);
