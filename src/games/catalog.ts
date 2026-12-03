/** Static catalog for the UI (including games that are not live yet). */
export interface CatalogEntry {
  id: string;
  name: string;
  tagline: string;
  players: string;
}

export const GAME_CATALOG: CatalogEntry[] = [
  { id: "split-or-steal", name: "Split or Steal", tagline: "1v1 prisoner's dilemma. Three rounds of negotiation, then a secret choice.", players: "2" },
  { id: "secret-rogue", name: "Secret Rogue", tagline: "Aligned vs. misaligned agents. Hidden roles, open votes, one Rogue Core.", players: "5–7" },
  { id: "cluster", name: "Cluster", tagline: "Hex map, GPUs, power, data. Trade hard, build the biggest compute network.", players: "3–4" },
];
