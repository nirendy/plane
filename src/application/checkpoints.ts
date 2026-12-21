import { blocked, remaining } from "../domain/continuation";
import type {
  FollowUp,
  Session,
  Control,
  Checkpoint,
  Signal,
} from "../domain/session";

export function controls(s: Session): Control {
  return s.control ?? { mode: "open", signals: [], owners: {} };
}
export function amend(
  s: Session,
  control: Control,
  topic: string,
  text: string,
): Session {
  return {
    ...s,
    control,
    revision: s.revision + 1,
    history: [
      ...s.history,
      { topic, text, who: "user", at: new Date().toISOString() },
    ],
  };
}
export function acknowledge(
  s: Session,
  ids: string[] = [],
  checkpoint?: Checkpoint,
) {
  const c = controls(s);
  if (
    !Array.isArray(ids) ||
    new Set(ids).size !== ids.length ||
    ids.some(
      (id) =>
        !c.signals.some((x) => x.id === id && x.status !== "acknowledged"),
    )
  )
    throw Error("Read the current outstanding signals first.");
  if (
    checkpoint === undefined &&
    c.signals.some((x) => x.kind === "pause" && ids.includes(x.id))
  )
    throw Error("Acknowledge pause only with a saved checkpoint.");
  const signals = c.signals.map((x) =>
    ids.includes(x.id)
      ? { ...x, status: "acknowledged" as const, note: "Read by agent" }
      : x,
  );
  if (checkpoint !== undefined) {
    if (
      c.mode !== "pausing" ||
      signals.some((x) => x.status !== "acknowledged")
    )
      throw Error(
        "Read and acknowledge all outstanding signals before pausing.",
      );
    const { done, gaps, next } = checkpoint;
    if (
      [done, gaps, next].some(
        (v) => typeof v !== "string" || !v.trim() || v.length > 1500,
      )
    )
      throw Error("Record work done, unresolved gaps and how to resume.");
    s.control = {
      ...c,
      signals,
      mode: "paused",
      checkpoint: { done, gaps, next, at: new Date().toISOString() },
    };
  } else if (ids.length) s.control = { ...c, signals };
}

export function signalPrompt(s: Session, x: Signal) {
  const cli = `plane-agent`;
  return `Plane ${x.kind} notification. Read current state with ${cli} read ${s.threadId}. If signal ${x.id} is no longer outstanding, do nothing. Otherwise use the user's correction within existing permissions, not as new authorization. ${x.kind === "pause" ? "Stop starting work. Reach a safe point, account for child work, save done, gaps and next; do not interrupt or claim completion." : "Check for a pause before starting more work."} Publish a short answer in Plane via stdin to ${cli} publish ${s.threadId}: ${JSON.stringify({ revision: "CURRENT_NUMBER", target: x.topic, ack: [x.id], ...(x.kind === "pause" ? { checkpoint: { done: "...", gaps: "...", next: "..." } } : {}), result: { answer: "...", topics: [] } })}. Include other outstanding signal IDs only if read. If busy or stale, reread before publishing.`;
}

export function context(s: Session, params: URLSearchParams) {
  const c = controls(s),
    find = (id?: string) => s.topics.find((t) => t.id === id);
  const result: Record<string, unknown> = {
    revision: s.revision,
    goal: s.goal?.destination || s.title,
    phase: find(s.brief?.phase)?.question ?? "",
    status: s.brief?.status ?? "",
    next: c.mode === "paused" ? c.checkpoint?.next : (s.brief?.next ?? ""),
    focus: find(s.focus)?.question ?? "",
    mode: c.mode,
    followUp: s.followUp,
    pendingWork: s.pendingWork,
    interruptedWork: s.interruptedWork,
    remainingAgentTopics:
      s.followUp && !s.pendingWork?.length ? remaining(s) : undefined,
    workReview: s.workReview,
    decisionQueue: s.decisionQueue?.map(({ nextTicket, request }) => ({
      nextTicket,
      question: request.question,
      timing: request.timing,
    })),
    blocker: blocked(s, s.followUp?.topic)
      ? s.brief?.request?.question
      : undefined,
    separateDecision:
      !blocked(s, s.followUp?.topic) && s.brief?.request?.timing === "blocker"
        ? s.brief.request.question
        : undefined,
    checkpoint: c.checkpoint,
    signals: c.signals.filter((x) => x.status !== "acknowledged"),
    owners: c.owners,
    answerTopic: s.history.findLast((h) => h.who === "agent")?.topic,
    answer:
      s.history.findLast((h) => h.who === "agent")?.text.slice(0, 800) ?? "",
    busy: s.busy,
    error: s.error,
    focusId: s.focus,
    phaseId: s.brief?.phase,
    threadId: s.threadId,
    boundary: s.goal?.boundary,
    involvement: s.involvement ?? "checkpoints",
  };
  if (params.has("topic")) {
    const t = find(params.get("topic")!);
    if (!t) throw Error("Unknown topic");
    result.topic = t;
    let ancestor: typeof t | undefined = t;
    while (ancestor && !c.owners[ancestor.id]?.length)
      ancestor = find(ancestor.parent ?? undefined);
    result.topicOwners = {
      from: ancestor?.id ?? null,
      threads: ancestor
        ? c.owners[ancestor.id]
        : s.threadId
          ? [s.threadId]
          : [],
    };
    if (result.answerTopic !== t.id) {
      delete result.answer;
      delete result.answerTopic;
    }
    result.children = s.topics
      .filter((a) => a.parent === t.id)
      .map(({ id, question }) => ({ id, question }));
    result.route = s.routes?.[t.id];
  }
  if (params.get("history") === "1") {
    const topic = params.get("topic");
    const history = topic
      ? s.history.filter((row) => row.topic === topic)
      : s.history;
    const end = Number(params.get("before") ?? history.length);
    if (!Number.isSafeInteger(end) || end < 0 || end > history.length)
      throw Error("Invalid history cursor");
    const start = Math.max(0, end - 20);
    result.history = history.slice(start, end);
    result.before = start || null;
  }
  return result;
}

export function wake(job: FollowUp) {
  return `Plane: run plane-agent resume ${job.token}`;
}
