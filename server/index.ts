import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  EVENT_TYPES,
  type AdminCommand,
  type GameEvent,
  type ServerMessage,
} from '../src/shared/protocol.ts';
import { TikTokSource } from './tiktok.ts';
import { mountVoice } from './voice.ts';

try {
  process.loadEnvFile();
} catch {
  /* no .env file: fine */
}

const PORT = Number(process.env.PORT ?? 3001);
const AVATAR_HOSTS = /(^|\.)(tiktokcdn(-[a-z]+)?\.com|ibyteimg\.com|byteimg\.com|muscdn\.com)$/i;

const app = express();
app.use(express.json({ limit: '128kb' }));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(msg: ServerMessage): void {
  const data = JSON.stringify(msg);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(data);
  }
}

const source = new TikTokSource(
  {
    onEvent: (event) => broadcast({ kind: 'event', event, source: 'tiktok' }),
    onStatus: (status) => {
      console.log(`[tiktok] ${status.state}${status.username ? ` @${status.username}` : ''}${status.message ? ` — ${status.message}` : ''}`);
      broadcast({ kind: 'status', status });
    },
  },
  process.env.EULER_API_KEY || undefined,
);

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ kind: 'status', status: source.status } satisfies ServerMessage));
});

app.get('/api/status', (_req, res) => {
  res.json(source.status);
});

app.post('/api/connect', async (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  if (!username) {
    res.status(400).json({ error: 'Thiếu username' });
    return;
  }
  await source.connect(username);
  res.json(source.status);
});

app.post('/api/disconnect', async (_req, res) => {
  await source.disconnect();
  res.json(source.status);
});

app.post('/api/simulate', (req, res) => {
  const event = req.body as GameEvent;
  if (!event || !EVENT_TYPES.includes(event.type) || typeof event.user?.name !== 'string') {
    res.status(400).json({ error: 'Sự kiện không hợp lệ' });
    return;
  }
  broadcast({ kind: 'event', event, source: 'admin' });
  res.json({ ok: true });
});

app.post('/api/command', (req, res) => {
  const command = req.body as AdminCommand;
  if (command?.cmd !== 'newRound' && command?.cmd !== 'endRound') {
    res.status(400).json({ error: 'Lệnh không hợp lệ' });
    return;
  }
  broadcast({ kind: 'command', command });
  res.json({ ok: true });
});

mountVoice(app);

// TikTok's CDN does not send CORS headers, so the game loads avatars through here.
app.get('/api/avatar', async (req, res) => {
  let url: URL;
  try {
    url = new URL(String(req.query.u ?? ''));
  } catch {
    res.sendStatus(400);
    return;
  }
  if (url.protocol !== 'https:' || !AVATAR_HOSTS.test(url.hostname)) {
    res.sendStatus(403);
    return;
  }
  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const type = upstream.headers.get('content-type') ?? '';
    if (!upstream.ok || !type.startsWith('image/')) {
      res.sendStatus(502);
      return;
    }
    const body = Buffer.from(await upstream.arrayBuffer());
    if (body.length > 1_000_000) {
      res.sendStatus(502);
      return;
    }
    res.set({ 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' }).send(body);
  } catch {
    res.sendStatus(502);
  }
});

const dist = path.resolve(import.meta.dirname, '../dist');
if (process.env.NODE_ENV === 'production' && fs.existsSync(dist)) {
  app.use(express.static(dist));
}

server.listen(PORT, () => {
  console.log(`[server] http://localhost:${PORT}  (WebSocket /ws)`);
  const auto = process.env.TIKTOK_USERNAME;
  if (auto) void source.connect(auto);
});

async function shutdown(): Promise<void> {
  await source.disconnect().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
