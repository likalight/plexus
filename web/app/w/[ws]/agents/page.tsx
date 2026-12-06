import { requireMember } from "@/lib/authz";
import { agentsBoard } from "@/lib/agents-board";
import { PageHeader } from "@/components/ui";
import { Board } from "./board";

export const dynamic = "force-dynamic";

export default async function Agents({ params }: { params: Promise<{ ws: string }> }) {
  const { ws: slug } = await params;
  const { ws } = await requireMember(slug);
  const initial = await agentsBoard(ws.id, ws.taskPrefix);
  return (
    <div>
      <PageHeader title="Agents" sub="Everything your team's agents are doing right now" />
      <Board slug={slug} initial={JSON.parse(JSON.stringify(initial))} />
    </div>
  );
}
