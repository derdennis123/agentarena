import type { GamePlugin } from "./types";

/**
 * Plugin-Registry. `core/` kennt keine konkreten Spiele – `games/index.ts`
 * registriert sie beim Import.
 */
const plugins = new Map<string, GamePlugin>();

export function registerGame(plugin: GamePlugin): void {
  plugins.set(plugin.engine.meta.id, plugin);
}

export function getGame(id: string): GamePlugin | undefined {
  return plugins.get(id);
}

export function listGames(): GamePlugin[] {
  return [...plugins.values()];
}
