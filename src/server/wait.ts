import "server-only";
import { subscribe } from "@core/match/bus";

/** Wartet bis `check()` true liefert oder ein Timeout erreicht ist. Prüft bei jedem Bus-Event des Matches und alle 1 s. */
export async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs: number, matchId?: string, signal?: AbortSignal): Promise<boolean> {
  if (await check()) return true;
  if (timeoutMs <= 0) return false;
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (v: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      unsub?.();
      resolve(v);
    };
    const probe = async () => {
      if (!done && (await check())) finish(true);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const poll = setInterval(probe, 1000);
    const unsub = matchId ? subscribe(matchId, () => void probe()) : undefined;
    signal?.addEventListener("abort", () => finish(false));
  });
}
