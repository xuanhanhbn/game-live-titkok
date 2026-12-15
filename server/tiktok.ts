import { ControlEvent, TikTokLiveConnection, WebcastEvent } from 'tiktok-live-connector';
import { giftEffect } from '../src/game/config.ts';
import type { ConnStatus, GameEvent, Viewer } from '../src/shared/protocol.ts';

interface Listener {
  onEvent(event: GameEvent): void;
  onStatus(status: ConnStatus): void;
}

const MAX_RETRY_MS = 30_000;

/**
 * Wraps the unofficial TikTok-Live-Connector: keeps reconnecting while a username is wanted
 * and turns raw webcast messages into the game's normalized events.
 */
export class TikTokSource {
  status: ConnStatus = { state: 'idle', username: null, message: null };

  private conn: TikTokLiveConnection | null = null;
  private wanted: string | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private attempt = 0;
  /** Last repeatCount seen per running gift streak, so each streak step is applied once. */
  private streaks = new Map<string, number>();

  constructor(
    private readonly listener: Listener,
    private readonly apiKey?: string,
  ) {}

  async connect(username: string): Promise<void> {
    await this.disconnect();
    this.wanted = username.trim().replace(/^@/, '');
    this.attempt = 0;
    void this.open('connecting');
  }

  async disconnect(): Promise<void> {
    this.wanted = null;
    this.clearRetry();
    await this.drop();
    this.setStatus({ state: 'idle', username: null, message: null });
  }

  private async open(state: 'connecting' | 'reconnecting'): Promise<void> {
    const username = this.wanted;
    if (!username) return;
    this.setStatus({ state, username, message: null });

    const conn = new TikTokLiveConnection(username, {
      apiKey: this.apiKey,
      processInitialData: false,
    });
    this.conn = conn;
    this.streaks.clear();
    this.bind(conn);

    try {
      const st = await conn.connect();
      if (this.conn !== conn) return;
      this.attempt = 0;
      this.setStatus({ state: 'connected', username, message: `roomId ${st.roomId}` });
    } catch (err) {
      if (this.conn !== conn) return;
      this.conn = null;
      this.scheduleRetry(describe(err));
    }
  }

  private scheduleRetry(reason: string): void {
    if (!this.wanted) return;
    this.clearRetry();
    const delay = Math.min(MAX_RETRY_MS, 2000 * 2 ** this.attempt++);
    this.setStatus({
      state: 'reconnecting',
      username: this.wanted,
      message: `${reason} — thử lại sau ${Math.round(delay / 1000)}s`,
    });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.open('reconnecting');
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private async drop(): Promise<void> {
    const conn = this.conn;
    this.conn = null;
    if (!conn) return;
    try {
      await conn.disconnect();
    } catch {
      /* already closed */
    }
  }

  private setStatus(status: ConnStatus): void {
    this.status = status;
    this.listener.onStatus(status);
  }

  private emit(event: GameEvent): void {
    this.listener.onEvent(event);
  }

  private bind(conn: TikTokLiveConnection): void {
    // Payload typings differ between connector versions; read fields defensively.
    const on = (event: string, fn: (data: any) => void) =>
      (conn as any).on(event, (data: any) => {
        if (this.conn === conn) fn(data);
      });

    on(ControlEvent.DISCONNECTED, () => {
      this.conn = null;
      this.scheduleRetry('Mất kết nối với TikTok');
    });

    on(ControlEvent.ERROR, (err) => console.warn('[tiktok] error:', describe(err)));

    on(WebcastEvent.STREAM_END, () => {
      this.wanted = null;
      this.clearRetry();
      void this.drop();
      this.setStatus({ state: 'ended', username: null, message: 'Phiên live đã kết thúc' });
    });

    on(WebcastEvent.CHAT, (d) => {
      const user = toViewer(d.user);
      const text = String(d.content ?? d.comment ?? '');
      if (user) this.emit({ type: 'comment', user, text });
    });

    on(WebcastEvent.LIKE, (d) => {
      const user = toViewer(d.user);
      const count = Math.max(1, Number(d.count ?? d.likeCount) || 1);
      if (user) this.emit({ type: 'like', user, count });
    });

    on(WebcastEvent.FOLLOW, (d) => {
      const user = toViewer(d.user);
      if (user) this.emit({ type: 'follow', user });
    });

    on(WebcastEvent.SHARE, (d) => {
      const user = toViewer(d.user);
      if (user) this.emit({ type: 'share', user });
    });

    on(WebcastEvent.GIFT, (d) => this.onGift(d));
  }

  private onGift(d: any): void {
    const user = toViewer(d.user);
    if (!user) return;
    const gift = d.gift ?? {};
    const extended = d.extendedGiftInfo ?? {};
    const coins = Number(gift.diamondCount ?? extended.diamond_count ?? 0);
    if (!(coins > 0)) return;
    const giftName = String(gift.name || extended.name || `Quà #${d.giftId}`);
    const repeat = Math.max(1, Number(d.repeatCount) || 1);

    // Streakable gifts (type 1) fire once per step with a growing repeatCount and end with
    // repeatEnd = 1. Apply only the increase so the game reacts live, step by step.
    let count = repeat;
    if (gift.type === 1) {
      const key = `${user.id}:${d.giftId}:${d.groupId ?? ''}`;
      const prev = this.streaks.get(key) ?? 0;
      count = repeat >= prev ? repeat - prev : repeat;
      if (d.repeatEnd) this.streaks.delete(key);
      else {
        if (this.streaks.size > 2000) this.streaks.clear();
        this.streaks.set(key, repeat);
      }
    }
    console.log(
      `[gift] ${user.name} tặng "${giftName}" (id ${d.giftId}, ${coins} xu) x${count}` +
        (gift.type === 1 ? ` [chuỗi ${repeat}${d.repeatEnd ? ', kết thúc' : ''}]` : '') +
        ` → hiệu ứng: ${giftEffect(giftName, coins)}`,
    );
    if (count > 0) this.emit({ type: 'gift', user, giftName, coins, count });
  }
}

function toViewer(u: any): Viewer | null {
  if (!u) return null;
  const id = String(u.id || u.userId || u.uniqueId || u.displayId || '');
  if (!id) return null;
  const name = String(u.nickname || u.displayId || u.uniqueId || 'Ẩn danh');
  const avatar: string | undefined =
    u.avatarThumb?.urlList?.[0] ?? u.avatarMedium?.urlList?.[0] ?? u.profilePictureUrl ?? undefined;
  return { id, name, avatar };
}

function describe(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (err && typeof err === 'object') {
    const e = err as { message?: unknown; info?: unknown; exception?: { message?: unknown } };
    const msg = e.message ?? e.info ?? e.exception?.message;
    if (msg) return String(msg);
    try {
      return JSON.stringify(err).slice(0, 200);
    } catch {
      /* circular */
    }
  }
  return String(err);
}
