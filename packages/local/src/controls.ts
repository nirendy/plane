import { rate, refreshRatings } from "./ratings";
import type { Database } from "bun:sqlite";
import { visibleTurns } from "./adapters/controlAccess";
import { heartbeat, nextControl } from "./adapters/controlFiles";
import { saveReview } from "./adapters/saveReview";
import { sqliteMemory } from "./adapters/sqlite";

function controls(db: Database) {
  const memory = sqliteMemory(db);
  return async () => {
    const job = await nextControl();
    if (!job) return;
    const {
      request: { id, thread, environment, action },
      finish,
      authorized,
    } = job;
    try {
      const turns = await visibleTurns(thread);
      if (!authorized()) throw Error();
      if (action.kind === "rate") {
        try {
          const message = rate(thread, id, action, turns);
          return finish({ ok: true, message });
        } catch (error) {
          return finish({
            ok: false,
            message:
              error instanceof Error ? error.message : "Cannot save rating.",
          });
        }
      }
      finish(
        await saveReview(
          memory,
          environment,
          thread,
          turns,
          action,
          authorized,
        ),
      );
    } catch {
      finish({
        ok: false,
        message:
          "Cannot verify the request or source. Check access and refresh.",
      });
    }
  };
}

export async function keepControls(db: Database) {
  const accept = controls(db);
  let busy = false;
  let next = 0;
  let refresh = 0;
  for (;;) {
    if (Date.now() >= next) {
      try {
        heartbeat();
      } catch {
        console.error("Review controls unavailable.");
      }
      next = Date.now() + 30_000;
    }
    if (Date.now() >= refresh) {
      refresh = Infinity;
      void refreshRatings()
        .catch(() => console.error("Could not refresh ratings."))
        .finally(() => {
          refresh = Date.now() + 60_000;
        });
    }
    if (!busy) {
      busy = true;
      void accept()
        .catch(() => console.error("Could not read the review inbox."))
        .finally(() => {
          busy = false;
        });
    }
    await Bun.sleep(1000);
  }
}
