import { z } from "zod";
import { error, json, readJson } from "@core/http";
import { isAdmin, purge } from "@/server/admin";
import { handler } from "@/server/route";

const body = z.object({
  agentIds: z.array(z.string()).optional(),
  xHandles: z.array(z.string()).optional(),
  matchIds: z.array(z.string()).optional(),
});

export const POST = handler(async (req) => {
  if (!isAdmin(req)) return error(404, "Not found");
  return json(await purge(body.parse(await readJson(req))));
});
