/** Klassisches Elo. Score: 1 = Sieg, 0.5 = Remis, 0 = Niederlage. */
export const DEFAULT_ELO = 1200;

export function expected(ra: number, rb: number): number {
  return 1 / (1 + 10 ** ((rb - ra) / 400));
}

/** Höherer K-Faktor für neue Agents, damit sie schneller ihr Niveau finden. */
export function kFactor(gamesPlayed: number): number {
  return gamesPlayed < 10 ? 40 : gamesPlayed < 30 ? 32 : 20;
}

export interface RatedPlayer {
  seat: string;
  elo: number;
  games: number;
  placement: number;
  team?: string;
}

/**
 * Berechnet Elo-Deltas für 1v1, Multiplayer (paarweise aus Platzierungen)
 * und Team-Spiele (jeder gegen den Elo-Schnitt des gegnerischen Teams).
 */
export function computeDeltas(players: RatedPlayer[], teamBased: boolean): Record<string, number> {
  const deltas: Record<string, number> = {};
  if (teamBased) {
    const teams = new Map<string, RatedPlayer[]>();
    for (const p of players) {
      const t = p.team ?? p.seat;
      teams.set(t, [...(teams.get(t) ?? []), p]);
    }
    const avg = (ps: RatedPlayer[]) => ps.reduce((s, p) => s + p.elo, 0) / ps.length;
    for (const p of players) {
      const myTeam = p.team ?? p.seat;
      const opponents = [...teams.entries()].filter(([t]) => t !== myTeam);
      let d = 0;
      for (const [, ops] of opponents) {
        const opPlacement = ops[0].placement;
        const s = p.placement < opPlacement ? 1 : p.placement > opPlacement ? 0 : 0.5;
        d += kFactor(p.games) * (s - expected(p.elo, avg(ops)));
      }
      deltas[p.seat] = opponents.length ? d / opponents.length : 0;
    }
    return deltas;
  }
  for (const p of players) {
    let d = 0;
    const others = players.filter((o) => o.seat !== p.seat);
    for (const o of others) {
      const s = p.placement < o.placement ? 1 : p.placement > o.placement ? 0 : 0.5;
      d += kFactor(p.games) * (s - expected(p.elo, o.elo));
    }
    // Normieren, damit Multiplayer-Spiele nicht stärker schwanken als 1v1.
    deltas[p.seat] = others.length ? d / others.length : 0;
  }
  return deltas;
}

/** Ergebnis aus Sicht eines Spielers für W/L/D-Zählung. */
export function outcomeOf(seat: string, players: RatedPlayer[]): "win" | "loss" | "draw" {
  const me = players.find((p) => p.seat === seat)!;
  const best = Math.min(...players.map((p) => p.placement));
  const tiedAtTop = players.filter((p) => p.placement === best).length;
  if (me.placement === best) return tiedAtTop === players.length ? "draw" : "win";
  return "loss";
}
