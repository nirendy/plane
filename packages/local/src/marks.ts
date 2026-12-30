import { createHash } from "node:crypto";
import type { Database } from "bun:sqlite";
import { reconcilePulls, type Work } from "@plane/application/work";
import { connectionsOf } from "@plane/application/connections";
import { paths, ticketFor, type Mark } from "@plane/application/marks";
import { recoverRequests } from "@plane/application/reader";
import {
  groupedRequests,
  pathView,
  waitingView,
} from "@plane/application/view";
import { projectsView, type Project } from "@plane/application/tasks";
import { userMessages } from "./adapters/t3/chats";
import { smallModel } from "./adapters/codex";
import { sharedFiles } from "./adapters/files";
import { often } from "./adapters/forges";
import { askToRead } from "./adapters/permit";
import { describedProjects } from "./adapters/projects";
import { openStore, sqliteSessions, sqliteMemory } from "./adapters/sqlite";
import { records } from "./adapters/records";
import {
  feedbackReport,
  lastHeard,
  endedSince,
  lastVisit,
  userTurns,
} from "./adapters/t3/runs";
import { promptTime } from "./reminders";
import { eachOf, workKeeper, type WorkKeeper } from "./work";

function evidence(
  sessions: ReturnType<ReturnType<typeof sqliteSessions>["sessions"]>,
  work: WorkKeeper,
) {
  const raw = sessions.flatMap((session) => {
    try {
      const found = work.of(session);
      return found ? [{ session, work: found }] : [];
    } catch (e) {
      console.error(`${session.threadId}: ${String(e)}`);
      return [];
    }
  });
  return reconcilePulls(raw);
}

type Review = { at: string; key: string };
const reviewKey = (id: string, revision: number, turn: string, work?: Work) =>
  createHash("sha256")
    .update(JSON.stringify([id, revision, turn, work?.links ?? []]))
    .digest("hex")
    .slice(0, 20);
const day = 86_400_000;
const quarter = 900_000;

export function localPath(thread: string, standalone = false) {
  const db = openStore(standalone ? "standalone" : "maps");
  const store = sqliteSessions(db);
  const path = paths(store);
  return {
    session: () => path.at(thread),
    review(expected?: string) {
      const memory = sqliteMemory(db);
      return db
        .transaction(() => {
          const session = path.at(thread);
          if (!session)
            throw Error(
              "No path to review. Do not create one just to record a check.",
            );
          if (session.control && session.control.mode !== "open")
            throw Error("This path is paused.");
          const turn = standalone
            ? promptTime(thread)
            : userTurns([thread]).get(thread);
          if (!turn)
            throw Error(
              "Cannot verify the latest user turn. No review recorded.",
            );
          const work = standalone
            ? undefined
            : evidence(store.sessions(), workKeeper(db)).find(
                (row) => row.session.id === session.id,
              )?.work;
          const key = reviewKey(session.id, session.revision, turn, work);
          if (expected !== undefined) {
            if (expected !== key)
              throw Error(
                "The path or user message changed. Run review again.",
              );
            memory.set(`review ${session.id}`, {
              key,
              at: new Date().toISOString(),
            });
          }
          const decisions = waitingView(session, work).map(
            ({ topic, request, attention }) =>
              JSON.stringify({ topic, request, attention: attention ?? null }),
          );
          return { session, key, decisions, links: work?.links ?? [] };
        })
        .immediate();
    },
    async recover() {
      const s = path.at(thread);
      if (!s) throw Error("Open the main question first.");
      if (s.requirements || s.agreedAt)
        throw Error("This path already has a list.");
      if (s.control && s.control.mode !== "open")
        throw Error("This path is paused.");
      await askToRead(thread);
      const next = await recoverRequests(s, userMessages(thread), smallModel);
      db.transaction(() => {
        if (store.latest(s.id)?.revision !== s.revision)
          throw Error("The path changed while it was read.");
        store.write(next, s);
      }).immediate();
    },
    save(m: Mark) {
      const at = new Date().toISOString();
      const visit =
        !standalone && m.type === "steps"
          ? lastVisit({ thread, until: at })
          : null;
      if (m.type === "steps" && visit) {
        const visited = path
          .at(thread)
          ?.steps?.some(
            (step) => step.visits.at(-1)?.message === visit.message,
          );
        const start = visited ? { ...visit, at } : visit;
        m = {
          ...m,
          steps: m.steps.map((step) => ({ ...step, visits: [start] })),
        };
      }
      return path.save(thread, m, {
        at,
        heard: standalone
          ? promptTime(thread)
          : lastHeard({
              thread,
              until: at,
              ...("id" in m ? ticketFor(path.at(thread), m.id) : {}),
            }),
      });
    },
  };
}

export async function feedback(thread?: string) {
  if (thread === "")
    throw Error("Run this inside a T3 conversation or use --all.");
  if (!(process.env.PLANE_MAY_READ ?? records().mayRead)?.trim())
    throw Error("Configure a reading permit before counting feedback.");
  const db = openStore();
  try {
    const paths = sqliteSessions(db)
      .sessions()
      .filter((s) => s.threadId && (!thread || s.threadId === thread));
    const report = feedbackReport();
    let checked = 0;
    await eachOf(paths, async ({ threadId, control }) => {
      if (!threadId || (control && control.mode !== "open")) return;
      try {
        await askToRead(threadId);
      } catch {
        return;
      }
      report.include(threadId);
      checked++;
    });
    if (thread && !checked) throw Error("Cannot read feedback for this path.");
    return {
      checked,
      skipped: paths.length - checked,
      counts: report.counts(),
    };
  } finally {
    db.close();
  }
}

