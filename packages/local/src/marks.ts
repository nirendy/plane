import { consultations } from "./adapters/t3/consultations";
import { activeStep } from "@plane/application/work";
import type { Database } from "bun:sqlite";
import { paths, type Mark } from "@plane/application/marks";
import type { ReadingPermit } from "@plane/application/ports";
import { pathReader, stepReader } from "@plane/application/reader";
import { pathView, waitingView } from "@plane/application/view";
import { projectsView, type Project } from "@plane/application/tasks";
import { smallModel } from "./adapters/codex";
import { sharedFiles } from "./adapters/files";
import { often } from "./adapters/forges";
import { askToRead } from "./adapters/permit";
import { describedProjects, knownProjects } from "./adapters/projects";
import { openStore, readingLog, sqliteSessions } from "./adapters/sqlite";
import {
  endedSince,
  everythingSaid,
  lastHeard,
  saidAfter,
} from "./adapters/t3/runs";
import { eachOf, workKeeper, type WorkKeeper } from "./work";

const day = 86_400_000;
const quarter = 900_000;

export function localPath(thread: string) {
  const path = paths(sqliteSessions(openStore()));
  return {
    session: () => path.at(thread),
    save(m: Mark) {
      const at = new Date().toISOString();
      return path.save(thread, m, {
        at,
        heard: lastHeard({ thread, until: at }),
      });
    },
  };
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
  return (projects: Project[]) => {
    const sessions = store.sessions();
    try {
      const byThread = new Map(sessions.map((s) => [s.threadId, s]));
      const links = consultations().map((link) => {
        const source = byThread.get(link.source);
        return { ...link, step: source ? activeStep(source)(link.at) : null };
      });
      write("consultations", links, save.consultations);
    } catch (e) {
      console.error(`Consultations: ${String(e)}`);
    }
    try {
      write("waiting", waitingView(sessions), save.waiting);
    } catch (e) {
      console.error(`What waits for the user: ${String(e)}`);
    }
    let changed = shown !== projects;
    for (const s of sessions) {
      const version = `${s.revision} ${work.version()}`;
      const thread = s.threadId;
      if (thread && seen.get(s.id) !== version) {
        try {
          const view = pathView(s, work.of(s) ?? undefined);
          write(thread, view, (text) => save.path(thread, text));
          seen.set(s.id, version);
          changed = true;
        } catch (e) {
          console.error(`${thread}: ${String(e)}`);
        }
      }
    }
    if (!changed) return;
    try {
      const chats = sessions.flatMap((session) => {
        const found = work.of(session);
        return found ? [{ session, work: found }] : [];
      });
      write("projects", projectsView(chats, projects), save.projects);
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
