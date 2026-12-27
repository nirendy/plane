import {
  mark,
  Refusal,
  start,
  type Helper,
  type Mark,
  type Moment,
} from "@plane/domain/marks";
import { reconcileInbox } from "@plane/domain/decisions";
import type { Session } from "@plane/domain/session";
import type { HelperReader, SessionStore } from "../ports";

export type { Helper, Mark };
export function paths(store: SessionStore, find: HelperReader) {
  const at = (thread: string) =>
    store.sessions().find((s) => s.threadId === thread);
  const helpers = (s: Session) =>
    find(Object.values(s.control?.owners ?? {}).flat());
  return {
    at,
    helpers,
    save(this: void, thread: string, m: Mark, now: Omit<Moment, "helpers">) {
      const s = at(thread);
      const next = s
        ? reconcileInbox(
            mark(s, m, {
              ...now,
              helpers: m.type === "delegate" ? find([m.thread]) : helpers(s),
            }),
            s,
          )
        : first(thread, m, now);
      store.write(next);
      return next;
    },
  };
}

function first(thread: string, m: Mark, now: Omit<Moment, "helpers">) {
  if (m.type !== "open")
    throw new Refusal("No path here yet. Open the main question first.");
  return start(crypto.randomUUID(), thread, m.question, now.at);
}
