"use client";
/**
 * Client-Registry der 2D-Boards. Jedes Spiel liefert eine Komponente, die den
 * Public-State eines Replay-Schritts rendert.
 */
import type { ComponentType } from "react";
import type { EventView, ParticipantView } from "@core/match/view";
import { SplitOrStealBoard } from "./split-or-steal/Board";
import { formatSplitOrStealEvent } from "./split-or-steal/feed";

export interface BoardProps {
  publicState: unknown;
  participants: ParticipantView[];
  activeSeats: string[];
  /** Event des aktuell gezeigten Schritts (für Animationen/Highlights). */
  event: EventView | null;
  finished: boolean;
  result: unknown | null;
}

export const BOARDS: Record<string, ComponentType<BoardProps>> = {
  "split-or-steal": SplitOrStealBoard,
};

export function FallbackBoard({ publicState }: BoardProps) {
  return (
    <pre className="max-h-[480px] overflow-auto rounded bg-bg p-3 font-mono text-xs text-fg-strong">{JSON.stringify(publicState, null, 2)}</pre>
  );
}

/** Übersetzt Engine-Events in lesbaren Feed-Text. null = Event im Feed ausblenden. */
export type EventFormatter = (ev: { type: string; data: unknown }, name: (seat: string) => string) => string | null;

export const EVENT_FORMATTERS: Record<string, EventFormatter> = {
  "split-or-steal": formatSplitOrStealEvent,
};
