import type { Database } from "bun:sqlite";
import { reconcilePulls } from "@plane/application/work";
import { connectionsOf } from "@plane/application/connections";
import { paths, ticketFor, type Mark } from "@plane/application/marks";
import type { ReadingPermit } from "@plane/application/ports";
import {
  pathReader,
  stepReader,
  recoverRequests,
} from "@plane/application/reader";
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
import { records } from "./adapters/records";
import { askToRead } from "./adapters/permit";
import { describedProjects, knownProjects } from "./adapters/projects";
import { openStore, readingLog, sqliteSessions } from "./adapters/sqlite";
import {
  endedSince,
  everythingSaid,
  feedbackReport,
  lastHeard,
  saidAfter,
} from "./adapters/t3/runs";
import { eachOf, workKeeper, type WorkKeeper } from "./work";

const day = 86_400_000;
const quarter = 900_000;

export function localPath(thread: string) {
  const db = openStore();
  const store = sqliteSessions(db);
  const path = paths(store);
  return {
    session: () => path.at(thread),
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
      return path.save(thread, m, {
        at,
        heard: lastHeard({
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
    keepPaths(db, work),
    keepFiles(db, work),
    keepStates(work),
  ]);
}

export async function update(threads: string[]) {
  const db = openStore();
  const store = sqliteSessions(db);
  const work = workKeeper(db);
  const read = steps(db, () => Promise.resolve());
  const until = new Date().toISOString();
  const count = { read: 0, kept: 0, failed: 0 };
  await eachOf(store.sessions(), async ({ threadId: thread, steps: old }) => {
    if (!thread || (threads.length && !threads.includes(thread))) return;
    try {
      await askToRead(thread);
      work.collect(thread, until);
      if (!old) await read({ thread, until });
      count[old ? "kept" : "read"]++;
    } catch (e) {
      count.failed++;
      console.error(`${thread}: ${String(e)}`);
    }
  });
  for (const problem of await work.refresh()) console.error(problem);
  filesKeeper(db, work)(await describedProjects());
  console.log(JSON.stringify(count));
}

const steps = (db: Database, permit: ReadingPermit) =>
  stepReader({
    path: paths(sqliteSessions(db)),
    everything: everythingSaid,
    ask: smallModel,
    permit,
  });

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
    const versionOf = (s: (typeof sessions)[number]) =>
      `${s.revision} ${work.version()}`;
    const stale = sessions.filter(
      (s) => s.threadId && seen.get(s.id) !== versionOf(s),
    );
    const current = sessions
      .filter((s) => s.threadId)
      .map((s) => s.id + ":" + versionOf(s))
      .join(" ");
    if (current === waitingFor && shown === projects && !stale.length) return;
    const raw = sessions.flatMap((session) => {
      try {
        const found = work.of(session);
        return found ? [{ session, work: found }] : [];
      } catch (e) {
        console.error(`${session.threadId}: ${String(e)}`);
        return [];
      }
    });
    const chats = reconcilePulls(raw);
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
      const view = pathView(s, workOf.get(s.id), connections(thread));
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

async function keepPaths(db: Database, work: WorkKeeper) {
  const path = paths(sqliteSessions(db));
  const read = steps(db, askToRead);
  const follow = pathReader({
    path,
    heard: lastHeard,
    said: saidAfter,
    ask: smallModel,
    projects: knownProjects,
    permit: askToRead,
    log: readingLog(db),
    clock: Date.now,
  });
  const failed = new Map<string, { again: number; wait: number }>();
  for (;;) {
    for (const turn of endedSince(new Date(Date.now() - day).toISOString())) {
      const last = failed.get(turn.thread);
      if (last && Date.now() < last.again) continue;
      try {
        for (const problem of await follow(turn))
          console.error(`${turn.thread}: ${problem}`);
        const s = path.at(turn.thread);
        if (s && !s.steps) await read(turn);
        if (s && work.until(turn.thread) !== turn.until) {
          await askToRead(turn.thread);
          work.collect(turn.thread, turn.until);
        }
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
