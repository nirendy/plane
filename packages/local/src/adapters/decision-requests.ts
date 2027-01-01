import type { Database } from "bun:sqlite";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { records } from "./records";
import { dataFolder, sqliteSessions } from "./sqlite";
import { statePath } from "./t3/activity";
import { readDecisionHistory } from "./t3/decision-history";

const filename =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.json$/;
const requestLifetime = 45_000;
const resultLifetime = 15_000;

type Request = { id: string; environment: string; thread: string; at: number };

const folders = () => ({
  inbox: resolve(dataFolder(), "decision-requests"),
  results: resolve(dataFolder(), "decision-results"),
});

export function decisionReadAccess(): ReturnType<typeof folders> | undefined {
  if (!(process.env.PLANE_MAY_READ ?? records().mayRead).trim())
    return undefined;
  const paths = folders();
  return ownedDirectory(paths.inbox) && ownedDirectory(paths.results)
    ? paths
    : undefined;
}

function ownedDirectory(path: string) {
  try {
    const dir = lstatSync(path);
    return (
      dir.isDirectory() &&
      dir.uid === process.getuid?.() &&
      (dir.mode & 0o077) === 0
    );
  } catch {
    return false;
  }
}

export function decisionRequests(db: Database) {
  const { inbox, results } = folders();
  const store = sqliteSessions(db);
  return async () => {
    mkdirSync(inbox, { recursive: true, mode: 0o700 });
    mkdirSync(results, { recursive: true, mode: 0o700 });
    if (!ownedDirectory(inbox) || !ownedDirectory(results)) return;
    const incoming = currentFiles(inbox, requestLifetime);
    currentFiles(results, resultLifetime);
    if (!incoming.length) return;
    const environment = readFileSync(
      join(dirname(statePath()), "environment-id"),
      "utf8",
    ).trim();
    if (!environment) return;
    await Promise.all(
      incoming.slice(0, 8).map(async (name) => {
        const input = join(inbox, name);
        const output = join(results, name);
        const request = received(input);
        if (!request) return;
        try {
          unlinkSync(input);
        } catch {
          return;
        }
        if (
          request.id + ".json" !== name ||
          request.environment !== environment ||
          !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/.test(request.thread) ||
          Math.abs(Date.now() - request.at) > requestLifetime ||
          existsSync(output)
        )
          return;
        const session = store
          .sessions()
          .find((s) => s.threadId === request.thread);
        const histories = await readDecisionHistory(session, false);
        if (Date.now() - request.at > requestLifetime) return;
        const { id, thread } = request;
        const expiresAt = Date.now() + resultLifetime;
        const temp = `${output}.new`;
        try {
          writeFileSync(
            temp,
            JSON.stringify({ id, environment, thread, expiresAt, histories }),
            { mode: 0o600, flag: "wx" },
          );
          renameSync(temp, output);
        } finally {
          rmSync(temp, { force: true });
        }
      }),
    );
  };
}

function received(file: string): Request | undefined {
  let fd: number;
  try {
    fd = openSync(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch {
    return;
  }
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      stat.size > 4096
    )
      return;
    const value: unknown = JSON.parse(readFileSync(fd, "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const row = value as Partial<Request>;
    if (
      typeof row.id === "string" &&
      typeof row.environment === "string" &&
      typeof row.thread === "string" &&
      typeof row.at === "number" &&
      Number.isSafeInteger(row.at)
    )
      return {
        id: row.id,
        environment: row.environment,
        thread: row.thread,
        at: row.at,
      };
  } catch {
    return;
  } finally {
    closeSync(fd);
  }
  return undefined;
}

function currentFiles(dir: string, lifetime: number) {
  const now = Date.now();
  return readdirSync(dir).filter((name) => {
    const pendingWrite = name.endsWith(".new");
    if (!filename.test(pendingWrite ? name.slice(0, -4) : name)) return false;
    const file = join(dir, name);
    try {
      const stat = lstatSync(file);
      if (stat.isFile() && now - stat.mtimeMs < lifetime) return !pendingWrite;
      if (!stat.isDirectory()) rmSync(file, { force: true });
    } catch {}
    return false;
  });
}
