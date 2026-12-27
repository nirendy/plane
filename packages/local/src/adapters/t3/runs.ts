import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import type { Said, ThreadRun } from "@plane/application/ports";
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

export function saidSince(
  thread: string,
  since: string,
  path = statePath(),
): Said[] {
  const db = new Database(path, { readonly: true });
  try {
    const all = db
      .query<{ who: Said["who"]; text: string | null }, [string, string]>(
        `SELECT CASE m.role WHEN 'user' THEN 'user' ELSE 'agent' END who,
      json_extract(m.payload_json,'$.text') text
      FROM orchestration_v2_projection_messages m
      WHERE m.thread_id=? AND m.created_at>? AND (
        (m.role='user' AND json_extract(m.payload_json,'$.createdBy')='user')
        OR (m.role='assistant' AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_messages later
          WHERE later.run_id=m.run_id AND later.role='assistant'
            AND (later.created_at,later.rowid)>(m.created_at,m.rowid))))
      ORDER BY m.created_at, m.rowid`,
      )
      .all(thread, since);
    const found =
      all.length > 24 ? [...all.slice(0, 2), ...all.slice(-22)] : all;
    return found.flatMap(({ who, text }, i) => {
      if (!text?.trim()) return [];
      const room = i === found.length - 1 ? 6000 : 1500;
      return [
        {
          who,
          text:
            text.length > room
              ? `${text.slice(0, room / 2)}\n[…]\n${text.slice(-room / 2)}`
              : text,
        },
      ];
    });
  } finally {
    db.close();
  }
}
