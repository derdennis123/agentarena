import { subscribe } from "@core/match/bus";
import { getMatchView } from "@core/match/view";
import { error } from "@core/http";
import { handler } from "@/server/route";

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = "force-dynamic";

/**
 * SSE-Stream für die Live-Ansicht. Sendet zuerst einen Snapshot, danach bei jeder
 * Änderung die neuen Events. Bei Match-Ende wird ein vollständiger Snapshot gesendet
 * (jetzt inkl. aller Thoughts) und der Stream geschlossen.
 */
export const GET = handler<Ctx>(async (req, { params }) => {
  const { id } = await params;
  const initial = await getMatchView(id);
  if (!initial) return error(404, "Match not found");

  const encoder = new TextEncoder();
  let lastSeq = initial.events.at(-1)?.seq ?? -1;
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      send("snapshot", initial);
      if (initial.status !== "running") {
        controller.close();
        return;
      }
      let busy = Promise.resolve();
      const unsub = subscribe(id, (msg) => {
        busy = busy.then(async () => {
          try {
            if (msg.kind === "finished") {
              const full = await getMatchView(id);
              send("snapshot", full);
              close();
              return;
            }
            const view = await getMatchView(id, { kind: "spectator" }, lastSeq);
            if (!view) return;
            if (view.events.length) lastSeq = view.events.at(-1)!.seq;
            send("update", { events: view.events, activeSeats: view.activeSeats, status: view.status });
          } catch (e) {
            console.error("[sse]", e);
          }
        });
      });
      const ping = setInterval(() => controller.enqueue(encoder.encode(`: ping\n\n`)), 15000);
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        unsub();
        clearInterval(ping);
        try {
          controller.close();
        } catch {}
      };
      cleanup = close;
      req.signal.addEventListener("abort", close);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
});
