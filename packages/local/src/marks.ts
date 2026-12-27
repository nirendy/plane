import { paths, type Mark } from "@plane/application/marks";
import { pathReader } from "@plane/application/reader";
import { smallModel } from "./adapters/codex";
import { knownProjects } from "./adapters/projects";
import { openStore, readingLog, sqliteSessions } from "./adapters/sqlite";
import {
  endedSince,
  findHelpers,
  lastHeard,
  saidAfter,
} from "./adapters/t3/runs";

const day = 86_400_000;

export function localPath(thread: string) {
  const path = paths(sqliteSessions(openStore()), findHelpers);
  return {
    session: () => path.at(thread),
    helpers: path.helpers,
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
  const follow = pathReader({
    path: paths(sqliteSessions(db), findHelpers),
    heard: lastHeard,
    said: saidAfter,
    ask: smallModel,
    projects: knownProjects,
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
