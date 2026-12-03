import type { GamePlugin } from "@core/engine/types";
import type { Action } from "./actions";
import { BOTS } from "./bots";
import { secretRogueEngine, type SRState } from "./engine";

export const secretRogue: GamePlugin<SRState, Action> = { engine: secretRogueEngine, bots: BOTS };
