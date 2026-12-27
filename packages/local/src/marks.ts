import { marks, recent } from "@plane/application/marks";
import { checkLog, openStore, sqliteSessions } from "./adapters/sqlite";
import { remind } from "./adapters/t3/bridge";
import { finishedSince, lastRun } from "./adapters/t3/runs";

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
            : finishedSince(new Date(Date.now() - recent).toISOString());
          await path.check(active, log, remind, process.env.PLANE_COMMAND);
        } catch (e) {
          console.error(e instanceof Error ? e.message : e);
        }
        await Bun.sleep(10_000);
      }
    },
  };
}
