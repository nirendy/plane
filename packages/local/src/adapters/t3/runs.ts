import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import type { EndedTurn, Said } from "@plane/application/ports";
import { statePath } from "./activity";

export const quote =
  /\[[^\]]*\]\(t3-citation:\/\/v1\/[^/]+\/([^/]+)\/[^)\s]*\)/g;

export const citation = (link: string) =>
  new URLSearchParams(link.slice(link.indexOf("?"), -1));

function reply(link: string, room: number) {
  const query = citation(link);
  const source = query.get("text") ?? "";
  const excerpt = source.length > room ? source.slice(0, room) + "…" : source;
  return `[Agent said: ${excerpt}] ${query.get("comment") ?? ""}`;
}

export const byUser = `m.role='user' AND (
  json_extract(m.payload_json,'$.createdBy')='user'
  OR (char(10)||json_extract(m.payload_json,'$.text')
    LIKE '%'||char(10)||'My reply on the map, about %'
    AND instr(json_extract(m.payload_json,'$.text'),char(10)||'Ticket feedback: ')=0))`;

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
          WHERE m.thread_id=t.thread_id AND m.role='user'
            AND json_extract(m.payload_json,'$.createdBy')='user')`,
      )
      .all(since)
      .flatMap(({ thread, until }) => (until ? [{ thread, until }] : []));
  } finally {
    db.close();
  }
}

type Line = Omit<Said, "text"> & { text: string | null };

export function saidAfter(
  { thread, until }: EndedTurn,
  after: string,
  path = statePath(),
): Said[] {
  const all = said(thread, after, until, path);
  const found = all.length > 24 ? [...all.slice(0, 2), ...all.slice(-22)] : all;
  return found.flatMap((line, i) =>
    shortened(line, i === found.length - 1 ? 6000 : 1500),
  );
}

export const everythingSaid = (
  { thread, until }: EndedTurn,
  path = statePath(),
): Said[] =>
  said(thread, "", until, path).flatMap((line) =>
    shortened(line, line.who === "user" ? 700 : 400),
  );

function shortened({ text, ...line }: Line, room: number): Said[] {
  if (line.who === "user" && text?.includes("t3-citation://")) {
    const words = text.replace(quote, (link) => reply(link, 0));
    const space = Math.max(0, room - words.length);
    const each = Math.floor(space / (text.match(quote)?.length || 1));
    text = each ? text.replace(quote, (link) => reply(link, each)) : words;
  }
  return text?.trim()
    ? [
        {
          ...line,
          text:
            text.length > room
              ? `${text.slice(0, room / 2)}\n[…]\n${text.slice(-room / 2)}`
              : text,
        },
      ]
    : [];
}

function said(thread: string, after: string, until: string, path: string) {
  const db = new Database(path, { readonly: true });
  try {
    return db
      .query<Line, [string, string, string]>(
        `WITH heard AS (
        SELECT m.message_id, m.created_at, m.rowid place,
          coalesce(${byUser},0) own
        FROM orchestration_v2_projection_messages m
        WHERE m.thread_id=?1 AND m.role='user'),
      numbered AS (
        SELECT message_id,
          ROW_NUMBER() OVER (ORDER BY created_at,place) number
        FROM heard WHERE own=(SELECT MAX(own) FROM heard))
      SELECT CASE m.role WHEN 'user' THEN 'user' ELSE 'agent' END who,
        json_extract(m.payload_json,'$.text') text, m.created_at "at",
        n.number
      FROM orchestration_v2_projection_messages m
      LEFT JOIN numbered n USING(message_id)
      WHERE m.thread_id=?1 AND m.created_at>?2 AND m.created_at<=?3 AND (
        n.number IS NOT NULL
        OR (m.role='assistant' AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_messages later
          WHERE later.run_id=m.run_id AND later.role='assistant'
            AND (later.created_at,later.rowid)>(m.created_at,m.rowid))))
      ORDER BY m.created_at, m.rowid`,
      )
      .all(thread, after, until);
  } finally {
    db.close();
  }
}
