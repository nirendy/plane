import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import type { ThreadRun } from "@plane/application/ports";
import { statePath } from "./activity";

export function lastRun(thread: string, path = statePath()): ThreadRun | null {
  if (!existsSync(path)) return null;
  const db = new Database(path, { readonly: true });
  try {
    const row = db
      .query<Omit<ThreadRun, "person"> & { person: number }, [string]>(
        `SELECT r.run_id id, t.title title, r.status status, r.completed_at "end",
      COALESCE(json_extract(r.payload_json,'$.startedAt'), r.requested_at) "at",
      COALESCE(json_extract(m.payload_json,'$.createdBy')='user'
        AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
        AND ltrim(json_extract(m.payload_json,'$.text')) NOT LIKE '/%', 0) person,
      (SELECT max(created_at) FROM orchestration_v2_projection_messages
        WHERE thread_id=t.thread_id AND role='user'
        AND json_extract(payload_json,'$.createdBy')='user') heard
      FROM orchestration_v2_projection_threads t
      JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id
      LEFT JOIN orchestration_v2_projection_messages m
        ON m.message_id=json_extract(r.payload_json,'$.userMessageId')
      WHERE t.thread_id=? AND t.deleted_at IS NULL
      ORDER BY r.ordinal DESC LIMIT 1`,
      )
      .get(thread);
    return row && { ...row, person: Boolean(row.person) };
  } finally {
    db.close();
  }
}
