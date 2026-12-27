import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import type { Helper } from "@plane/application/marks";
import type { EndedTurn, Said } from "@plane/application/ports";
import { statePath } from "./activity";

const byUser =
  "m.role='user' AND json_extract(m.payload_json,'$.createdBy')='user'";

export function lastHeard(
  { thread, until }: EndedTurn,
  path = statePath(),
): string | null {
  const db = new Database(path, { readonly: true });
  try {
    const last = db
      .query<{ at: string | null }, [string, string]>(
        `SELECT MAX(m.created_at) "at" FROM orchestration_v2_projection_messages m
      WHERE m.thread_id=? AND m.created_at<=? AND ${byUser}
        AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
        AND ltrim(json_extract(m.payload_json,'$.text')) NOT LIKE '/%'`,
      )
      .get(thread, until);
    return last?.at ?? null;
  } finally {
    db.close();
  }
}

export function findHelpers(threads: string[], path = statePath()): Helper[] {
  const db = new Database(path, { readonly: true });
  try {
    return db
      .query<{ thread: string; title: string; end: string | null }, [string]>(
        `SELECT t.thread_id thread, t.title title, (
        SELECT r.completed_at FROM orchestration_v2_projection_runs r
        WHERE r.thread_id=t.thread_id ORDER BY r.ordinal DESC LIMIT 1) "end"
      FROM orchestration_v2_projection_threads t
      WHERE t.deleted_at IS NULL
        AND t.thread_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(threads))
      .map(({ thread, title, end }) => ({ thread, title, running: !end }));
  } finally {
    db.close();
  }
}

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

export function saidAfter(
  { thread, until }: EndedTurn,
  after: string,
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
