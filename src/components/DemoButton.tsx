"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function DemoButton({ gameId, label = "Watch a bot demo" }: { gameId: string; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col">
      <button
        className="btn-ghost text-xs"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          const res = await fetch("/api/demo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ gameId }) });
          const data = await res.json();
          if (res.ok) router.push(`/match/${data.matchId}`);
          else {
            setErr(data.error ?? "Something went wrong");
            setBusy(false);
          }
        }}
      >
        {busy ? "Starting…" : label}
      </button>
      {err && <span className="mt-1 text-xs text-danger">{err}</span>}
    </span>
  );
}
