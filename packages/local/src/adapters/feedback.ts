import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fchmodSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dataFolder } from "./sqlite";

export type Rating = {
  id: string;
  message?: string;
  vote?: "like" | "dislike";
  importance?: "low" | "normal" | "high" | "critical";
  comment?: string;
};
export type Feedback = Rating & {
  at: string;
  project: string;
  model: string | null;
  agent: string | null;
  turn?: string;
};

const file = () => `${dataFolder()}/feedback.sqlite`;
const folder = () => `${dataFolder()}/ratings`;
const name = (thread: string) => `${encodeURIComponent(thread)}.json`;
const lifetime = 15 * 60_000;

export function ratedThreads(environment: string) {
  if (!existsSync(file())) return [];
  const db = new Database(file(), { readonly: true });
  try {
    return db
      .query<{ thread: string }, [string]>(
        "SELECT thread FROM ratings WHERE environment=? ORDER BY thread",
      )
      .all(environment)
      .map((row) => row.thread);
  } finally {
    db.close();
  }
}

export function feedback(
  environment: string,
  thread: string,
  change?: (current: Feedback[]) => Feedback[],
) {
  if (change) {
    mkdirSync(dataFolder(), { recursive: true, mode: 0o700 });
    const fd = openSync(
      file(),
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK,
      0o600,
    );
    try {
      fchmodSync(fd, 0o600);
    } finally {
      closeSync(fd);
    }
  }
  const db = new Database(file(), { readonly: !change });
  try {
    if (change)
      db.run(
        "CREATE TABLE IF NOT EXISTS ratings(environment TEXT,thread TEXT,data TEXT NOT NULL,PRIMARY KEY(environment,thread))",
      );
    const read = () => {
      const row = db
        .query<
          { data: string },
          [string, string]
        >("SELECT data FROM ratings WHERE environment=? AND thread=?")
        .get(environment, thread);
      return row ? (JSON.parse(row.data) as Feedback[]) : [];
    };
    if (!change) return read();
    return db
      .transaction(() => {
        const next = change(read());
        if (next.length)
          db.run("INSERT OR REPLACE INTO ratings VALUES(?,?,?)", [
            environment,
            thread,
            JSON.stringify(next),
          ]);
        else
          db.run("DELETE FROM ratings WHERE environment=? AND thread=?", [
            environment,
            thread,
          ]);
        return next;
      })
      .immediate();
  } finally {
    db.close();
  }
}

export function publishRatings(thread: string, entries: Feedback[]) {
  const dir = folder();
  const path = `${dir}/${name(thread)}`;
  if (!entries.length) return rmSync(path, { force: true });
  const ratings = entries.map(({ id, message, vote, importance, comment }) => ({
    id,
    message,
    vote,
    importance,
    comment,
  }));
  const text = JSON.stringify({ ratings, expiresAt: Date.now() + lifetime });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = `${dir}/${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function pruneRatings(threads: string[]) {
  const dir = folder();
  if (!existsSync(dir)) return;
  const known = new Set(threads.map(name));
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = entry.name;
    const path = `${dir}/${file}`;
    if (
      file.endsWith(".json") &&
      (!known.has(file) || statSync(path).mtimeMs + lifetime <= Date.now())
    )
      rmSync(path, { force: true });
  }
}
