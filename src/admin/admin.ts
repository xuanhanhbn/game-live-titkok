import { connectServer } from '../net.ts';
import type { AdminCommand, ConnStatus, GameEvent, Viewer } from '../shared/protocol.ts';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

const NAMES = [
  'Minh Anh', 'Tuấn Kiệt', 'Ngọc Hân', 'Hoàng Long', 'Bảo Ngọc', 'Gia Huy', 'Thảo Vy', 'Đức Anh',
  'Khánh Linh', 'Quốc Bảo', 'Mai Phương', 'Thanh Tùng', 'Hà My', 'Văn Toàn', 'Phương Nhi', 'Trọng Nghĩa',
];
const CHAT = ['hay quá', 'cố lên', 'đánh đi', 'haha', 'phe mình mạnh nhất', 'gg', 'vô địch'];

const viewers = new Map<string, Viewer>();
function viewer(name?: string): Viewer {
  const n = name?.trim() || NAMES[Math.floor(Math.random() * NAMES.length)] + ' ' + Math.floor(Math.random() * 90 + 10);
  let v = viewers.get(n);
  if (!v) {
    v = { id: `sim_${n}`, name: n };
    viewers.set(n, v);
  }
  return v;
}

async function post(path: string, body: unknown): Promise<void> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) log(`⚠ ${path}: ${res.status} ${await res.text()}`);
}

const send = (event: GameEvent) => post('/api/simulate', event);
const command = (c: AdminCommand) => post('/api/command', c);

// --- connection ---------------------------------------------------------------
const statusEl = $('#status');
const LABEL: Record<ConnStatus['state'], string> = {
  idle: 'Chưa kết nối (chế độ demo)',
  connecting: 'Đang kết nối',
  connected: 'Đã kết nối',
  reconnecting: 'Đang kết nối lại',
  ended: 'Phiên live đã kết thúc',
};
function showStatus(s: ConnStatus): void {
  statusEl.dataset.state = s.state;
  statusEl.textContent = [LABEL[s.state], s.username && `@${s.username}`, s.message && `— ${s.message}`]
    .filter(Boolean)
    .join(' ');
}

$('#connect-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const username = $<HTMLInputElement>('#username').value.trim();
  if (username) void post('/api/connect', { username });
});
$('#disconnect').addEventListener('click', () => void post('/api/disconnect', {}));

// --- simulated viewers ----------------------------------------------------------
const nameInput = $<HTMLInputElement>('#viewer');
const teamSelect = $<HTMLSelectElement>('#team');
const giftCount = $<HTMLInputElement>('#gift-count');

document.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((btn) =>
  btn.addEventListener('click', () => {
    const user = viewer(nameInput.value);
    switch (btn.dataset.act) {
      case 'comment':
        void send({ type: 'comment', user, text: teamSelect.value || pick(CHAT) });
        break;
      case 'like':
        void send({ type: 'like', user, count: 30 });
        break;
      case 'follow':
        void send({ type: 'follow', user });
        break;
      case 'share':
        void send({ type: 'share', user });
        break;
    }
  }),
);

document.querySelectorAll<HTMLButtonElement>('[data-gift]').forEach((btn) =>
  btn.addEventListener('click', async () => {
    const user = viewer(nameInput.value);
    // Pick the side first so the gift lands where the tester expects.
    if (teamSelect.value) await send({ type: 'comment', user, text: teamSelect.value });
    void send({
      type: 'gift',
      user,
      giftName: btn.dataset.gift!,
      coins: Number(btn.dataset.coins),
      count: Math.max(1, Math.min(999, Number(giftCount.value) || 1)),
    });
  }),
);

document.querySelectorAll<HTMLButtonElement>('[data-burst]').forEach((btn) =>
  btn.addEventListener('click', () => {
    const kind = btn.dataset.burst;
    const total = kind === 'crowd' ? 200 : kind === 'gifts' ? 15 : 30;
    for (let i = 0; i < total; i++) {
      setTimeout(() => {
        const user = viewer();
        if (kind === 'gifts') void send({ type: 'gift', user, giftName: 'Hoa hồng', coins: 1, count: 1 + Math.floor(Math.random() * 3) });
        else void send({ type: 'comment', user, text: Math.random() < 0.4 ? pick(['1', '2']) : pick(CHAT) });
      }, i * (kind === 'crowd' ? 25 : 120));
    }
  }),
);

document.querySelectorAll<HTMLButtonElement>('[data-cmd]').forEach((btn) =>
  btn.addEventListener('click', () => void command({ cmd: btn.dataset.cmd as AdminCommand['cmd'] })),
);

// --- event log --------------------------------------------------------------------
const logEl = $('#log');
function log(line: string): void {
  const time = new Date().toLocaleTimeString('vi-VN');
  logEl.textContent = `${time}  ${line}\n${logEl.textContent ?? ''}`.slice(0, 20_000);
}

function describe(e: GameEvent): string {
  switch (e.type) {
    case 'comment':
      return `💬 ${e.user.name}: ${e.text}`;
    case 'like':
      return `❤️ ${e.user.name} +${e.count} tim`;
    case 'follow':
      return `➕ ${e.user.name} follow`;
    case 'share':
      return `🔗 ${e.user.name} share`;
    case 'gift':
      return `🎁 ${e.user.name}: ${e.giftName} (${e.coins} xu) x${e.count}`;
  }
}

connectServer((msg) => {
  if (msg.kind === 'status') {
    showStatus(msg.status);
    log(`[trạng thái] ${statusEl.textContent}`);
  } else if (msg.kind === 'event') {
    log(`${msg.source === 'admin' ? '[giả lập] ' : ''}${describe(msg.event)}`);
  } else {
    log(`[lệnh] ${msg.command.cmd}`);
  }
});

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
