import { error, json } from "@core/http";
import { isAdmin, overview } from "@/server/admin";
import { handler } from "@/server/route";

export const GET = handler(async (req) => {
  if (!isAdmin(req)) return error(404, "Not found");
  return json(await overview());
});
