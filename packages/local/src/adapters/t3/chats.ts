import { statePath } from "./activity";
import { Database } from "bun:sqlite";
import type { ChatLink } from "@plane/application/connections";
import { byUser } from "./runs";

const room = 140;
const chatLink = /t3-thread:\/\/v2\/[^/\s)]+\/([^\s)\]"\\]+)/g;
const quote = /\[[^\]]*\]\(t3-citation:\/\/v1\/[^/]+\/([^/]+)\/[^)\s]*\)/g;
const reference = /\[([^\]]*)\]\([^)\s]+\)/g;

type Heard = { at: string; text: string; context: string | null };
type Record = { kind: string; threadId?: string; title?: string };

export function chatLinks(
  db: Database,
  thread: string,
  began: string,
): ChatLink[] {
  const heard = db
    .query<Heard, [string, string]>(
      `SELECT m.created_at "at", json_extract(m.payload_json,'$.text') text,
        json_extract(m.payload_json,'$.context.records') context
      FROM orchestration_v2_projection_messages m
      WHERE m.thread_id=? AND m.created_at>=? AND ${byUser}
      ORDER BY m.created_at`,
    )
    .all(thread, began);
  const told = db
    .query<{ at: string; text: string | null }, [string, string]>(
      `SELECT created_at "at", json_extract(payload_json,'$.text') text
      FROM orchestration_v2_projection_messages
      WHERE thread_id=? AND created_at>=? AND role='assistant'
        AND payload_json LIKE '%t3-thread://%'`,
    )
    .all(thread, began);
  const started = db
    .query<{ at: string; text: string | null }, [string]>(
      `SELECT coalesce(json_extract(payload_json,'$.startedAt'),updated_at) "at",
        json_extract(payload_json,'$.output') text
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id=? AND status='completed' AND type='dynamic_tool'
        AND (json_extract(payload_json,'$.toolName') LIKE '%t3_thread_launch'
          OR json_extract(payload_json,'$.toolName') LIKE '%create_threads')`,
    )
    .all(thread);
  const parent = db
    .query<{ thread: string }, [string]>(
      `SELECT json_extract(payload_json,'$.lineage.parentThreadId') thread
      FROM orchestration_v2_projection_threads WHERE thread_id=?
        AND json_extract(payload_json,'$.lineage.relationshipToParent')='fork'`,
    )
    .get(thread);
  return [
    ...(parent
      ? [
          {
            thread: parent.thread,
            how: "from" as const,
            at: began,
            words: saidBefore(db, parent.thread, began),
          },
        ]
      : []),
    ...started.flatMap(({ at, text }) =>
      chatsIn(text).map((chat) => ({
        thread: chat,
        how: "to" as const,
        at,
        words: saidBefore(db, thread, at),
      })),
    ),
    ...heard.flatMap(({ at, text, context }) =>
      [
        ...(JSON.parse(context ?? "[]") as Record[]).flatMap(
          ({ kind, threadId, title }) =>
            kind === "thread" && threadId
              ? [{ thread: threadId, words: around(plain(text), title ?? "") }]
              : [],
        ),
        ...[...text.matchAll(quote)].map(([link, chat]) => ({
          thread: decodeURIComponent(chat),
          words: around(plain(text), comment(link)),
        })),
      ].map((link) => ({ ...link, how: "linked" as const, at })),
    ),
    ...told.flatMap(({ at, text }) =>
      chatsIn(text).map((chat) => ({
        thread: chat,
        how: "mentioned" as const,
        at,
        words: "",
      })),
    ),
  ].filter((link) => link.thread !== thread);
}

const chatsIn = (text: string | null) => [
  ...new Set(
    [...(text ?? "").matchAll(chatLink)].map(([, chat]) =>
      decodeURIComponent(chat),
    ),
  ),
];

function saidBefore(db: Database, thread: string, at: string) {
  const last = db
    .query<{ text: string }, [string, string]>(
      `SELECT json_extract(m.payload_json,'$.text') text
      FROM orchestration_v2_projection_messages m
      WHERE m.thread_id=? AND m.created_at<=? AND ${byUser}
      ORDER BY m.created_at DESC LIMIT 1`,
    )
    .get(thread, at);
  return around(plain(last?.text ?? ""), "");
}

const comment = (link: string) =>
  (/[?&]comment=([^&)]*)/.exec(link)?.[1] ?? "")
    .replaceAll("+", " ")
    .replace(/%[0-9a-f]{2}(?:%[0-9a-f]{2})*/gi, decodeURIComponent)
    .replace(/\s+/g, " ")
    .trim();

const plain = (text: string) =>
  text
    .replace(quote, (link) => ` ${comment(link)} `)
    .replace(/(\w)\[/g, "$1 [")
    .replace(reference, "$1")
    .replace(/\s+/g, " ")
    .trim();

function around(text: string, name: string) {
  if (text.length <= room) return text;
  const place = Math.max(text.indexOf(name), 0);
  const free = Math.max(room - name.length, 0);
  const from = place < free / 2 ? 0 : text.indexOf(" ", place - free / 2) + 1;
  const end = text.lastIndexOf(" ", from + room);
  return `${from ? "…" : ""}${text.slice(from, end > from ? end : from + room)}…`;
}

export function userMessages(thread: string) {
  const chats = new Database(statePath(), { readonly: true });
  try {
    return chats
      .query<{ at: string; text: string; author: string }, [string]>(
        `
      SELECT created_at AS "at", json_extract(payload_json,'$.text') AS text, json_extract(payload_json,'$.createdBy') AS author
      FROM orchestration_v2_projection_messages
      m WHERE thread_id=? AND ${byUser}
        AND json_extract(payload_json,'$.scheduledTaskId') IS NULL
        AND ltrim(json_extract(payload_json,'$.text')) NOT LIKE '/%'
      ORDER BY created_at,rowid`,
      )
      .all(thread)
      .flatMap(({ at, text, author }) => {
        const reply =
          /(?:^|\n)My reply on the map, about “.*?”:\n\n(?:> [^\n]*\n)*\n?([\s\S]*)$/.exec(
            text,
          );
        const words = reply?.[1] ?? (author === "user" ? text : "");
        return words.trim() ? [{ at, text: plain(words) }] : [];
      });
  } finally {
    chats.close();
  }
}
