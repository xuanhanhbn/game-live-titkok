// Voice host: turns game moments and viewer comments into speech through /api/tts
// (VoiceStudio). One line plays at a time. Synthesis takes seconds, so:
//  - every fixed line (hype calls, guidance) is pre-generated at startup and plays instantly;
//  - gifts first fire an instant hype call, then a short "thank you {name}";
//  - hype/gift lines cut off a comment being read and jump the queue;
//  - comments are dropped when the host is busy, so the voice stays in step with the live.

import type { Mood } from './Host.ts';

export type Priority = 'high' | 'normal' | 'low';

interface Line {
  text: string;
  priority: Priority;
  speed: number;
  mood: Mood;
  audio?: Promise<string | null>;
}

const RANK: Record<Priority, number> = { high: 0, normal: 1, low: 2 };
const MAX_QUEUE = 6;
const RETRY_AFTER_FAIL_MS = 30_000;

/** Speaking speed per priority: hype is fast and punchy, chat slightly calmer to stay clear. */
export const SPEED: Record<Priority, number> = { high: 1.2, normal: 1.1, low: 1.05 };

export class Narrator {
  private queue: Line[] = [];
  private current: Line | null = null;
  private wake: (() => void) | null = null;
  private disabledUntil = 0;
  private readonly el = new Audio();
  enabled = new URLSearchParams(location.search).get('voice') !== '0';
  volume = 1;
  /** Hooks for the on-screen host. */
  onStart: (text: string, mood: Mood) => void = () => {};
  onEnd: () => void = () => {};
  private analyser: AnalyserNode | null = null;
  private samples: Uint8Array<ArrayBuffer> | null = null;

  /** Loudness of the voice right now, 0..1, for lip sync. */
  level(): number {
    if (!this.current || this.el.paused) return 0;
    if (!this.analyser || !this.samples) return 0.25 + 0.25 * Math.sin(performance.now() / 70); // no analyser: flap
    this.analyser.getByteTimeDomainData(this.samples);
    let sum = 0;
    for (const v of this.samples) sum += (v - 128) ** 2;
    return Math.sqrt(sum / this.samples.length) / 64;
  }

  /**
   * Taps the voice for lip sync. Only after playback has been allowed, because routing the
   * element through a suspended AudioContext would silence it.
   */
  private attachAnalyser(): void {
    if (this.analyser) return;
    try {
      const ctx = new AudioContext();
      if (ctx.state !== 'running') {
        void ctx.close();
        return;
      }
      const src = ctx.createMediaElementSource(this.el);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      an.connect(ctx.destination);
      this.analyser = an;
      this.samples = new Uint8Array(an.fftSize);
    } catch {
      /* lip sync falls back to a simple flap */
    }
  }

  say(text: string, priority: Priority = 'normal', mood: Mood = priority === 'high' ? 'hype' : 'talk'): void {
    if (!this.enabled || !text.trim() || performance.now() < this.disabledUntil) return;
    if (priority === 'low' && (this.queue.length >= 1 || this.current?.priority === 'high')) return;
    const line: Line = { text: clean(text), priority, speed: SPEED[priority], mood };
    const at = this.queue.findIndex((l) => RANK[l.priority] > RANK[priority]);
    if (at === -1) this.queue.push(line);
    else this.queue.splice(at, 0, line);
    while (this.queue.length > MAX_QUEUE) this.queue.pop();

    // Hype never waits behind someone's chat message.
    if (priority === 'high' && this.current?.priority === 'low') this.skip();
    this.prefetch();
    void this.pump();
  }

  /** True while a line is playing or waiting: crowd chatter waits for a free moment. */
  busy(): boolean {
    return this.current !== null || this.queue.length > 0;
  }

