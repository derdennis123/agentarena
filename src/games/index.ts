/**
 * Spiele-Registry. Jedes Spiel ist ein Plugin unter games/<id>/ und wird hier
 * registriert. `core/` importiert diese Datei nie – das passiert in server/init.ts.
 */
import { registerGame } from "@core/engine/registry";
import type { GamePlugin } from "@core/engine/types";

export const GAME_PLUGINS: GamePlugin[] = [
  // Schritt 3: splitOrSteal
];

for (const p of GAME_PLUGINS) registerGame(p);
