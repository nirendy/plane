import type { Session, FollowUp, WorkItem, Disposition } from "../session";

export function blocked(s: Session, topic?: string) {
  return [
    s.brief?.request,
    ...(s.decisionQueue ?? []).map((c) => c.request),
  ].some(
    (r) =>
      r?.timing === "blocker" &&
      !(topic && r.independentTopics?.includes(topic)),
  );
}

export function eligible(s: Session, topic: string) {
  const route = s.routes?.[topic];
  const t = s.topics.find((t) => t.id === topic);
  return (
    !!s.threadId &&
    !s.busy &&
    !s.error &&
    (!s.control || s.control.mode === "open") &&
    !s.control?.signals.some((x) => x.status !== "acknowledged") &&
    !blocked(s, topic) &&
    t?.state === "open" &&
    t.stance !== "rejected" &&
    route?.scope === "in" &&
    route.owner === "agent"
  );
}

function prepare(
  token: string,
  s: Session,
  job: Pick<FollowUp, "topic" | "task">,
): FollowUp {
  if (
    !job ||
    typeof job.task !== "string" ||
    !job.task.trim() ||
    job.task.length > 500 ||
    !eligible(s, job.topic)
  )
    throw Error(
      "Choose an open in-scope agent task without pending signals or blockers.",
    );
  return {
    token,
    topic: job.topic,
    task: job.task.trim(),
    status: "ready",
    note: "Scheduled after the current turn",
  };
}

export function continuation(s?: Session) {
  const job = s?.followUp;
  if (
    !s ||
    !job ||
    !["sending", "sent"].includes(job.status) ||
    !eligible(s, job.topic)
  )
    return { stop: "No actionable task." };
  const last = !s.pendingWork?.length;
  return {
    threadId: s.threadId,
    revision: s.revision,
    topic: job.topic,
    task: job.task,
    phase: s.brief?.phase,
    boundary: s.goal?.boundary,
    ...(last
      ? { review: remaining(s).map((x) => x.topic) }
      : { queued: s.pendingWork!.length }),
  };
}

export function remaining(s: Session) {
  return s.topics
    .filter(
      (t) =>
        t.state === "open" &&
        t.stance !== "rejected" &&
        s.routes?.[t.id]?.scope === "in" &&
        s.routes[t.id].owner === "agent",
    )
    .map(({ id, next }) => ({ topic: id, next }));
}

export function interrupt(s: Session): Session {
  if (!s.followUp) return s;
  const { topic, task } = s.followUp;
  return {
    ...s,
    followUp: undefined,
    pendingWork: undefined,
    interruptedWork: [{ topic, task }, ...(s.pendingWork ?? [])],
  };
}

export function transition(
  s: Session,
  proposed: Session,
  token: string,
  target: string,
  finishToken?: string,
  followUp?: WorkItem,
  queue?: WorkItem[],
  workReview?: Disposition[],
) {
  const updated = { ...proposed };
  const pending = [...(s.pendingWork ?? [])];

  if (
    finishToken !== undefined &&
    s.brief?.request?.timing === "blocker" &&
    updated.brief &&
    !updated.brief.request
  ) {
    updated.brief = {
      ...updated.brief,
      request: s.brief.request,
      nextTicket: s.brief.nextTicket,
    };
  }
  if (finishToken !== undefined) {
    if (
      !s.followUp ||
      s.followUp.token !== finishToken ||
      s.followUp.topic !== target ||
      !["sent", "sending"].includes(s.followUp.status)
    )
      throw Error("No matching dispatched task.");
    delete updated.followUp;
  }
  if (queue !== undefined && (!followUp || !Array.isArray(queue)))
    throw Error("Queue requires a first task.");
  if (followUp !== undefined) {
    if (updated.followUp || (queue?.length ?? 0) + pending.length >= 12)
      throw Error("Outstanding follow-up or too many tasks.");
    const tasks = new Set([s.followUp?.task, ...pending.map((x) => x.task)]);
    for (const job of [followUp, ...(queue ?? [])]) {
      const { task, topic } = prepare(token, updated, job);
      if (tasks.has(task)) throw Error("Duplicate follow-up.");
      tasks.add(task);
      pending.push({ task, topic });
    }
    updated.interruptedWork = updated.interruptedWork?.filter(
      (x) => !tasks.has(x.task),
    );
    delete updated.workReview;
  }
  if (!updated.followUp && pending.length) {
    const waiting = pending.filter((job) => blocked(updated, job.topic));
    if (waiting.length) {
      updated.interruptedWork = [
        ...(updated.interruptedWork ?? []),
        ...waiting,
      ];
      for (const job of waiting) pending.splice(pending.indexOf(job), 1);
    }
    const i = pending.findIndex((job) => eligible(updated, job.topic));
    if (i === -1) {
      updated.interruptedWork = [
        ...(updated.interruptedWork ?? []),
        ...pending,
      ];
      delete updated.pendingWork;
    } else {
      updated.followUp = prepare(token, updated, pending.splice(i, 1)[0]);
      updated.pendingWork = pending;
    }
  }
  if (
    workReview !== undefined ||
    (finishToken !== undefined && !updated.followUp)
  ) {
    if (updated.followUp || !Array.isArray(workReview))
      throw Error(
        "Before stopping, queue remaining work or provide workReview with evidence or a dependency for every open agent topic.",
      );
    const required = new Set(remaining(updated).map((x) => x.topic));
    updated.workReview = workReview.map(({ topic, state, reason }) => {
      if (
        !required.delete(topic) ||
        !["verified", "waiting", "blocked"].includes(state) ||
        typeof reason !== "string" ||
        !reason.trim() ||
        reason.length > 500
      )
        throw Error("Invalid or duplicate work disposition.");
      return { topic, state, reason: reason.trim() };
    });
    if (required.size)
      throw Error(`Missing dispositions for: ${[...required].join(", ")}`);
    delete updated.pendingWork;
  }
  return updated;
}
