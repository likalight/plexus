import type { RouteKind, Routing } from "@/db/schema";

/** The model id a task picks to let the workspace's routing decide per run. */
export const AUTO = "auto:hybrid";
export const isAuto = (m: string | null | undefined) => m === AUTO;

export const ROUTE_KINDS: { id: RouteKind; label: string; hint: string }[] = [
  { id: "ask", label: "Ask", hint: "Questions about the codebase" },
  { id: "plan", label: "Planning", hint: "Reading the repo and writing the plan" },
  { id: "build", label: "Builds (S, M)", hint: "Small and medium changes" },
  { id: "bigBuild", label: "Builds (L, XL)", hint: "Large changes the planner sized L or XL" },
  { id: "review", label: "Review", hint: "Reviewing the diff for issues" },
  { id: "qa", label: "QA", hint: "Testing the preview" },
  { id: "setup", label: "Setup and verify", hint: "Getting a repo running" },
];

/** A sensible starting split: cheap, frequent work on your model; planning, big builds and setup on the frontier model. */
export const DEFAULT_BY_KIND: Record<RouteKind, "own" | "frontier"> = {
  ask: "own", plan: "frontier", build: "own", bigBuild: "frontier", review: "own", qa: "own", setup: "frontier",
};

export function routeKind(runKind: string, size: string | null | undefined): RouteKind {
  if (runKind === "build") return size === "L" || size === "XL" ? "bigBuild" : "build";
  if (runKind === "verify" || runKind === "snapshot" || runKind === "setup") return "setup";
  return (["ask", "plan", "review", "qa"].includes(runKind) ? runKind : "plan") as RouteKind;
}

/** Which concrete model an "Auto" run uses, and whether it may fall back to the frontier model. */
export function route(r: Routing | undefined, runKind: string, size: string | null | undefined, fallbackModel: string) {
  if (!r?.own || !r?.frontier) return { model: fallbackModel, side: "frontier" as const, kind: routeKind(runKind, size), fallback: null };
  const kind = routeKind(runKind, size);
  const side = r.byKind?.[kind] ?? DEFAULT_BY_KIND[kind];
  return {
    model: side === "own" ? r.own : r.frontier, side, kind,
    fallback: side === "own" && r.fallback !== false && r.frontier !== r.own ? r.frontier : null,
  };
}
