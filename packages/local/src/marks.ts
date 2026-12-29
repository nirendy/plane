import type { Database } from "bun:sqlite";
import { paths, type Mark } from "@plane/application/marks";
import type { ReadingPermit } from "@plane/application/ports";
import { pathReader, stepReader } from "@plane/application/reader";
import { pathView, waitingView } from "@plane/application/view";
import { smallModel } from "./adapters/codex";
import { sharedFiles } from "./adapters/files";
import { askToRead } from "./adapters/permit";
import { knownProjects } from "./adapters/projects";
import { openStore, readingLog, sqliteSessions } from "./adapters/sqlite";
import {
  endedSince,
  everythingSaid,
  lastHeard,
  saidAfter,
} from "./adapters/t3/runs";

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

export async function update(threads: string[]) {
  const db = openStore();
  const store = sqliteSessions(db);
  const read = steps(db, () => Promise.resolve());
  const until = new Date().toISOString();
  const count = { read: 0, kept: 0, failed: 0 };
  await eachOf(store.sessions(), async ({ threadId: thread, steps: old }) => {
    if (!thread || (threads.length && !threads.includes(thread))) return;
    try {
      await askToRead(thread);
      if (!old) await read({ thread, until });
      count[old ? "kept" : "read"]++;
    } catch (e) {
      count.failed++;
      console.error(`${thread}: ${String(e)}`);
    }
  });
  filesKeeper(db)();
  console.log(JSON.stringify(count));
}

const steps = (db: Database, permit: ReadingPermit) =>
  stepReader({
    path: paths(sqliteSessions(db)),
    everything: everythingSaid,
    ask: smallModel,
    permit,
  });

async function keepFiles(db: Database) {
  const save = filesKeeper(db);
  for (;;) {
    save();
    await Bun.sleep(3_000);
  }
}

function filesKeeper(db: Database) {
  const store = sqliteSessions(db);
  const save = sharedFiles();
  const seen = new Map<string, number>();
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
  return () => {
    const sessions = store.sessions();
    try {
      write("waiting", waitingView(sessions), save.waiting);
    } catch (e) {
      console.error(`What waits for the user: ${String(e)}`);
    }
    for (const s of sessions) {
      const thread = s.threadId;
      if (thread && seen.get(s.id) !== s.revision) {
        try {
          const view = pathView(s);
          write(thread, view, (text) => save.path(thread, text));
          seen.set(s.id, s.revision);
        } catch (e) {
          console.error(`${thread}: ${String(e)}`);
        }
      }
    }
  };
}

async function keepPaths(db: Database) {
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

async function eachOf<T>(items: T[], work: (item: T) => Promise<unknown>) {
  const left = [...items];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let item = left.shift(); item !== undefined; item = left.shift())
        await work(item);
    }),
  );
}
