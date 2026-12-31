import type { Database } from "bun:sqlite";
import { consulted } from "@plane/application/glossary";
import { sharedFiles } from "./adapters/files";
import { glossaryLibrary } from "./adapters/glossary";
import { permittedTurns } from "./adapters/permit";
import { records } from "./adapters/records";
import { sqliteSessions } from "./adapters/sqlite";
import { glossaryReads } from "./adapters/t3/glossary";
import { endedSince } from "./adapters/t3/runs";

const minute = 60_000;
const lifetime = 15 * minute;
const settings = ({ glossary, hidden, mayRead } = records()) => {
  const check = process.env.PLANE_MAY_READ ?? mayRead;
  return { check, key: JSON.stringify([glossary, hidden, check]) };
};
export function discovery(db: Database) {
  const save = sharedFiles();
  const store = sqliteSessions(db);
  let last = "";
  let refresh = 0;
  let library: Awaited<ReturnType<typeof glossaryLibrary>>;
  const queue = new Set<string>();
  const checked = new Map<string, { stamp: string; again: number }>();
  return async (requested?: string[]) => {
    const config = records();
    const { glossary } = config;
    const { check, key } = settings(config);
    const now = Date.now();
    const published = save.consultations();
    if (glossary?.discover !== true || !check.trim()) {
      last = "";
      for (const [thread] of published) save.consulted(thread);
      return;
    }
    const changed = key !== last;
    if (changed) {
      checked.clear();
      queue.clear();
      refresh = 0;
      last = key;
    }
    const sessions = new Map(store.sessions().map((s) => [s.threadId, s]));
    const stamps = new Map(
      endedSince("", undefined, true)
        .filter(
          ({ thread }) =>
            (sessions.get(thread)?.control?.mode ?? "open") === "open",
        )
        .sort((a, b) => b.until.localeCompare(a.until))
        .map(({ thread, until }) => [
          thread,
          `${until}:${sessions.get(thread)?.revision ?? ""}`,
        ]),
    );
    for (const [thread, mtime] of published) {
      if (
        !stamps.has(thread) ||
        now >= mtime + lifetime ||
        (changed && (!requested || !save.allowed(thread, config.hidden)))
      ) {
        save.consulted(thread);
        checked.delete(thread);
      }
    }
    if (now >= refresh) {
      library = undefined;
      refresh = now + lifetime;
    }
    const urgent = new Set<string>();
    for (const [thread, stamp] of stamps) {
      const prior = checked.get(thread);
      if (
        requested
          ? !requested.length || requested.includes(thread)
          : prior?.stamp !== stamp || now >= prior.again
      ) {
        if (prior || !queue.has(thread)) urgent.add(thread);
        queue.add(thread);
      }
    }
    if (!queue.size) return;
    library ??= await glossaryLibrary(config);
    const current = library;
    if (!current) return;
    const catalog = {
      space: glossary.space,
      lookups: glossary.lookups ?? {},
      files: current.files,
    };
    const batch = requested
      ? queue
      : new Set([...urgent].slice(0, 2).concat([...queue].slice(0, 3)));
    for (const thread of batch) {
      queue.delete(thread);
      const stamp = stamps.get(thread);
      if (!stamp) continue;
      const start = Date.now();
      try {
        const turns = await permittedTurns(thread, check);
        const reads = turns.length
          ? glossaryReads(
              thread,
              catalog,
              turns.map((t) => t.id),
            )
          : [];
        const books = await current.collect(
          new Map(reads.map(({ book }) => [book, book])),
        );
        const visits = consulted(
          reads.filter((r) => Object.hasOwn(books, r.book)),
          turns.map((t) => t.at),
          sessions.get(thread),
        );
        const text = JSON.stringify({
          books,
          visits,
          expiresAt: start + lifetime,
        });
        if (settings().key !== key) return;
        save.consulted(
          thread,
          Object.keys(books).length && Buffer.byteLength(text) < 1_048_576
            ? text
            : undefined,
        );
        checked.set(thread, {
          stamp,
          again: reads.length ? start + 10 * minute : Infinity,
        });
        if (current.failed()) {
          library = undefined;
          return;
        }
      } catch {
        save.consulted(thread);
        checked.set(thread, { stamp, again: start + lifetime });
        console.error("Could not verify glossary reads for a conversation.");
      }
    }
  };
}
