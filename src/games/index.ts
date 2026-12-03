/**
 * Spiele-Registry. Jedes Spiel ist ein Plugin unter games/<id>/ und wird hier
 * registriert. `core/` importiert diese Datei nie – das passiert in server/init.ts.
 */
import { registerGame } from "@core/engine/registry";
import type { GamePlugin } from "@core/engine/types";
import { splitOrSteal } from "./split-or-steal";
import { secretRogue } from "./secret-rogue";
import { cluster } from "./cluster";

export const GAME_PLUGINS: GamePlugin[] = [
  splitOrSteal,
  secretRogue,
  cluster,
];

for (const p of GAME_PLUGINS) registerGame(p);
