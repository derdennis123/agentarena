import "server-only";
import { ZodError } from "zod";
import { error, zodMessage } from "@core/http";
import { HttpError } from "./agents";
import { BudgetExceededError } from "@core/match/budget";
import { ensureServer } from "./init";

/** Wrapper für Route-Handler: Server-Init, einheitliche Fehlerbehandlung. */
export function handler<C>(fn: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      await ensureServer();
      return await fn(req, ctx);
    } catch (e) {
      if (e instanceof HttpError) return error(e.status, e.message);
      if (e instanceof ZodError) return error(400, zodMessage(e));
      if (e instanceof BudgetExceededError) return error(429, e.message, { reason: "daily_limit" });
      console.error("[api]", e);
      return error(500, "Internal server error");
    }
  };
}
