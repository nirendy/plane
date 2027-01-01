import type { Session } from "@plane/domain/session";
import {
  mark,
  Refusal,
  start,
  type Mark,
  type Moment,
} from "@plane/domain/marks";
import { reconcileInbox } from "@plane/domain/decisions";
import { checkMergeReply } from "./view";
import type { SessionStore } from "../ports";

export type { Mark };
export function ticketFor(s: Session | undefined, id: string) {
  const a = s?.routes?.[id]?.attention;
  if (s?.routes?.[id]?.owner !== "user") return {};
  const topic = s?.topics.find((t) => t.id === id && t.state === "open");
  if (!topic) return {};
  return {
    ticket: {
      question: topic.question,
      request: topic.next,
      reply: a?.reply ?? "",
      judgment: a?.judgment?.level ?? "unknown",
    },
  };
}

export function paths(store: SessionStore) {
  const at = (thread: string) =>
    store.sessions().find((s) => s.threadId === thread);
  return {
    at,
    save(this: void, thread: string, m: Mark, now: Moment) {
      const s = at(thread);
      const marked = s ? mark(s, m, now) : first(thread, m, now);
      if (marked === s) return marked;
      const next = m.type === "decision" ? marked : reconcileInbox(marked, s);
      if (m.type === "handoff" || m.type === "revise" || m.type === "assess") {
        const { ticket } = ticketFor(next, m.id);
        const attention = next.routes?.[m.id]?.attention;
        if (ticket && attention) checkMergeReply(ticket.request, attention);
      }
      store.write(next);
      return next;
    },
  };
}

function first(thread: string, m: Mark, now: Moment) {
  if (m.type !== "open")
    throw new Refusal("No path here yet. Open the main question first.");
  return start(crypto.randomUUID(), thread, m.question, now.at);
}
