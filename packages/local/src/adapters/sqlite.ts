import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import type { Session } from "@plane/domain/session";
import type { SessionStore } from "@plane/application/ports";

export const dataFolder = () =>
  process.env.PLANE_HOME || `${homedir()}/.local/share/plane`;

export function openStore(name: "maps" | "standalone" | "reminders" = "maps") {
  process.umask(0o077);
  const dir = dataFolder();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new Database(`${dir}/${name}.sqlite`);
  db.run("PRAGMA busy_timeout=5000");
  return db;
}

export function savedSession(
  thread: string,
  standalone: boolean,
): Session | undefined {
  const file = `${dataFolder()}/${standalone ? "standalone" : "maps"}.sqlite`;
  if (!existsSync(file)) return;
  const db = new Database(file, { readonly: true });
  try {
    const row = db
      .query<
        { data: string },
        [string]
      >("SELECT data FROM sessions WHERE thread=?")
      .get(thread);
    return row ? JSON.parse(row.data) : undefined;
  } finally {
    db.close();
  }
}

export type Memory = ReturnType<typeof sqliteMemory>;
export function sqliteMemory(db: Database) {
  db.run(
    "CREATE TABLE IF NOT EXISTS remembered(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
  );
  return {
    get<T>(this: void, key: string): T | null {
      const row = db
        .query("SELECT value FROM remembered WHERE key=?")
        .values(key)[0];
      return row ? (JSON.parse(String(row[0])) as T) : null;
    },
    set(this: void, key: string, value: unknown) {
      db.run("INSERT OR REPLACE INTO remembered VALUES(?,?)", [
        key,
        JSON.stringify(value),
      ]);
    },
  };
}

export function sqliteSessions(db: Database): SessionStore {
  db.run(
    "CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, thread TEXT UNIQUE, data TEXT NOT NULL, undo TEXT)",
  );
  const rows = db.query("SELECT data FROM sessions ORDER BY rowid DESC");
  const sessions = () =>
    rows.values().map(([json]) => JSON.parse(json as string) as Session);
  const save = db.query(
    `INSERT INTO sessions(id,thread,data,undo) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, undo=excluded.undo`,
  );
  db.run(
    "CREATE TABLE IF NOT EXISTS changes(session TEXT,revision INTEGER,event TEXT,PRIMARY KEY(session,revision))",
  );
  const byId = db.query("SELECT data FROM sessions WHERE id=?");
  function latest(id: string): Session | undefined {
    const row = byId.values(id)[0];
    return row ? JSON.parse(String(row[0])) : undefined;
  }
  const write = db.transaction((s: Session, undo?: Session) => {
    const prev = latest(s.id);
    const last = s.history.at(-1);
    const dispatch =
      s.followUp && s.followUp.status !== prev?.followUp?.status
        ? s.followUp
        : undefined;
    const event =
      last && s.history.length > (prev?.history.length ?? 0)
        ? last
        : {
            at: new Date().toISOString(),
            topic: dispatch?.topic ?? s.focus,
            who: "system",
            text:
              s.error ||
              dispatch?.note ||
              s.control?.signals.find(
                (x) =>
                  prev?.control?.signals.find((y) => x.id === y.id)?.status !==
                  x.status,
              )?.note ||
              "Session updated",
          };
    const old = new Map(prev?.topics.map((t) => [t.id, JSON.stringify(t)]));
    const changed = s.topics
      .filter((t) => old.get(t.id) !== JSON.stringify(t))
      .map((t) => t.id);
    db.run("INSERT INTO changes VALUES(?,?,?)", [
      s.id,
      s.revision,
      JSON.stringify({
        ...event,
        revision: s.revision,
        topics: changed,
        ...(!prev || prev.focus !== s.focus || prev.threadId !== s.threadId
          ? { focusChange: { at: Date.parse(event.at), topic: s.focus } }
          : {}),
      }),
    ]);
    save.run(
      s.id,
      s.threadId,
      JSON.stringify(s),
      undo ? JSON.stringify(undo) : null,
    );
  });
  return {
    sessions,
    latest,
    write: write.immediate,
    undo(id) {
      const row = db
        .query("SELECT undo FROM sessions WHERE id=?")
        .values(id)[0];
      return row?.[0] ? JSON.parse(String(row[0])) : undefined;
    },
    changes(id, since) {
      return db
        .query(
          "SELECT event FROM changes WHERE session=? AND revision>? ORDER BY revision LIMIT 21",
        )
        .values(id, since)
        .map(([x]) => JSON.parse(String(x)));
    },
  };
}
