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

const rating = (text: string) =>
  /^My reply on the map, about “.+?”:\n\n(?:> [^\n]*\n)+\nTicket feedback: (agree|disagree|bad-question); judgment: (essential|helpful|low|unknown)\n(?=\s*\S)/s.exec(
    text,
  );

export function feedbackReport() {
  const groups = new Map<
    string,
    { month: string; judgment: string; feedback: string; count: number }
  >();
  return {
    include(thread: string) {
      const db = new Database(statePath(), { readonly: true });
      try {
        const messages = db.query<{ month: string; text: string }, [string]>(
          `SELECT substr(m.created_at,1,7) month, json_extract(m.payload_json,'$.text') text
           FROM orchestration_v2_projection_messages m
           WHERE m.thread_id=? AND m.role='user'
             AND json_extract(m.payload_json,'$.createdBy')='user'
             AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
             AND json_extract(m.payload_json,'$.text') LIKE 'My reply on the map, about %'`,
        );
        for (const { month, text } of messages.iterate(thread)) {
          const match = rating(text);
          if (!match) continue;
          const [, feedback, judgment] = match;
          const key = `${month} ${judgment} ${feedback}`;
          const row = groups.get(key) ?? {
            month,
            judgment,
            feedback,
            count: 0,
          };
          row.count++;
          groups.set(key, row);
        }
      } finally {
        db.close();
      }
    },
    counts: () =>
      [...groups.values()].sort(
        (a, b) =>
          a.month.localeCompare(b.month) ||
          a.judgment.localeCompare(b.judgment) ||
          a.feedback.localeCompare(b.feedback),
      ),
  };
}

function agreement(ticket: EndedTurn["ticket"]) {
  if (!ticket?.reply) return "";
  const quoted = ticket.request.replace(/^/gm, "> ");
  return `My reply on the map, about “${ticket.question}”:\n\n${quoted}\n\nTicket feedback: agree; judgment: ${ticket.judgment}\n${ticket.reply}`;
}

export function lastHeard(
  { thread, until, ticket }: EndedTurn,
  path = statePath(),
): string | null {
  const db = new Database(path, { readonly: true });
  try {
    const prefix = ticket
      ? `My reply on the map, about “${ticket.question}”:\n\n`
      : "";
    const last = db
      .query<{ at: string; body: string }, [string, string, string]>(
        `SELECT m.created_at AS at, json_extract(m.payload_json,'$.text') AS body
       FROM orchestration_v2_projection_messages m
       WHERE m.thread_id=? AND m.created_at<=? AND m.role='user'
         AND json_extract(m.payload_json,'$.createdBy')='user'
         AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
         AND ltrim(body) NOT LIKE '/%'
         AND (body NOT LIKE 'My reply on the map, about %' OR instr(body,?)=1)
       ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1`,
      )
      .get(thread, until, prefix);
    if (!last) return null;
    if (!last.body.includes("\nTicket feedback: ")) return last.at;
    return last.body === agreement(ticket) ? last.at : null;
  } finally {
    db.close();
  }
}

export function userTurns(threads: string[], path = statePath()) {
  if (!threads.length || !existsSync(path)) return new Map<string, string>();
  let db: Database | undefined;
  try {
    db = new Database(path, { readonly: true });
    const last = db.query<{ stamp: string }, [string]>(
      `SELECT json_array(message_id, updated_at) stamp FROM orchestration_v2_projection_messages
       WHERE thread_id=? AND role='user' ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    );
    return new Map(
      threads.flatMap((thread) => {
        const row = last.get(thread);
        return row ? [[thread, row.stamp] as const] : [];
      }),
    );
  } catch {
    return new Map<string, string>();
  } finally {
    db?.close();
  }
}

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

export function endedSince(
  since: string,
  path = statePath(),
  latestCompleted = false,
  thread: string | null = null,
): EndedTurn[] {
  if (!existsSync(path)) return [];
  const db = new Database(path, { readonly: true });
  try {
    return db
      .query<{ thread: string; until: string | null }, [string, string | null]>(
        `SELECT t.thread_id thread, (
        SELECT r.completed_at FROM orchestration_v2_projection_runs r
        WHERE r.thread_id=t.thread_id ${latestCompleted ? "AND r.completed_at IS NOT NULL" : ""} ORDER BY r.ordinal DESC LIMIT 1) until
      FROM orchestration_v2_projection_threads t
      WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND t.updated_at>=? AND t.thread_id=coalesce(?,t.thread_id)
        AND EXISTS (SELECT 1 FROM orchestration_v2_projection_messages m
          WHERE m.thread_id=t.thread_id AND ${byUser})`,
      )
      .all(since, thread)
      .flatMap(({ thread, until }) => (until ? [{ thread, until }] : []));
  } finally {
    db.close();
  }
}
