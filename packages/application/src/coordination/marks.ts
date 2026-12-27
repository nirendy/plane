import { mark, type Mark } from "@plane/domain/marks";
import {
  gaps,
  returned,
  unowned,
  unstarted,
  type Handoff,
} from "@plane/domain/review";
import { reconcileInbox } from "@plane/domain/decisions";
import { listen, marksFrom, named } from "./listener";
import { newSession } from "@plane/domain/topics";
import type { Session } from "@plane/domain/session";
import type {
  SessionStore,
  ThreadReader,
  CheckLog,
  PathListener,
  ProjectList,
  TurnReader,
} from "../ports";

const settle = 15_000;
export const recent = 600_000;
export const usage = `plane open "question" [--detour] [--under ID]
plane project "Name / part"
plane close [ID] "how it ended" [--all]
plane park [ID] "what would bring it back" [--all]
plane return [ID]
plane handoff [ID] user "what they must decide"
plane handoff [ID] THREAD "what to bring back"
plane stay
Close only what needs nothing more from anyone. A pull request to merge, a review or a question for the user is not closed: hand it to them.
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
  function save(thread: string, m: Mark) {
    const s = linked(thread);
    if (!s) {
      if (m.type !== "open")
        throw Error(
          'No path here yet. Start with: plane open "the main question"',
        );
      const first = newSession(
        crypto.randomUUID(),
        m.question,
        m.project ?? "",
        thread,
      );
      const started: Session = {
        ...first,
        history: [
          {
            at: clock(),
            who: "agent",
            topic: first.focus,
            text: `[open] ${first.title}`,
          },
        ],
      };
      store.write(started);
      return started;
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
  }
  return {
    save,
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
    waiting(this: void) {
      return store.sessions().flatMap((s) => {
        const topics = s.topics.filter(
          (t) => t.state === "open" && s.routes?.[t.id]?.owner === "user",
        );
        return s.threadId && topics.length
          ? [
              {
                thread: s.threadId,
                title: read(s.threadId)?.title ?? s.title,
                topics,
              },
            ]
          : [];
      });
    },
    async check(
      threads: string[],
      log: CheckLog,
      said: TurnReader,
      ask: PathListener,
      projects: ProjectList,
    ) {
      const problems: string[] = [];
      for (const thread of threads) {
        const run = read(thread);
        if (run?.status !== "completed" || !run.end) continue;
        const age = Date.parse(clock()) - Date.parse(run.end);
        if (age < settle || age > recent) continue;
        const s = linked(thread);
        if (s?.control && s.control.mode !== "open") continue;
        const from = s?.id ?? thread;
        const found = (
          s ? gaps(s, run.heard, handoffs(s)) : unstarted(run.heard)
        ).filter((gap) => !log.asked(from, gap.key));
        if (!found.length) continue;
        log.add(
          from,
          found.map((gap) => gap.key),
        );
        const last = s?.history.findLast((h) => h.who === "agent")?.at ?? "";
        try {
          const known = s?.group ? [] : await projects();
          const answer = await ask(listen(s, found, said(thread, last), known));
          const names = new Map<string, string>();
          for (const { mark: m, name } of marksFrom(answer, known))
            try {
              const next = save(thread, named(m, names));
              if (name) names.set(name, next.focus);
            } catch (e) {
              problems.push(`${thread}: ${m.type}: ${String(e)}`);
            }
        } catch (e) {
          problems.push(`${thread}: ${String(e)}`);
        }
      }
      return problems;
    },
  };
}
