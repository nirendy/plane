import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import type { Said, ThreadRun } from "@plane/application/ports";
import { statePath } from "./activity";

const byUser =
  "m.role='user' AND json_extract(m.payload_json,'$.createdBy')='user'";

export function lastRun(thread: string, path = statePath()): ThreadRun | null {
  if (!existsSync(path)) return null;
  const db = new Database(path, { readonly: true });
  try {
    return db
      .query<ThreadRun, [string]>(
        `SELECT r.status status, r.completed_at "end", (
        SELECT MAX(m.created_at) FROM orchestration_v2_projection_messages m
        WHERE m.thread_id=t.thread_id AND ${byUser}
          AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
          AND ltrim(json_extract(m.payload_json,'$.text')) NOT LIKE '/%') heard
      FROM orchestration_v2_projection_threads t
      JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id
      WHERE t.thread_id=? AND t.deleted_at IS NULL
      ORDER BY r.ordinal DESC LIMIT 1`,
      )
      .get(thread);
  } finally {
    db.close();
  }
}

export function endedSince(since: string, path = statePath()) {
  if (!existsSync(path)) return [];
  const db = new Database(path, { readonly: true });
  try {
    return db
      .query<{ thread: string; end: string | null }, [string]>(
        `SELECT t.thread_id thread, (
        SELECT r.completed_at FROM orchestration_v2_projection_runs r
        WHERE r.thread_id=t.thread_id ORDER BY r.ordinal DESC LIMIT 1) "end"
      FROM orchestration_v2_projection_threads t
      WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND t.updated_at>=?
        AND EXISTS (SELECT 1 FROM orchestration_v2_projection_messages m
          WHERE m.thread_id=t.thread_id AND ${byUser})`,
      )
      .all(since)
      .flatMap(({ thread, end }) => (end ? [{ thread, end }] : []));
  } finally {
    db.close();
  }
}

export function saidBetween(
  thread: string,
  after: string,
  until: string,
  path = statePath(),
): Said[] {
  const db = new Database(path, { readonly: true });
  try {
    const all = db
      .query<
        { who: Said["who"]; text: string | null },
        [string, string, string]
      >(
        `SELECT CASE m.role WHEN 'user' THEN 'user' ELSE 'agent' END who,
      json_extract(m.payload_json,'$.text') text
      FROM orchestration_v2_projection_messages m
      WHERE m.thread_id=? AND m.created_at>? AND m.created_at<=? AND (
        (${byUser})
        OR (m.role='assistant' AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_messages later
          WHERE later.run_id=m.run_id AND later.role='assistant'
            AND (later.created_at,later.rowid)>(m.created_at,m.rowid))))
      ORDER BY m.created_at, m.rowid`,
      )
      .all(thread, after, until);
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