export async function watch() {
  const db = openStore();
  const work = workKeeper(db);
  await Promise.all([
    keepLinks(db, work),
    keepFiles(db, work),
    keepStates(work),
  ]);
}

export async function update(threads: string[]) {
  const db = openStore();
  const store = sqliteSessions(db);
  const work = workKeeper(db);
  const until = new Date().toISOString();
  const count = { updated: 0, failed: 0 };
  await eachOf(store.sessions(), async ({ threadId: thread }) => {
    if (!thread || (threads.length && !threads.includes(thread))) return;
    try {
      await askToRead(thread);
      work.collect(thread, until);
      count.updated++;
    } catch (e) {
      count.failed++;
      console.error(`${thread}: ${String(e)}`);
    }
  });
  for (const problem of await work.refresh()) console.error(problem);
  filesKeeper(db, work)(await describedProjects());
  console.log(JSON.stringify(count));
}

async function keepStates(work: WorkKeeper) {
  for (;;) {
    for (const problem of await work.refresh()) console.error(problem);
    await Bun.sleep(often);
  }
}

async function keepFiles(db: Database, work: WorkKeeper) {
  const save = filesKeeper(db, work);
  let projects: Project[] = [];
  let again = 0;
  for (;;) {
    if (Date.now() >= again) {
      again = Date.now() + quarter;
      projects = await describedProjects().catch((e: unknown) => {
        console.error(`Projects: ${String(e)}`);
        return projects;
      });
    }
    save(projects);
    await Bun.sleep(3_000);
  }
}

function filesKeeper(db: Database, work: WorkKeeper) {
  const store = sqliteSessions(db);
  const save = sharedFiles();
  const memory = sqliteMemory(db);
  const seen = new Map<string, string>();
  const written = new Map<string, string>();
  const write = (
    name: string,
    value: unknown,
    keep: (text: string) => void,
  ) => {
    const text = JSON.stringify(value);
    if (written.get(name) !== text) keep(text);
    written.set(name, text);
  };
  let shown: Project[] = [];
  let waitingFor = "";
  return (projects: Project[]) => {
    const sessions = store.sessions();
    const reviews = new Map(
      sessions.flatMap((s) => {
        const review = memory.get<Review>(`review ${s.id}`);
        return review && s.threadId ? [[s.threadId, review] as const] : [];
      }),
    );
    const turns = userTurns([...reviews.keys()]);
    const versionOf = (s: (typeof sessions)[number]) =>
      `${s.revision} ${work.version()} ${reviews.get(s.threadId ?? "")?.at ?? ""} ${turns.get(s.threadId ?? "") ?? ""}`;
    const stale = sessions.filter(
      (s) => s.threadId && seen.get(s.id) !== versionOf(s),
    );
    const current = sessions
      .filter((s) => s.threadId)
      .map((s) => s.id + ":" + versionOf(s))
      .join(" ");
    if (current === waitingFor && shown === projects && !stale.length) return;
    const chats = evidence(sessions, work);
    const workOf = new Map(chats.map((chat) => [chat.session.id, chat.work]));
    try {
      write(
        "waiting",
        [
          ...groupedRequests(chats).flatMap(({ asks }) =>
            asks.map(({ ticket }) => ticket),
          ),
          ...sessions.flatMap((s) => (workOf.has(s.id) ? [] : waitingView(s))),
        ],
        save.waiting,
      );
      waitingFor = current;
    } catch (e) {
      console.error(`What waits for the user: ${String(e)}`);
    }
    const connections = connectionsOf(chats);
    for (const s of stale) {
      const thread = s.threadId ?? "";
      const review = reviews.get(thread);
      const turn = turns.get(thread);
      const view = {
        ...pathView(s, workOf.get(s.id), connections(thread)),
        ...(review
          ? {
              reviewedAt: review.at,
              reviewOutdated: turn
                ? review.key !==
                  reviewKey(s.id, s.revision, turn, workOf.get(s.id))
                : undefined,
            }
          : {}),
      };
      try {
        write(thread, view, (text) => save.path(thread, text));
        seen.set(s.id, versionOf(s));
      } catch (e) {
        console.error(`${thread}: ${String(e)}`);
      }
    }
    try {
      const pending = sessions.flatMap((session) =>
        workOf.has(session.id) || !waitingView(session).length
          ? []
          : [
              {
                session,
                work: {
                  title: session.topics[0].question,
                  links: [],
                  uses: [],
                  chats: [],
                },
              },
            ],
      );
      write(
        "projects",
        projectsView([...chats, ...pending], projects),
        save.projects,
      );
      shown = projects;
    } catch (e) {
      console.error(`Open tasks: ${String(e)}`);
    }
  };
}

async function keepLinks(db: Database, work: WorkKeeper) {
  const store = sqliteSessions(db);
  const failed = new Map<string, { again: number; wait: number }>();
  for (;;) {
    const tracked = new Set(store.sessions().map((s) => s.threadId));
    for (const turn of endedSince(new Date(Date.now() - day).toISOString())) {
      if (!tracked.has(turn.thread) || work.until(turn.thread) === turn.until)
        continue;
      const last = failed.get(turn.thread);
      if (last && Date.now() < last.again) continue;
      try {
        await askToRead(turn.thread);
        work.collect(turn.thread, turn.until);
        failed.delete(turn.thread);
      } catch (e) {
        console.error(`${turn.thread}: ${String(e)}`);
        const wait = Math.min((last?.wait ?? 30_000) * 2, day);
        failed.set(turn.thread, { again: Date.now() + wait, wait });
      }
    }
    await Bun.sleep(10_000);
  }
}
