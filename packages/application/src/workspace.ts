import { recipient, savedChange } from "./coordination/notifications";
import { delivery } from "./coordination/delivery";
import { reconcileInbox } from "@plane/domain/decisions";
import {
  continuation,
  transition,
  interrupt,
} from "@plane/domain/continuation";
import {
  acknowledge,
  amend,
  context,
  controls,
} from "./coordination/checkpoints";
import type { Signal, Checkpoint } from "@plane/domain/session";
import type {
  SessionStore,
  SessionDiscovery,
  ReplyRequester,
  NotificationDelivery,
  TranscriptReader,
  ActivityReader,
} from "./ports";
import { requestIds } from "@plane/domain/goals";

import { applyAgent, applyUser, newSession } from "@plane/domain/topics";
import type { Session, Action } from "@plane/domain/session";
import type { MapResult } from "@plane/domain/session";

type Change = { sessionId?: string; revision?: number; action: Action };
export class Conflict extends Error {}
export function workspace(
  storePort: SessionStore,
  {
    threads: discover,
    ask: request,
    signal: send,
  }: {
    threads: SessionDiscovery;
    ask: ReplyRequester;
    signal: NotificationDelivery;
  },
  notify: () => void,
  readActivity: ActivityReader = () => null,
  transcript?: TranscriptReader,
) {
  const { sessions, write } = storePort;
  function edit(s: Session, action: Action) {
    return applyUser(
      { at: new Date().toISOString(), id: crypto.randomUUID() },
      s,
      action,
    );
  }
  function latest(id: string) {
    const session = storePort.latest(id);
    if (!session) throw new Conflict("Session no longer exists.");
    return session;
  }

  function childSnapshot(id: string) {
    const family = readActivity([id]);
    if (!family?.some((row) => row.id === id)) return null;
    return family
      .filter((row) => row.id !== id && row.status !== "completed")
      .map((row) => ({
        id: row.id,
        parent: row.parent ?? null,
        title: row.title || row.id,
        status: row.status || "unknown",
      }));
  }
  function store(s: Session, undo?: Session) {
    const previous = storePort.latest(s.id);
    const d = s.delivery;
    if (d?.status === "received" && previous?.delivery?.status !== "received") {
      s.answeredTickets = [
        ...new Set([
          ...(s.answeredTickets ?? []),
          d.id,
          ...(d.related ?? []).map((x) => x.id),
        ]),
      ];
    }
    s = reconcileInbox(s, previous);
    write(s, undo);
    notify();
    return s;
  }
  for (const s of sessions())
    if (s.followUp?.status === "sending")
      store({
        ...s,
        revision: s.revision + 1,
        followUp: {
          ...s.followUp,
          status: "held",
          note: "Restart during send. Check T3 before retrying.",
        },
      });
  for (const s of sessions())
    if (s.busy || s.control?.signals.some((x) => x.status === "sending"))
      store({
        ...s,
        control: {
          ...controls(s),
          signals: controls(s).signals.map((x) =>
            x.status === "sending"
              ? {
                  ...x,
                  status: "failed",
                  note: "Delivery uncertain after restart. Check T3.",
                }
              : x,
          ),
        },
        revision: s.revision + 1,
        busy: false,
        ...(s.delivery?.status === "sending"
          ? { delivery: { ...s.delivery, status: "failed" as const } }
          : {}),
        error: "Plane restarted. Check the linked T3 thread before retrying.",
      });
  let threads: { id: string; title: string }[] = [];
  let warning = "Loading project threads…";
  async function refresh() {
    try {
      threads = await discover();
      warning = "";
    } catch {
      warning = "T3 unavailable. Local maps still work.";
    }
    notify();
  }
  const { ask, deliver, advance } = delivery({
    request,
    send,
    undo: storePort.undo,
    sessions,
    latest,
    store,
  });
  function saveEdit(s: Session, next: Session, action: Action) {
    const undo = action.type === "undo";
    const c = controls(s);
    const reversed = undo
      ? c.signals.find(
          (x) =>
            x.kind === "change" &&
            !next.control?.signals.some((old) => old.id === x.id),
        )
      : undefined;
    const signal = savedChange(next, action, readActivity, reversed);
    if (!signal)
      return store(
        undo ? { ...next, control: s.control } : next,
        undo ? undefined : s,
      );
    const signals = c.signals.filter((x) => x.id !== reversed?.id);
    const saved = store(
      { ...interrupt(next), control: { ...c, signals: [...signals, signal] } },
      undo ? undefined : s,
    );
    void deliver(saved, signal);
    return saved;
  }
  function change({ sessionId, revision, action: a }: Change) {
    if (a.type === "create") {
      if (a.threadId != null) {
        if (!threads.some((t) => t.id === a.threadId))
          throw Error("Choose a T3 thread in this project.");
        if (sessions().some((s) => s.threadId === a.threadId))
          throw Error("This thread already has a map.");
      }
      return store(
        newSession(
          crypto.randomUUID(),
          a.title,
          a.group,
          a.threadId ?? undefined,
        ),
      );
    }
    const s = sessions().find((row) => row.id === sessionId);
    if (!s || s.revision !== revision)
      throw new Conflict("This map has changed. Refresh before editing.");
    const c = controls(s);
    if (a.type === "cancelFollowUp") {
      if (!s.followUp) throw Error("No scheduled task.");
      return store(
        amend(
          interrupt(s),
          c,
          s.followUp.topic,
          "Cleared follow-up. Already running work needs a safe pause.",
        ),
      );
    }
    if (a.type === "steer" || a.type === "pause") {
      if (
        !s.threadId ||
        c.mode !== "open" ||
        !s.topics.some((t) => t.id === a.id)
      )
        throw Error("Choose an open linked session and valid topic.");
      const text =
        a.type === "steer" ? a.text.trim() : "Pause at the next safe point.";
      if (!text || text.length > 4000)
        throw Error("Write a correction up to 4000 characters.");
      const x: Signal = {
        id: crypto.randomUUID(),
        kind: a.type,
        recipient:
          a.type === "steer" ? recipient(s, [a.id], readActivity) : s.threadId,
        at: new Date().toISOString(),
        topic: a.id,
        text,
        status: "sending",
      };
      const next = store(
        amend(
          interrupt(s),
          {
            ...c,
            mode: a.type === "pause" ? "pausing" : "open",
            signals: [...c.signals, x],
          },
          a.id,
          `[${a.type}] ${text}`,
        ),
      );
      void deliver(next, x);
      return next;
    }
    if (a.type === "owners") {
      if (
        !s.threadId ||
        !s.topics.some((t) => t.id === a.id) ||
        !Array.isArray(a.threads)
      )
        throw Error("Select a linked topic.");
      const family = new Set([
        s.threadId,
        ...(readActivity([s.threadId]) ?? []).map((row) => row.id),
      ]);
      if (a.threads.some((id) => !family.has(id)))
        throw Error("Choose only threads in this conversation.");
      const owners = { ...c.owners };
      if (a.threads.length)
        Object.defineProperty(owners, a.id, {
          value: [...new Set(a.threads)],
          enumerable: true,
        });
      else delete owners[a.id];
      return store(
        amend(s, { ...c, owners }, a.id, "Topic responsibility updated."),
      );
    }
    if (s.busy)
      throw new Conflict("Wait for the active answer before editing this map.");
    if (a.type === "resumeSession") {
      if (c.mode !== "paused")
        throw Error("Wait for the saved checkpoint first.");
      return store(
        amend(
          s,
          { ...c, mode: "open" },
          s.focus,
          "Session reopened. No task started.",
        ),
      );
    }
    if (c.mode !== "open" && ["ask", "reply", "guided"].includes(a.type))
      throw Error("Session is pausing or paused.");
    if (a.type === "undo") {
      const old = storePort.undo(s.id);
      if (!old) throw Error("Only the latest local edit can be undone.");
      return saveEdit(s, { ...old, revision: s.revision + 1 }, a);
    }
    if (a.type === "guided") {
      if (!s.threadId) throw Error("Link a thread to reply.");
      const ids = requestIds(s),
        r = s.brief!.request!;
      const note = a.text.trim();
      if (!r.effort && !note) throw Error("Write a reply first.");
      if (
        r.effort &&
        (typeof a.success !== "boolean" ||
          !Number.isInteger(a.effort) ||
          a.effort! < 1 ||
          a.effort! > 5)
      )
        throw Error("Record both outcome and perceived effort (1–5).");
      const text = `${r.question}\n${r.effort ? `Succeeded: ${a.success ? "yes" : "no"}. My effort: ${a.effort}/5. ` : ""}${note}`;
      let next = s;
      for (const id of ids) next = edit(next, { type: "ask", id, text });
      const pending = store({
        ...next,
        revision: s.revision + 1,
        busy: true,
        error: "",
        ...(r.effort
          ? {
              trials: [
                ...(s.trials ?? []),
                {
                  at: new Date().toISOString(),
                  question: r.question,
                  success: a.success!,
                  effort: a.effort!,
                  topics: ids,
                },
              ],
            }
          : {}),
        brief: {
          phase: s.brief!.phase,
          status: "Input saved. Waiting for the agent.",
          next: "",
        },
        delivery: {
          guided: true,
          recipient: recipient(s, ids, readActivity),
          id: ids[0],
          text,
          related: ids.slice(1).map((id) => ({ id, text })),
          status: "sending",
        },
      });
      void ask(pending, ids[0], text, true);
      return pending;
    }
    if (a.type === "ask" || a.type === "reply") {
      if (!s.threadId)
        throw Error("Local draft. Create a linked session to ask T3.");
      const reply = a.type === "reply";
      const related = a.type === "reply" ? (a.related ?? []) : [];
      if (!Array.isArray(related) || related.length > 15)
        throw Error("Select up to 16 tickets.");
      const seen = new Set<string>();
      let next = s;
      for (const item of [a, ...related]) {
        const topic = s.topics.find((t) => t.id === item.id);
        if (
          reply &&
          (!topic ||
            seen.has(item.id) ||
            topic.state !== "open" ||
            topic.stance === "rejected" ||
            s.routes?.[item.id]?.owner !== "user")
        )
          throw Error("Select distinct open tickets that need you.");
        seen.add(item.id);
        next = edit(next, { type: "ask", id: item.id, text: item.text });
      }
      const pending = store({
        ...next,
        revision: s.revision + 1,
        busy: true,
        error: "",
        ...(reply
          ? {
              delivery: {
                id: a.id,
                recipient: recipient(s, [...seen], readActivity),
                text: a.text,
                ...(related.length
                  ? { related: related.map(({ id, text }) => ({ id, text })) }
                  : {}),
                status: "sending" as const,
              },
            }
          : {}),
      });
      void ask(pending, a.id, a.text, reply);
      return pending;
    }
    return saveEdit(s, edit(s, a), a);
  }
  function publish({
    threadId,
    revision,
    target,
    result,
    followUp,
    finishToken,
    queue,
    workReview,
    receiptHistory,
    recoveredReply,
    ack,
    checkpoint,
  }: {
    threadId: string;
    revision: number;
    target: string;
    result: MapResult;
    followUp?: { topic: string; task: string };
    finishToken?: string;
    queue?: import("@plane/domain/session").WorkItem[];
    workReview?: import("@plane/domain/session").Disposition[];
    receiptHistory?: number[];
    recoveredReply?: string;
    ack?: string[];
    checkpoint?: Checkpoint;
  }) {
    const s = sessions().find((s) => s.threadId && s.threadId === threadId);
    if (!s || s.revision !== revision || s.busy)
      throw new Conflict(
        "No idle map at that revision. Read the selected map first.",
      );
    if (!s.topics.some((t) => t.id === target))
      throw Error("Select an existing target.");
    if (s.control?.mode === "paused")
      throw Error("Resume the session before publishing.");
    let updated = applyAgent(new Date().toISOString(), s, target, result);
    acknowledge(updated, ack, checkpoint);
    if (checkpoint && updated.control?.checkpoint)
      updated.control.checkpoint.children = childSnapshot(threadId);

    if (receiptHistory !== undefined) {
      if (!Array.isArray(receiptHistory))
        throw Error("Expected reply positions.");
      const ids = receiptHistory.map((i) => {
        const h = s.history[i];
        if (
          !Number.isInteger(i) ||
          h?.who !== "user" ||
          s.routes?.[h.topic]?.owner !== "user" ||
          h.text.startsWith("[") ||
          h.text === "Topic responsibility updated."
        )
          throw Error("Expected a reviewed user ticket reply.");
        const trial = s.trials?.find(
          (t) =>
            t.topics[0] === h.topic &&
            h.text.startsWith(t.question + "\n") &&
            t.topics.every((id, k) => {
              const row = s.history[i + k];
              return (
                row?.topic === id && row.who === "user" && row.text === h.text
              );
            }),
        );
        const response = s.history[i + (trial?.topics.length ?? 1)];
        if (response?.who !== "agent" || response.topic !== h.topic)
          throw Error("No matching agent response.");
        return trial?.topics ?? [h.topic];
      });
      updated.answeredTickets = [
        ...new Set([...(s.answeredTickets ?? []), ...ids.flat()]),
      ];
    }
    updated = transition(
      s,
      reconcileInbox(updated, s),
      crypto.randomUUID(),
      target,
      finishToken,
      followUp,
      queue,
      workReview,
    );
    if (recoveredReply !== undefined) {
      const d = s.delivery;
      if (
        !d ||
        d.status !== "failed" ||
        d.id !== target ||
        d.related?.length ||
        d.text !== recoveredReply
      )
        throw Error("No matching failed ticket reply.");
      updated.delivery = {
        ...d,
        status: "received",
        manual: true,
        response: result.answer,
      };
    }
    return store({ ...updated, error: "" });
  }
  return {
    turns(session: string, before: string | null) {
      const id = storePort.latest(session)?.threadId;
      if (!id) return null;
      if (!transcript) throw Error("Transcript unavailable.");
      return transcript(id, before);
    },
    read(params: URLSearchParams): Record<string, unknown> {
      if (params.has("continuation")) {
        const token = params.get("continuation");
        return continuation(
          sessions().find((row) => row.followUp?.token === token),
        );
      }
      const s = sessions().find(
        (s) =>
          s.id === params.get("session") ||
          (s.threadId && s.threadId === params.get("thread")),
      );
      if (!s) throw Error("Unknown session.");
      const out = context(s, params);
      if (s.control?.mode === "pausing" && s.threadId)
        out.pendingChildren = childSnapshot(s.threadId);
      if (params.has("since")) {
        const since = Number(params.get("since"));
        if (!Number.isSafeInteger(since) || since < 0 || since > s.revision)
          throw Error("Invalid revision");
        const changes = storePort.changes(s.id, since);
        const topic = params.get("topic");
        const page = changes.slice(0, 20);
        out.changes = topic
          ? page
              .filter((row) => row.topic === topic)
              .map((row) => ({
                ...row,
                topics: row.topics.filter((id) => id === topic),
              }))
          : page;
        out.through = page.at(-1)?.revision ?? since;
        out.more = changes.length > 20;
        out.reset = since < s.revision && changes[0]?.revision !== since + 1;
      }
      return out;
    },
    advance,
    change,
    publish,
    refresh,
    state: () => ({ sessions: sessions(), threads, warning }),
  };
}
