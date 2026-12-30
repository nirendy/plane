import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import type { EndedTurn } from "@plane/application/ports";
import { statePath } from "./activity";

export const quote =
  /\[[^\]]*\]\(t3-citation:\/\/v1\/[^/]+\/([^/]+)\/[^)\s]*\)/g;

export const citation = (link: string) =>
  new URLSearchParams(link.slice(link.indexOf("?"), -1));

export const byUser = `m.role='user' AND (
  json_extract(m.payload_json,'$.createdBy')='user'
  OR char(10)||json_extract(m.payload_json,'$.text')
    LIKE '%'||char(10)||'My reply on the map, about %')`;

export function lastVisit({ thread, until }: EndedTurn, path = statePath()) {
  const db = new Database(path, { readonly: true });
  try {
    const last = db
      .query<{ at: string; message: number }, [string, string]>(
        `WITH numbered AS (
        SELECT m.created_at "at", m.payload_json,
          ROW_NUMBER() OVER (ORDER BY m.created_at, m.rowid) AS message
        FROM orchestration_v2_projection_messages m
        WHERE m.thread_id=? AND m.created_at<=? AND ${byUser}
      )
      SELECT "at", message FROM numbered
      WHERE json_extract(payload_json,'$.scheduledTaskId') IS NULL
        AND ltrim(json_extract(payload_json,'$.text')) NOT LIKE '/%'
      ORDER BY message DESC LIMIT 1`,
      )
      .get(thread, until);
    return last;
  } finally {
    db.close();
  }
}

export function lastSaid(thread: string, path = statePath()) {
  const db = new Database(path, { readonly: true });
  try {
    return saidBefore(db, thread, new Date().toISOString());
  } finally {
    db.close();
  }
}

export const saidBefore = (db: Database, thread: string, at: string) =>
  db
    .query<{ text: string | null }, [string, string]>(
      `SELECT json_extract(m.payload_json,'$.text') text
      FROM orchestration_v2_projection_messages m
      WHERE m.thread_id=? AND m.created_at<=? AND ${byUser}
      ORDER BY m.created_at DESC LIMIT 1`,
    )
    .get(thread, at)?.text ?? "";

export function endedSince(since: string, path = statePath()): EndedTurn[] {
  if (!existsSync(path)) return [];
  const db = new Database(path, { readonly: true });
  try {
    return db
      .query<{ thread: string; until: string | null }, [string]>(
        `SELECT t.thread_id thread, (
        SELECT r.completed_at FROM orchestration_v2_projection_runs r
        WHERE r.thread_id=t.thread_id ORDER BY r.ordinal DESC LIMIT 1) until
      FROM orchestration_v2_projection_threads t
      WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND t.updated_at>=?
        AND EXISTS (SELECT 1 FROM orchestration_v2_projection_messages m
          WHERE m.thread_id=t.thread_id AND ${byUser})`,
      )
      .all(since)
      .flatMap(({ thread, until }) => (until ? [{ thread, until }] : []));
  } finally {
    db.close();
  }
}
