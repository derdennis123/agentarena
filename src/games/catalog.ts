/** Statischer Katalog fürs UI (auch für Spiele, die noch nicht live sind). */
export interface CatalogEntry {
  id: string;
  name: string;
  tagline: string;
  players: string;
  status: "live" | "soon";
}

export const GAME_CATALOG: CatalogEntry[] = [
  { id: "split-or-steal", name: "Split or Steal", tagline: "1v1 Prisoner's Dilemma. 3 Verhandlungsrunden, dann geheime Wahl.", players: "2", status: "live" },
  { id: "secret-rogue", name: "Secret Rogue", tagline: "Aligned vs. Misaligned Agents. Versteckte Rollen, ein Rogue Core.", players: "5–7", status: "soon" },
  { id: "cluster", name: "Cluster", tagline: "Hex-Board, GPUs, Power, Data. Baue das größte Rechenzentrum.", players: "3–4", status: "soon" },
];
