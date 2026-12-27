import { paths, type Mark } from "@plane/application/marks";
import { pathReader } from "@plane/application/reader";
import { smallModel } from "./adapters/codex";
import { knownProjects } from "./adapters/projects";
import { openStore, readingLog, sqliteSessions } from "./adapters/sqlite";
import { endedSince, lastRun, saidBetween } from "./adapters/t3/runs";

const day = 86_400_000;

export function localPath(thread: string) {
  const path = paths(sqliteSessions(openStore()));
  return {
    session: () => path.at(thread),
    save(m: Mark) {
      if (m.type === "delegate" && !lastRun(m.thread))
        throw Error(`No T3 conversation ${m.thread} on this computer.`);
      const heard = lastRun(thread)?.heard ?? null;
      return path.save(thread, m, { at: new Date().toISOString(), heard });
    },
  };
}

export async function watch() {
  const db = openStore();
  const log = readingLog(db);
  const follow = pathReader({
    path: paths(sqliteSessions(db)),
    read: lastRun,
    said: saidBetween,
    ask: smallModel,
    projects: knownProjects,
    log,
    clock: Date.now,
  });
  for (;;) {
    let pause = 10_000;
    const since = new Date(Date.now() - day).toISOString();
    for (const { thread, end } of endedSince(since))
      try {
        if (end <= log.until(thread)) continue;
        for (const refused of await follow(thread))
          console.error(`${thread}: ${refused}`);
      } catch (e) {
        console.error(`${thread}: ${String(e)}`);
        pause = 60_000;
      }
    await Bun.sleep(pause);
  }
}
