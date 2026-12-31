import type { Database } from "bun:sqlite";
import { consulted } from "@plane/application/glossary";
import { sharedFiles } from "./adapters/files";
import { glossaryLibrary } from "./adapters/glossary";
import { permittedTurns } from "./adapters/permit";
import { records } from "./adapters/records";
import { sqliteSessions } from "./adapters/sqlite";
import { glossaryReads } from "./adapters/t3/glossary";
import { endedSince } from "./adapters/t3/runs";

const quarter = 900_000;
export function discovery(db: Database) {
  const save = sharedFiles();
  const store = sqliteSessions(db);
  let last = "";
  let refresh = 0;
  let library: Awaited<ReturnType<typeof glossaryLibrary>>;
  const retry = new Map<string, number>();
  const checked = new Map<string, string>();
  return async (requested?: string[]) => {
    const config = records();
    const { glossary } = config;
    const check = process.env.PLANE_MAY_READ ?? config.mayRead;
    const key = JSON.stringify([glossary, config.hidden, check]);
    const published = new Set(save.consultations());
    const sessions = new Map(store.sessions().map((s) => [s.threadId, s]));
    if (glossary?.discover !== true || !check.trim()) {
      last = "";
      for (const thread of published) save.consulted(thread);
      return;
    }
    const turns = endedSince("", undefined, true).filter(
      ({ thread }) =>
        (sessions.get(thread)?.control?.mode ?? "open") === "open",
    );
    const live = new Set(turns.map((t) => t.thread));
    for (const thread of published)
      if (!live.has(thread)) {
        save.consulted(thread);
        checked.delete(thread);
      }
    if (key !== last || Date.now() >= refresh) {
      if (key !== last) {
        checked.clear();
        retry.clear();
        if (last) for (const thread of published) save.consulted(thread);
      }
      for (const thread of published) checked.delete(thread);
      last = key;
      refresh = Date.now() + quarter;
      library = undefined;
    }
    const stamp = (thread: string, until: string) =>
      `${until}:${sessions.get(thread)?.revision ?? ""}`;
    const pending = turns.filter(({ thread, until }) =>
      requested
        ? !requested.length || requested.includes(thread)
        : checked.get(thread) !== stamp(thread, until) &&
          (retry.get(thread) ?? 0) < Date.now(),
    );
    if (!pending.length) return;
    try {
      library ??= await glossaryLibrary(config);
    } finally {
      if (!library) for (const thread of published) save.consulted(thread);
    }
    if (!library) return;
    const catalog = {
      space: glossary.space,
      global: library.home(glossary.global),
      files: library.files,
    };
    pending.sort((a, b) => b.until.localeCompare(a.until));
    for (const { thread, until } of requested ? pending : pending.slice(0, 3)) {
      try {
        const turns = await permittedTurns(thread, check);
        const reads = turns.length
          ? glossaryReads(
              thread,
              catalog,
              turns.map((t) => t.id),
            )
          : [];
        const books = await library.collect(
          new Map(reads.map(({ book }) => [book, book])),
        );
        const visits = consulted(
          reads.filter((r) => Object.hasOwn(books, r.book)),
          turns.map((t) => t.at),
          sessions.get(thread),
        );
        const text = JSON.stringify({ books, visits });
        save.consulted(
          thread,
          Object.keys(books).length && Buffer.byteLength(text) < 1_048_576
            ? text
            : undefined,
        );
        checked.set(thread, stamp(thread, until));
        retry.delete(thread);
      } catch {
        save.consulted(thread);
        retry.set(thread, Date.now() + quarter);
        console.error("Could not verify glossary reads for a conversation.");
      }
    }
  };
}
