import { statePath } from "./activity";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Focus = { at: number; topic: string; revision: number };
type Run = {
  run: string;
  at: string;
  end: string | null;
  native: string | null;
  text: string;
  attempts: number;
};
type RecordStart = { time: number; items: number };
type Item = { role?: string; content?: { text?: string }[] | string };

function load(root: string, id: string) {
  if (!/^[\w-]+$/.test(id)) return null;
  const read = (file: string) =>
    JSON.parse(readFileSync(join(root, id, file), "utf8"));
  try {
    const records: RecordStart[] = read("messages.json");
    const raw = read("transcript.json");
    const items: Item[] = raw.items ?? raw;
    if (!Array.isArray(records) || !Array.isArray(items)) return null;
    const positions = new Map<string, number | null>();
    items.forEach((item, index) => {
      const prompt = requestText(item);
      if (prompt) positions.set(prompt, positions.has(prompt) ? null : index);
    });
    return { records, positions };
  } catch {
    return null;
  }
}

function requestText(item: Item) {
  if (item?.role !== "user") return;
  const body =
    typeof item.content === "string"
      ? item.content
      : (item.content?.map((part) => part.text ?? "").join(" ") ?? "");
  const requests = [
    ...body.matchAll(/<user_request>([\s\S]*?)<\/user_request>/g),
  ];
  if (!requests.length) return body.trim();
  return requests.length === 1 ? requests[0][1].trim() : undefined;
}

export function anchors(
  thread: string,
  focus: Focus[],
  path = statePath(),
  root = join(
    process.env.FREEHAND_HOME || join(homedir(), ".freehand"),
    "sessions",
  ),
) {
  let db: Database | undefined;
  try {
    db = new Database(path, { readonly: true });
    const runs = db
      .query(
        `SELECT r.run_id AS run, r.requested_at AS at, r.completed_at AS end,
      json_extract(a.payload_json,'$.nativeThreadId') AS native,
      json_extract(m.payload_json,'$.text') AS text, COUNT(a.attempt_id) AS attempts
      FROM orchestration_v2_projection_runs r
      LEFT JOIN orchestration_v2_projection_run_attempts a ON a.run_id=r.run_id AND a.thread_id=r.thread_id
      LEFT JOIN orchestration_v2_projection_messages m ON m.thread_id=r.thread_id
        AND m.message_id=json_extract(r.payload_json,'$.userMessageId') AND m.role='user'
      WHERE r.thread_id=? AND r.provider_instance_id='freehand'
      GROUP BY r.run_id ORDER BY r.ordinal`,
      )
      .all(thread) as Run[];
    const sessions = new Map<string, ReturnType<typeof load>>();
    const repeated = new Set<string>();
    const seen = new Set<string>();
    for (const row of runs) {
      const key = JSON.stringify([row.native, row.text?.trim()]);
      if (seen.has(key)) repeated.add(key);
      seen.add(key);
    }
    return runs.map(({ run, at, end, text, native, attempts }) => {
      const start = Date.parse(at);
      const mark = focus.findLast((x) => x.at <= start);
      const base = {
        run,
        topic: mark?.topic ?? null,
        revision: mark?.revision ?? null,
      };
      if (!end) return { ...base, status: "pending" };
      if (!native || attempts !== 1) return { ...base, status: "review" };
      if (!sessions.has(native)) sessions.set(native, load(root, native));
      const data = sessions.get(native);
      const hits =
        data?.records.filter(
          (r) => r.time * 1000 >= start && r.time * 1000 <= Date.parse(end),
        ) ?? [];
      if (
        data &&
        !hits.length &&
        /^\/freehand-(history|status|branch)(\s|$)/.test(text)
      )
        return { ...base, status: "local" };
      const item = hits[0]?.items;
      if (
        !data ||
        hits.length !== 1 ||
        !Number.isSafeInteger(item) ||
        !text?.trim() ||
        repeated.has(JSON.stringify([native, text.trim()])) ||
        data.positions.get(text.trim()) !== item
      )
        return { ...base, status: "review" };
      return { ...base, status: "matched", native, item };
    });
  } finally {
    db?.close();
  }
}
