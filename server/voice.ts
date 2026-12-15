import type { Express } from 'express';

// Proxies text-to-speech to a local VoiceStudio (OpenAI-compatible /v1/audio/speech),
// so the game page needs no CORS or API key of its own.
const BASE = (process.env.VOICESTUDIO_URL ?? 'http://127.0.0.1:3900').replace(/\/$/, '');
// "mai phương" profile saved in VoiceStudio (id a7331bb2); set VOICE_NAME=default for the designed voice.
const VOICE = process.env.VOICE_NAME ?? 'a7331bb2';
const MODEL = process.env.VOICE_MODEL ?? 'omnivoice';
const LANG = process.env.VOICE_LANG ?? 'vi';
const SPEED = Number(process.env.VOICE_SPEED ?? 0.95);
const KEY = process.env.OMNIVOICE_API_KEY;
// One fixed host voice for the whole live: OmniVoice voice-design tags plus a fixed seed,
// so every line comes out as the same young woman's voice. A cloned profile in VOICE_NAME
// already pins the voice, so the tags are only sent with the default voice.
const STYLE = process.env.VOICE_STYLE ?? 'female, high pitch';
const SEED = Number(process.env.VOICE_SEED ?? 7);
// Diffusion steps: fewer is faster but rougher. Lines made live (a viewer's name) use the
// fast setting; fixed lines are pre-generated once at full quality.
const STEPS_LIVE = Number(process.env.VOICE_STEPS_LIVE ?? 4);
const STEPS_WARM = Number(process.env.VOICE_STEPS_WARM ?? 16);

// Synthesis takes seconds, so finished clips are kept: fixed lines (hype calls, guidance)
// are generated once at startup and then play instantly.
const cache = new Map<string, Promise<Buffer>>();
const CACHE_MAX = 400;
const keyOf = (text: string, speed: number) => `${speed}|${text}`;

async function synth(text: string, speed: number, steps: number): Promise<Buffer> {
  // VoiceStudio renders one line at a time and answers 429 while busy: wait and retry.
  for (let attempt = 0; ; attempt++) {
    const upstream = await request(text, speed, steps);
    if (upstream.status === 429 && attempt < 20) {
      await new Promise((r) => setTimeout(r, 500));
      continue;
    }
    if (!upstream.ok) throw new Error(`VoiceStudio ${upstream.status}: ${(await upstream.text()).slice(0, 300)}`);
    return Buffer.from(await upstream.arrayBuffer());
  }
}

function request(text: string, speed: number, steps: number): Promise<Response> {
  return fetch(`${BASE}/v1/audio/speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(KEY ? { Authorization: `Bearer ${KEY}` } : {}) },
    body: JSON.stringify({
      model: MODEL, input: text, voice: VOICE, language: LANG, speed, response_format: 'wav', seed: SEED, num_step: steps,
      ...(VOICE === 'default' ? { instruct: STYLE } : {}),
    }),
    signal: AbortSignal.timeout(60_000),
  });
}

function clip(text: string, speed: number, steps = STEPS_LIVE): Promise<Buffer> {
  const key = keyOf(text, speed);
  let p = cache.get(key);
  if (!p) {
    p = synth(text, speed, steps);
    p.catch(() => cache.delete(key));
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, p);
  }
  return p;
}

function readSpeed(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0.5 && n <= 2 ? Math.round(n * 100) / 100 : SPEED;
}

/** Live requests waiting on VoiceStudio; pre-generation pauses while any are. */
let liveWaiting = 0;
const idle = async () => {
  while (liveWaiting > 0) await new Promise((r) => setTimeout(r, 200));
};

export function mountVoice(app: Express): void {
  app.post('/api/tts', async (req, res) => {
    const text = String(req.body?.text ?? '').trim().slice(0, 400);
    if (!text) {
      res.status(400).json({ error: 'Thiếu text' });
      return;
    }
    try {
      liveWaiting++;
      const audio = await clip(text, readSpeed(req.body?.speed)).finally(() => liveWaiting--);
      res.set('Content-Type', 'audio/wav').send(audio);
    } catch (err) {
      console.warn(`[voice] ${(err as Error).message}`);
      cache.delete(keyOf(text, readSpeed(req.body?.speed)));
      res.status(503).json({ error: 'VoiceStudio lỗi hoặc chưa chạy' });
    }
  });

  /** Pre-generates fixed lines one at a time in the background so live requests are not starved. */
  let warming = Promise.resolve();
  app.post('/api/tts/warm', (req, res) => {
    const items = Array.isArray(req.body?.items) ? (req.body.items as { text: string; speed?: number }[]) : [];
    const todo = items.slice(0, 300).filter((i) => typeof i?.text === 'string' && !cache.has(keyOf(i.text, readSpeed(i.speed))));
    warming = warming.then(async () => {
      for (const i of todo) await idle().then(() => clip(i.text, readSpeed(i.speed), STEPS_WARM)).catch(() => {});
      if (todo.length) console.log(`[voice] đã tạo sẵn ${todo.length} câu thoại`);
    });
    res.json({ queued: todo.length });
  });
}