  /** Asks the server to generate these fixed lines ahead of time (fire and forget). */
  warm(lines: { text: string; priority: Priority }[]): void {
    if (!this.enabled) return;
    const items = lines.map((l) => ({ text: clean(l.text), speed: SPEED[l.priority] }));
    void fetch('/api/tts/warm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    }).catch(() => {});
  }

  private skip(): void {
    this.el.pause();
    this.wake?.();
  }

  /** The next lines are generated while the current one plays. */
  private prefetch(): void {
    for (const line of this.queue.slice(0, 3)) line.audio ??= this.synth(line);
  }

  private async synth(line: Line): Promise<string | null> {
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: line.text, speed: line.speed }),
      });
      if (!res.ok) throw new Error(String(res.status));
      return URL.createObjectURL(await res.blob());
    } catch (err) {
      console.warn('[narrator] TTS lỗi, tạm tắt giọng 30s:', err);
      this.disabledUntil = performance.now() + RETRY_AFTER_FAIL_MS;
      this.queue = [];
      return null;
    }
  }

  private async pump(): Promise<void> {
    if (this.current) return;
    const line = this.queue.shift();
    if (!line) return;
    this.current = line;
    this.prefetch();
    const url = await (line.audio ?? this.synth(line));
    // A comment whose audio arrived after newer hype was queued is stale: drop it.
    const stale = line.priority === 'low' && this.queue.some((l) => l.priority === 'high');
    if (url && !stale) {
      try {
        this.el.src = url;
        this.el.volume = this.volume;
        await this.el.play();
        this.attachAnalyser();
        this.onStart(line.text, line.mood);
        await new Promise<void>((done) => {
          this.wake = done;
          this.el.onended = this.el.onerror = () => done();
        });
      } catch (err) {
        console.warn('[narrator] không phát được (trình duyệt chặn autoplay? bấm vào trang 1 lần):', err);
      }
    }
    if (url) URL.revokeObjectURL(url);
    if (url && !stale) this.onEnd();
    this.wake = null;
    this.current = null;
    void this.pump();
  }
}

