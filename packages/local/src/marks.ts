import { marks, recent } from "@plane/application/marks";
import { checkLog, openStore, sqliteSessions } from "./adapters/sqlite";
import { knownProjects } from "./adapters/projects";
import { askSmallModel } from "./adapters/codex";
import { activeSince, lastRun, saidSince } from "./adapters/t3/runs";

export { usage } from "@plane/application/marks";
export function localMarks() {
  const db = openStore();
  const path = marks(sqliteSessions(db), lastRun);
  const log = checkLog(db);
  return {
    save: path.save,
    look: path.look,
    waiting: path.waiting,
    async watch(threads: string[]) {
      for (;;) {
        try {
          const active = threads.length
            ? threads
            : activeSince(new Date(Date.now() - recent).toISOString());
          const problems = await path.check(
            active,
            log,
            saidSince,
            askSmallModel,
            knownProjects,
          );
          for (const problem of problems) console.error(problem);
        } catch (e) {
          console.error(e instanceof Error ? e.message : e);
        }
        await Bun.sleep(10_000);
      }
    },
  };
}
