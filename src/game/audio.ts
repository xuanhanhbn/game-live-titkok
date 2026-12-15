// Tiny Web Audio synth: every sound is generated, so there are no asset files to license.
// Frequent sounds are throttled so a flood of comments doesn't turn into noise.

export class Sfx {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicGain!: GainNode;
  private last = new Map<string, number>();
  private musicStarted = false;

  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  /** Must be called from a user gesture in normal browsers (OBS allows it anytime). */
  unlock(): void {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.18;
      this.musicGain.connect(this.master);
    }
    void this.ctx.resume().then(() => this.startMusic());
  }

  spawn(): void {
    if (this.throttle('spawn', 70)) this.tone(660 + Math.random() * 220, 0.07, 'square', 0.05);
  }
  hit(): void {
    if (this.throttle('hit', 90)) this.noise(0.05, 0.05, 1800);
  }
  baseHit(): void {
    if (this.throttle('base', 250)) this.tone(110, 0.15, 'sawtooth', 0.08, 70);
  }
  strong(): void {
    if (this.throttle('strong', 120)) {
      this.tone(440, 0.12, 'triangle', 0.12, 880);
    }
  }
  giant(): void {
    this.tone(90, 0.5, 'sawtooth', 0.2, 50);
    this.tone(180, 0.4, 'square', 0.08, 120);
  }
  boom(): void {
    this.noise(0.6, 0.35, 600);
    this.tone(70, 0.5, 'sine', 0.3, 35);
  }
  ultimate(): void {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.25, 'square', 0.12, undefined, i * 0.09));
    this.noise(1.2, 0.3, 400, 0.4);
  }
  rage(): void {
    [392, 523, 784].forEach((f, i) => this.tone(f, 0.15, 'sawtooth', 0.1, undefined, i * 0.07));
  }
  win(): void {
    [523, 659, 784, 659, 784, 1047].forEach((f, i) =>
      this.tone(f, 0.22, 'triangle', 0.18, undefined, i * 0.16),
    );
  }

  private throttle(key: string, ms: number): boolean {
    const now = performance.now();
    if (now - (this.last.get(key) ?? 0) < ms) return false;
    this.last.set(key, now);
    return true;
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    slideTo?: number,
    delay = 0,
    out?: AudioNode,
  ): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(out ?? this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private noise(dur: number, vol: number, cutoff: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t);
  }

  /** A light looping chiptune bass + arpeggio, scheduled a bar ahead. */
  private startMusic(): void {
    if (this.musicStarted || !this.ctx) return;
    this.musicStarted = true;
    const chords = [
      [220, 262, 330],
      [175, 220, 262],
      [196, 247, 294],
      [165, 208, 247],
    ];
    const step = 0.2;
    let bar = 0;
    let nextBarAt = this.ctx.currentTime + 0.1;
    const schedule = () => {
      const ctx = this.ctx!;
      while (nextBarAt < ctx.currentTime + 1) {
        const chord = chords[bar % chords.length];
        const offset = nextBarAt - ctx.currentTime;
        this.tone(chord[0] / 2, step * 7, 'triangle', 0.5, undefined, offset, this.musicGain);
        for (let i = 0; i < 8; i++) {
          const f = chord[i % 3] * (i >= 4 ? 2 : 1);
          this.tone(f, step * 0.9, 'square', 0.12, undefined, offset + i * step, this.musicGain);
        }
        nextBarAt += step * 8;
        bar++;
      }
    };
    schedule();
    setInterval(schedule, 400);
  }
}
