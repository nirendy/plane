import { requestReply } from "./prompt";
import type { Session, Signal } from "@plane/domain/session";
import { applyAgent } from "@plane/domain/topics";
import { eligible } from "@plane/domain/continuation";
import { controls, signalPrompt, wake } from "./checkpoints";
import type {
  ReplyRequester,
  NotificationDelivery,
  SessionStore,
} from "../ports";
interface DeliveryContext {
  request: ReplyRequester;
  send: NotificationDelivery;
  sessions: SessionStore["sessions"];
  latest(this: void, id: string): Session;
  store(this: void, session: Session, undo?: Session): Session;
  undo: SessionStore["undo"];
}
export function delivery({
  request,
  send,
  sessions,
  latest,
  store,
  undo,
}: DeliveryContext) {
  async function ask(s: Session, id: string, text: string, reply: boolean) {
    let answer: string | undefined;
    try {
      const result = await requestReply(request, s, id, text, reply);
      s = latest(s.id);
      if (typeof result?.answer === "string")
        answer = result.answer.slice(0, 6000);
      const updated = applyAgent(new Date().toISOString(), s, id, result);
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
      const delivery = await send({
        recipient: x.recipient ?? s.threadId!,
        main: s.threadId!,
        message: signalPrompt(s, x),
      });
      note = `T3: ${delivery}. Awaiting agent receipt.`;
      status = "queued";
    } catch (e) {
      note = e instanceof Error ? e.message : "Delivery uncertain. Check T3.";
      status = "failed";
    }
    const now = latest(s.id),
      c = controls(now);
    if (!c.signals.some((t) => t.id === x.id && t.status === "sending")) return;
    store(
      {
        ...now,
        revision: now.revision + 1,
        control: {
          ...c,
          signals: c.signals.map((t) =>
            t.id === x.id ? { ...t, status, note } : t,
          ),
        },
      },
      undo(now.id),
    );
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
          const delivery = await send({
            main: s.threadId,
            recipient: s.threadId,
            message: wake(job),
            claim: () => {
              if (latest(s.id).revision !== s.revision) return false;
              mark("sending", "Sending to T3 · delivery not yet confirmed");
              return true;
            },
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
  return { ask, deliver, advance };
}
