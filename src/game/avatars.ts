import Phaser from 'phaser';
import type { Viewer } from '../shared/protocol.ts';

const SIZE = 64;

/** Loads viewer avatars through the server proxy and caches them as round textures. */
export class AvatarCache {
  private pending = new Set<string>();
  private failed = new Set<string>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly onReady: (userId: string, key: string) => void,
  ) {}

  key(userId: string): string {
    return `av_${userId}`;
  }

  /** Returns the texture key if the avatar is ready; otherwise starts loading it. */
  get(user: Viewer): string | null {
    const key = this.key(user.id);
    if (this.scene.textures.exists(key)) return key;
    if (!user.avatar || this.pending.has(user.id) || this.failed.has(user.id)) return null;

    this.pending.add(user.id);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.pending.delete(user.id);
      if (this.scene.textures.exists(key)) return;
      const tex = this.scene.textures.createCanvas(key, SIZE, SIZE);
      if (!tex) return;
      const ctx = tex.getContext();
      ctx.save();
      ctx.beginPath();
      ctx.arc(SIZE / 2, SIZE / 2, SIZE / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, 0, 0, SIZE, SIZE);
      ctx.restore();
      tex.refresh();
      this.onReady(user.id, key);
    };
    img.onerror = () => {
      this.pending.delete(user.id);
      this.failed.add(user.id);
    };
    img.src = `/api/avatar?u=${encodeURIComponent(user.avatar)}`;
    return null;
  }
}
