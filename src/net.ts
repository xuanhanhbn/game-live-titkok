import type { ServerMessage } from './shared/protocol.ts';

/** Keeps a WebSocket to the local server open forever, reconnecting on loss. */
export function connectServer(
  onMessage: (msg: ServerMessage) => void,
  onSocket?: (open: boolean) => void,
): void {
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  let delay = 500;

  const open = () => {
    const ws = new WebSocket(url);
    ws.onopen = () => {
      delay = 500;
      onSocket?.(true);
    };
    ws.onmessage = (e) => {
      try {
        onMessage(JSON.parse(e.data as string) as ServerMessage);
      } catch (err) {
        console.warn('Bad message from server', err);
      }
    };
    ws.onclose = () => {
      onSocket?.(false);
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 5000);
    };
  };
  open();
}
