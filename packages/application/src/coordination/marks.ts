import { mark, type Mark } from "@plane/domain/marks";
import { gaps, returned, unowned, type Handoff } from "@plane/domain/review";
import { reconcileInbox } from "@plane/domain/decisions";
import { newSession } from "@plane/domain/topics";
import type { Session } from "@plane/domain/session";
import type {
  SessionStore,
  ThreadReader,
  CheckLog,
  CheckSender,
} from "../ports";

const settle = 15_000;
const recent = 600_000;
export const usage = `plane open "question" [--detour] [--under ID]
plane close [ID] "how it ended" [--all]
plane park [ID] "what would bring it back" [--all]
plane return [ID]
plane handoff [ID] user "what they must decide"
plane handoff [ID] THREAD "what to bring back"
plane stay
Without an ID, a command acts on the current topic. Run plane to see the IDs.`;

export function marks(
  store: SessionStore,
  read: ThreadReader,
  clock = () => new Date().toISOString(),
) {
  const linked = (thread: string) =>
    store.sessions().find((s) => s.threadId === thread);
  function handoffs(s: Session): Handoff[] {
    const ids = new Set(Object.values(s.control?.owners ?? {}).flat());
    return [...ids].flatMap((id) => {
      const run = id === s.threadId ? null : read(id);
      return run ? [{ id, title: run.title, ended: run.end }] : [];
    });
  }
  return {
    save(this: void, thread: string, m: Mark) {
      const s = linked(thread);
      if (!s) {
        if (m.type !== "open")
          throw Error(
            'No path here yet. Start with: plane open "the main question"',
          );
        const first = newSession(crypto.randomUUID(), m.question, "", thread);
        store.write(first);
        return first;
      }
      if (m.type === "handoff" && m.to !== "user" && !read(m.to))
        throw Error(`No T3 conversation ${m.to} on this host.`);
      const next = reconcileInbox(
        mark(s, m, {
          at: clock(),
          lastHeard: read(thread)?.heard?.at,
          running: handoffs(s).flatMap((w) => (w.ended ? [] : [w.id])),
        }),
        s,
      );
      store.write(next);
      return next;
    },
    look(this: void, thread: string) {
      const session = linked(thread);
      if (!session) return null;
      const work = handoffs(session);
      return {
        session,
        work,
        returned: returned(session, work),
        unowned: unowned(session),
      };
    },
    async check(
      threads: string[],
      log: CheckLog,
      send: CheckSender,
      command?: string,
    ) {
      for (const s of store.sessions()) {
        const run = s.threadId ? read(s.threadId) : null;
        if (!s.threadId || !threads.includes(s.threadId)) continue;
        if (run?.status !== "completed" || !run.end) continue;
        const age = Date.parse(clock()) - Date.parse(run.end);
        if (age < settle || age > recent) continue;
        if (s.control && s.control.mode !== "open") continue;
        const found = gaps(s, run.heard, handoffs(s))
          .filter((gap) => !log.asked(s.id, gap.key))
          .slice(0, 4);
        if (!found.length) continue;
        const keys = found.map((gap) => gap.key);
        log.add(s.id, keys);
        const sent = await send(
          s.threadId,
          `Plane check, sent automatically. This is not from the user.\n${found.map((gap) => `- ${gap.line}`).join("\n")}\n\n${usage}${command ? `\nHere, plane is ${command}` : ""}\n\nOnly mark the path. Do not repeat your answer or start work. Reply in one short line.`,
        );
        if (!sent) log.drop(s.id, keys);
      }
    },
  };
}
