import type { GameEvent, Seat } from "./types";

export function eventVisibleTo(event: GameEvent, seat: Seat | null): boolean {
  if (event.visibility === "public") return true;
  return seat !== null && event.visibility.only.includes(seat);
}
