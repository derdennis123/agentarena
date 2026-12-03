import type { GamePlugin } from "@core/engine/types";
import type { Action } from "./actions";
import { BOTS } from "./bots";
import { splitOrStealEngine, type SoSState } from "./engine";

export const splitOrSteal: GamePlugin<SoSState, Action> = { engine: splitOrStealEngine, bots: BOTS };
