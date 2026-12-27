import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import type { ThreadRun } from "@plane/application/ports";
import { statePath } from "./activity";

export function lastRun(thread: string, path = statePath()): ThreadRun | null {
  if (!existsSync(path)) return null;
  const db = new Database(path, { readonly: true });
  try {
    const last = db
      .query<Omit<ThreadRun, "heard">, [string]>(
        `SELECT t.title title, r.status status, r.completed_at "end"
      FROM orchestration_v2_projection_threads t
      JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id
      WHERE t.thread_id=? AND t.deleted_at IS NULL
      ORDER BY r.ordinal DESC LIMIT 1`,
      )
      .get(thread);
    const heard = db
      .query<NonNullable<ThreadRun["heard"]>, [string]>(
        `SELECT r.run_id id,
      COALESCE(json_extract(r.payload_json,'$.startedAt'), r.requested_at) "at",
      COUNT(*) OVER () count
      FROM orchestration_v2_projection_runs r
      JOIN orchestration_v2_projection_messages m
        ON m.message_id=json_extract(r.payload_json,'$.userMessageId')
      WHERE r.thread_id=?
        AND json_extract(m.payload_json,'$.createdBy')='user'
        AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
        AND ltrim(json_extract(m.payload_json,'$.text')) NOT LIKE '/%'
      ORDER BY r.ordinal DESC LIMIT 1`,
      )
      .get(thread);
    return last && { ...last, heard };
  } finally {
    db.close();
  }
}

export function activeSince(since: string, path = statePath()): string[] {
  if (!existsSync(path)) return [];
  const db = new Database(path, { readonly: true });
  try {
    return db
      .query<{ id: string }, [string]>(
        `SELECT thread_id id FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL AND archived_at IS NULL AND updated_at>=?`,
      )
      .all(since)
      .map((r) => r.id);
  } finally {
    db.close();
  }
}