/** Strips what reads badly aloud: links, @handles, emoji spam and long repeats. */
function clean(s: string): string {
  return s
    .replace(/https?:\/\/\S+/g, '')
    .replace(/@/g, '')
    .replace(/(.)\1{3,}/gu, '$1$1$1')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

export const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

export function fill(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}

/**
 * Template lines, Vietnamese. Lines that use only {team} (or nothing) are fixed and get
 * pre-generated; lines with {name}/{text}/{gift} are synthesized live, so keep them short.
 */
export const LINES = {
  // ---- guidance (fixed) ----
  howTo: [
    'Comment số 1 vào phe Đỏ, số 2 vào phe Xanh! Mỗi bình luận là một chiến binh ra trận!',
    'Thả tim liên tục để phe mình nổi cơn cuồng nộ, đánh mạnh gấp bội!',
    'Follow hoặc chia sẻ live để gọi cung thủ tinh nhuệ cho phe bạn!',
    'Tặng quà để gọi người khổng lồ, pháo kích, thậm chí mưa thiên thạch!',
    'Phe nào sắp vỡ thành được nhân đôi sức mạnh quà. Chưa thua thì chưa hết!',
  ],
  quiet: [
    'Chiến trường đang chững lại! Comment ngay để tiếp viện nào!',
    'Hai phe đang gườm nhau! Ai sẽ tung đòn quyết định đây?',
  ],
  lastSeconds: ['Ba mươi giây cuối! Dồn toàn lực! Tất cả lên!', 'Chỉ còn ba mươi giây! Trận đấu đang nghẹt thở!'],
  draw: ['Hòa! Hai phe bất phân thắng bại! Quá đỉnh!'],

  // ---- fixed per team ----
  roundStart: ['Ván mới bắt đầu! Đỏ hay Xanh, chọn phe và xung trận ngay!', 'Tiếng trống trận đã vang lên! Chiến thôi!'],
  roundEnd: ['Phe {team} chiến thắng! Một trận đấu bùng nổ!', 'Thành vỡ rồi! Vinh quang thuộc về phe {team}!'],
  rage: ['Phe {team} cuồng nộ! Lao lên, nghiền nát tất cả!', 'Tim bay rần rần! Phe {team} hóa điên rồi!'],
  comeback: ['Phe {team} sắp vỡ thành! Quà giờ được nhân đôi, cứu lấy họ!', 'Nguy rồi phe {team}! Một món quà lúc này có thể lật ngược thế cờ!'],
  leadChange: ['Lật kèo! Phe {team} đã vượt lên dẫn trước!', 'Phe {team} vươn lên! Thế trận đảo chiều!'],
  baseHit: ['Thành phe {team} đang rung chuyển! Giữ vững!', 'Phe {team} bị dồn ép sát chân thành!'],
  baseHalf: ['Thành phe {team} chỉ còn một nửa máu!', 'Phe {team} mất nửa thành rồi! Cố lên!'],
  clash: ['Giao tranh nảy lửa ở tiền tuyến!', 'Hai đạo quân lao vào nhau! Hỗn chiến!', 'Chiến trường bùng nổ! Không ai chịu lùi bước!'],
  push: ['Phe {team} đông quân áp đảo! Đang tràn lên!', 'Quân {team} tràn ngập chiến trường!'],

  // ---- gift hype per effect (fixed, played instantly) ----
  hype: {
    giant: ['Người khổng lồ xuất hiện!', 'Khổng lồ giáng thế!'],
    artillery: ['Pháo kích! Nã đạn!', 'Pháo binh khai hỏa!'],
    ultimate: ['MƯA THIÊN THẠCH! Hủy diệt toàn bộ!', 'Thiên thạch rơi! Chiến trường rung chuyển!'],
  },

  // ---- live lines (contain a viewer's name: keep short) ----
  join: ['{name} vào phe {team}!'],
  joinWave: ['Quân tiếp viện ào ạt! Phe {team} đông lên trông thấy!', 'Chiến binh đổ về phe {team} như thác!'],
  giftWave: ['Quà bay ngập màn hình! Cảm ơn cả nhà nhiều lắm!', 'Mưa quà rồi! Cảm ơn mọi người!'],
  thanksWave: ['Cảm ơn cả nhà đã follow và chia sẻ! Quân tinh nhuệ ra trận!'],
  comment: ['{name}: {text}'],
  giftThanks: ['Cảm ơn {name}!', 'Đỉnh quá {name}!', 'Cảm ơn {name} nhé!'],
  giftSmall: ['Cảm ơn {name} tặng {gift}!'],
  follow: ['Cảm ơn {name} đã follow!'],
  share: ['Cảm ơn {name} đã chia sẻ!'],
  topDonor: ['Vinh danh {name}, đại gia của ván này!'],
} as const;

const TEAMS = ['ĐỎ', 'XANH'];

/** Every fixed line, expanded per team, with the priority it is spoken at. */
export function fixedLines(): { text: string; priority: Priority }[] {
  const out: { text: string; priority: Priority }[] = [];
  const add = (xs: readonly string[], priority: Priority) => {
    for (const x of xs) {
      if (x.includes('{team}')) for (const team of TEAMS) out.push({ text: fill(x, { team }), priority });
      else out.push({ text: x, priority });
    }
  };
  add(LINES.roundStart, 'high');
  add(LINES.roundEnd, 'high');
  add(LINES.draw, 'high');
  add(LINES.lastSeconds, 'high');
  add(LINES.comeback, 'high');
  add(LINES.leadChange, 'high');
  add(LINES.baseHalf, 'high');
  add(LINES.hype.giant, 'high');
  add(LINES.hype.artillery, 'high');
  add(LINES.hype.ultimate, 'high');
  add(LINES.rage, 'normal');
  add(LINES.baseHit, 'normal');
  add(LINES.clash, 'normal');
  add(LINES.push, 'normal');
  add(LINES.howTo, 'normal');
  add(LINES.joinWave, 'normal');
  add(LINES.thanksWave, 'normal');
  add(LINES.giftWave, 'normal');
  add(LINES.quiet, 'normal');
  return out;
}
