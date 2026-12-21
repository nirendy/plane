import { reconcileInbox } from "../domain/decisions";
import {
  continuation,
  eligible,
  transition,
  interrupt,
} from "../domain/continuation";
import {
  wake,
  acknowledge,
  amend,
  context,
  controls,
  signalPrompt,
} from "./checkpoints";
import type { Signal, Checkpoint } from "../domain/session";
import type { SessionStore, ThreadGateway, ActivityReader } from "./ports";
import { requestIds } from "../domain/goals";

import { applyAgent, applyUser, newSession } from "../domain/topics";
import type { Session, Action } from "../domain/session";
import type { MapResult } from "../domain/session";

type Change = { sessionId?: string; revision?: number; action: Action };
export class Conflict extends Error {}
export function workspace(
  storePort: SessionStore,
  bridge: ThreadGateway,
  notify: () => void,
  readActivity: ActivityReader = () => null,
) {
  const { sessions, write } = storePort;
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
    reconcileInbox(s, previous);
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
      threads = await bridge.threads();
      warning = "";
    } catch {
      warning = "T3 unavailable. Local maps still work.";
    }
    notify();
  }
  async function ask(s: Session, id: string, text: string, reply: boolean) {
    let answer: string | undefined;
    try {
      const result = await bridge.ask(s, id, text, reply);
      s = latest(s.id);
      if (typeof result?.answer === "string")
        answer = result.answer.slice(0, 6000);
      const updated = applyAgent(s, id, result);
      store({
        ...updated,
        ...(reply && s.delivery?.guided && !result.brief
          ? {
              brief: {
                phase: s.brief?.phase ?? "",
                status: "Reply received. No new request.",
                next: "",
              },
            }
          : {}),
        busy: false,
        error: "",
        ...(reply
          ? {
              delivery: {
                ...s.delivery,
                id,
                text,
                status: "received" as const,
                response: answer,
              },
            }
          : {}),
      });
    } catch (e) {
      s = latest(s.id);
      const error =
        e instanceof Error ? e.message.slice(0, 300) : "Unable to update map.";
      const failed = { ...s, revision: s.revision + 1, busy: false, error };
      if (reply && s.delivery?.guided)
        failed.brief = {
          phase: s.brief?.phase ?? "",
          status: answer
            ? "Reply received. Map update failed."
            : "Reply saved locally. Delivery not confirmed.",
          next: "Check the linked thread.",
        };
      if (reply)
        failed.delivery = answer
          ? { ...s.delivery!, status: "received", response: answer }
          : { ...s.delivery!, status: "failed" };
      if (answer)
        failed.history = [
          ...s.history,
          {
            at: new Date().toISOString(),
            who: "agent",
            topic: id,
            text: answer,
          },
        ];
      store(failed);
    }
  }
  async function deliver(s: Session, x: Signal) {
    let note: string, status: Signal["status"];
    try {
      const delivery = await bridge.signal(s.threadId!, signalPrompt(s, x));
      note = `T3: ${delivery}. Awaiting agent receipt.`;
      status = "queued";
    } catch (e) {
      note = e instanceof Error ? e.message : "Delivery uncertain. Check T3.";
      status = "failed";
    }
    const now = latest(s.id),
      c = controls(now);
    if (!c.signals.some((t) => t.id === x.id && t.status === "sending")) return;
    store({
      ...now,
      revision: now.revision + 1,
      control: {
        ...c,
        signals: c.signals.map((t) =>
          t.id === x.id ? { ...t, status, note } : t,
        ),
      },
    });
  }

  const checking = new Set<string>();
  async function advance(work: { id: string; status: string }[] | null) {
    await Promise.all(
      sessions().map(async (s) => {
        const job = s.followUp;
        if (!job || job.status !== "ready" || checking.has(s.id) || !s.threadId)
          return;
        const run = work?.find((t) => t.id === s.threadId);
        if (!run || run.status === "running" || s.busy) return;
        const mark = (status: "sending" | "sent" | "held", note: string) => {
          const now = latest(s.id);
          if (now.followUp?.token !== job.token) return;
          store({
            ...now,
            revision: now.revision + 1,
            followUp: { ...job, status, note },
          });
        };
        if (
          !["completed", "idle"].includes(run.status) ||
          !eligible(s, job.topic)
        ) {
          mark(
            "held",
            "Not sent · check thread state, blockers or changes to scope.",
          );
          return;
        }
        checking.add(s.id);
        try {
          const delivery = await bridge.signal(s.threadId, wake(job), () => {
            if (latest(s.id).revision !== s.revision) return false;
            mark("sending", "Sending to T3 · delivery not yet confirmed");
            return true;
          });
          mark("sent", `T3: ${delivery} · awaiting agent report`);
        } catch (e) {
          mark(
            "held",
            e instanceof Error
              ? e.message.slice(0, 200)
              : "Check T3 before retrying.",
          );
        } finally {
          checking.delete(s.id);
        }
      }),
    );
  }
  function change({ sessionId, revision, action: a }: Change) {
    if (a.type === "create") {
      if (a.threadId != null) {
        if (!threads.some((t) => t.id === a.threadId))
          throw Error("Choose a T3 thread in this project.");
        if (sessions().some((s) => s.threadId === a.threadId))
          throw Error("This thread already has a map.");
      }
      return store(newSession(a.title, a.group, a.threadId ?? undefined));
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
      return store({ ...old, revision: s.revision + 1 });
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
      for (const id of ids) next = applyUser(next, { type: "ask", id, text });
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
        next = applyUser(next, { type: "ask", id: item.id, text: item.text });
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
    return store(applyUser(s, a), s);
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
    queue?: import("../domain/session").WorkItem[];
    workReview?: import("../domain/session").Disposition[];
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
    const updated = applyAgent(s, target, result);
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
    reconcileInbox(updated, s);
    transition(s, updated, target, finishToken, followUp, queue, workReview);
    if (recoveredReply !== undefined) {
      const previous = storePort.latest(s.id);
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
    read(params: URLSearchParams) {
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
        out.changes = changes.slice(0, 20);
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
