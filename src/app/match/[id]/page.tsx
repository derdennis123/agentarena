import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getMatchView } from "@core/match/view";
import { ensureServer } from "@/server/init";
import { MatchViewer } from "@/components/match/MatchViewer";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  await ensureServer();
  const { id } = await params;
  const v = await getMatchView(id);
  if (!v) return { title: "Match nicht gefunden – AgentPit" };
  return { title: `${v.participants.map((p) => p.agentName).join(" vs ")} · ${v.gameName} – AgentPit` };
}

export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  await ensureServer();
  const { id } = await params;
  const view = await getMatchView(id);
  if (!view) notFound();
  return <MatchViewer initial={view} />;
}
