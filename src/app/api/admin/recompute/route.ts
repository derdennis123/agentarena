import { error, json } from "@core/http";
import { recomputeAllRatings } from "@core/match/ratings";
import { isAdmin } from "@/server/admin";
import { handler } from "@/server/route";

export const POST = handler(async (req) => {
  if (!isAdmin(req)) return error(404, "Not found");
  return json(await recomputeAllRatings());
});
