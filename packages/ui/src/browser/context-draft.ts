import type { Topic, Session } from "@plane/protocol";
import type { Tree } from "./navigation.js";
import {
  ancestors,
  layoutOrderAll,
  routeOf,
  ctl,
  ownersOf,
} from "./navigation.js";
export function planContext(
  s: Session,
  tr: Tree,
  {
    destination,
    rule,
    threadInfo,
  }: {
    destination: (s: Session, tr: Tree) => string;
    rule: (s: Session, id: string) => string;
    threadInfo: (id: string, session: Session) => { title: string };
  },
) {
  const end = destination(s, tr),
    ids = [...ancestors(end, tr), end],
    route = new Set(ids);
  const modes = new Map<string, string>(),
    inherited = new Map<string, string>(),
    parts = [],
    omitted = [],
    brief: Topic[] = [],
    kept: Topic[] = [];
  const queued = new Set(
    [s.followUp, ...(s.pendingWork || [])]
      .filter((x) => x != null)
      .map((x) => x.topic),
  );
  for (const id of layoutOrderAll(tr)) {
    const t = tr.by.get(id)!,
      p = tr.par.get(id) ?? "",
      manual = rule(s, id),
      onPath = route.has(id);
    let mode = manual !== "auto" ? manual : inherited.get(p);
    if (!mode)
      mode = onPath
        ? "keep"
        : t.state === "parked" ||
            t.stance === "rejected" ||
            routeOf(s, id, tr).scope === "outside"
          ? "omit"
          : "brief";

    if (manual !== "auto" || inherited.has(p) || !onPath)
      inherited.set(id, mode === "brief" ? "omit" : mode);
    if (onPath || queued.has(id) || id === s.focus) mode = "keep";
    modes.set(id, mode);
    if (mode === "omit") {
      omitted.push(t);
      continue;
    }
    const r = routeOf(s, id, tr),
      full = mode === "keep";
    (full ? kept : brief).push(t);
    const label = `${t.question} [${id}${t.parent ? " ← " + t.parent : ""}; ${t.state}; ${t.stance}; ${r.scope}]`;
    const owner = ownersOf(s, id, tr);
    const body = full
      ? [
          t.summary,
          owner.from &&
            `Owners: ${owner.threads.map((k) => threadInfo(k, s).title).join(", ")}`,
          t.next && `Next: ${t.next}`,
          r.revisit && `Revisit: ${r.revisit}`,
          t.source && `Source: ${t.source}`,
        ]
          .filter(Boolean)
          .join(" · ")
      : t.summary || t.next || "No saved summary";
    parts.push(
      `${full ? "Keep" : "Brief"}: ${label}${body ? " — " + body : ""}`,
    );
  }
  const text = [
    `Plane · ${s.title} · r${s.revision}`,
    `Goal: ${s.goal?.destination || tr.root.question}`,
    s.goal?.boundary && `Boundary: ${s.goal.boundary}`,
    `Route: ${ids.join(" → ")}`,
    `Actual focus: ${s.focus} · ${ctl(s).mode} · ${s.involvement || "checkpoints"}`,
    s.brief?.status,
    s.brief?.next && `Next: ${s.brief.next}`,
    ...[s.brief, ...(s.decisionQueue || [])]
      .map((b) => b?.request)
      .filter((q) => q !== undefined)
      .map((q) => `Decision (${q.timing}): ${q.question}`),
    ...[s.followUp, ...(s.pendingWork || [])]
      .filter((x) => x != null)
      .map(
        (j) =>
          `Work (${"status" in j && typeof j.status === "string" ? j.status : "queued"} · ${j.topic}): ${j.task}`,
      ),
    ...(s.interruptedWork || []).map(
      (j) => `Not scheduled (${j.topic}): ${j.task}`,
    ),
    ...(s.workReview || [])
      .filter((x) => x.state !== "verified")
      .map((x) => `${x.state} (${x.topic}): ${x.reason}`),
    ...ctl(s)
      .signals.filter((x) => x.status !== "acknowledged")
      .map((x) => `Pending ${x.kind}: ${x.text}`),
    ctl(s).checkpoint && `Checkpoint: ${JSON.stringify(ctl(s).checkpoint)}`,
    "Reference only. Check live state before acting. No new permissions.",
    ...parts,
    s.threadId && `Read current state: plane-agent read ${s.threadId}`,
  ]
    .filter(Boolean)
    .join("\n");
  return { ids, end, modes, kept, brief, omitted, text };
}
