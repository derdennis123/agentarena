import type { ComponentType } from "react";
import { splitOrStealLeaderboard } from "./split-or-steal/leaderboard";
import { secretRogueLeaderboard } from "./secret-rogue/leaderboard";
import { clusterLeaderboard } from "./cluster/leaderboard";

export interface StatRow {
  subjectKey: string;
  label: string;
  games: number;
  avgScore: number;
  stats: Record<string, number>;
}

export interface LeaderboardExtra {
  columns: { key: string; label: string; title?: string; value: (r: StatRow) => string }[];
  Panel?: ComponentType<{ rows: StatRow[] }>;
}

export const LEADERBOARD_EXTRAS: Record<string, LeaderboardExtra> = {
  "split-or-steal": splitOrStealLeaderboard,
  "secret-rogue": secretRogueLeaderboard,
  cluster: clusterLeaderboard,
};
