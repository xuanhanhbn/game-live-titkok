// Messages shared by the Node server, the game and the admin panel.
// The game only ever sees these normalized events, never raw TikTok payloads,
// so the event source can be swapped without touching game code.

export interface Viewer {
  id: string;
  name: string;
  avatar?: string;
}

export type GameEvent =
  | { type: 'comment'; user: Viewer; text: string }
  | { type: 'like'; user: Viewer; count: number }
  | { type: 'follow'; user: Viewer }
  | { type: 'share'; user: Viewer }
  /** `coins` is the price of ONE gift; `count` is how many arrived in this delivery. */
  | { type: 'gift'; user: Viewer; giftName: string; coins: number; count: number };

export type ConnState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'ended';

export interface ConnStatus {
  state: ConnState;
  username: string | null;
  message: string | null;
}

export type AdminCommand = { cmd: 'newRound' } | { cmd: 'endRound' };

export type EventSource = 'tiktok' | 'admin';

export type ServerMessage =
  | { kind: 'event'; event: GameEvent; source: EventSource }
  | { kind: 'status'; status: ConnStatus }
  | { kind: 'command'; command: AdminCommand };

export const EVENT_TYPES: readonly GameEvent['type'][] = ['comment', 'like', 'follow', 'share', 'gift'];
