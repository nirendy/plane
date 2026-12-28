import type { Database } from "bun:sqlite";
import { paths, type Mark } from "@plane/application/marks";
import { pathReader } from "@plane/application/reader";
import { pathView, waitingView } from "@plane/application/view";
import { smallModel } from "./adapters/codex";
import { sharedFiles } from "./adapters/files";
import { askToRead } from "./adapters/permit";
import { knownProjects } from "./adapters/projects";
import { openStore, readingLog, sqliteSessions } from "./adapters/sqlite";
import { endedSince, lastHeard, saidAfter } from "./adapters/t3/runs";

const day = 86_400_000;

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
  await Promise.all([keepPaths(db), keepFiles(db)]);
}

async function keepFiles(db: Database) {
  const store = sqliteSessions(db);
  const save = sharedFiles();
  const seen = new Map<string, number>();
  let waited = "";
  for (;;) {
    const sessions = store.sessions();
    try {
      const waits = JSON.stringify(waitingView(sessions));
      if (waits !== waited) save.waiting(waits);
      waited = waits;
    } catch (e) {
      console.error(`What waits for the user: ${String(e)}`);
    }
    for (const s of sessions)
      if (s.threadId && seen.get(s.id) !== s.revision) {
        try {
          save.path(s.threadId, JSON.stringify(pathView(s)));
          seen.set(s.id, s.revision);
        } catch (e) {
          console.error(`${s.threadId}: ${String(e)}`);
        }
      }
    await Bun.sleep(3_000);
  }
}

async function keepPaths(db: Database) {
  const follow = pathReader({
    path: paths(sqliteSessions(db)),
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
