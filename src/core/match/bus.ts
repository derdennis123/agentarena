import { EventEmitter } from "node:events";

/** Prozessweiter Event-Bus für Live-Updates (SSE). */
const g = globalThis as unknown as { __agentpitBus?: EventEmitter };
export const bus = (g.__agentpitBus ??= (() => {
  const e = new EventEmitter();
  e.setMaxListeners(0);
  return e;
})());

export type BusMessage =
  | { kind: "event"; matchId: string; seq: number }
  | { kind: "turn"; matchId: string; activeSeats: string[] }
  | { kind: "finished"; matchId: string };

export function publish(msg: BusMessage) {
  bus.emit(`match:${msg.matchId}`, msg);
  bus.emit("matches", msg);
}

export function subscribe(matchId: string, fn: (m: BusMessage) => void): () => void {
  const ch = `match:${matchId}`;
  bus.on(ch, fn);
  return () => bus.off(ch, fn);
}
