import type { GamePlugin } from "@core/engine/types";
import type { Action } from "./actions";
import { BOTS } from "./bots";
import { clusterEngine, type ClusterState } from "./engine";

export const cluster: GamePlugin<ClusterState, Action> = { engine: clusterEngine, bots: BOTS };
