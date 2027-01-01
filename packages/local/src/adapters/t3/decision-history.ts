import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Session } from "@plane/domain/session";
import { permittedTurns } from "../permit";
import { records, visible } from "../records";
import { statePath } from "./activity";

type Histories = NonNullable<Session["decisionHistory"]>;
type Entry = Histories[number]["entries"][number];
type Target = NonNullable<ReturnType<typeof t3Source>>;
type Evidence = {
  at: string;
  stamp: string;
  by: "user" | "agent";
  permitId: string;
};

const canonical = (at: string) => new Date(at).toISOString();
const withDB = <T>(run: (db: Database, environment: string) => T): T => {
  const path = statePath();
  const environment = readFileSync(
    join(dirname(path), "environment-id"),
    "utf8",
  ).trim();
  if (!environment) throw Error("Cannot identify the local T3 environment.");
  const db = new Database(path, { readonly: true });
  try {
    return db.transaction(() => run(db, environment))();
  } finally {
    db.close();
  }
};

export function standaloneDecisionEntries(entries: Entry[]) {
  if (entries.some((entry) => entry.sources.some(({ url }) => t3Source(url))))
    throw Error("Record T3 message citations from a T3 conversation.");
  if (entries.some((entry) => entry.by === "user"))
    throw Error(
      "Record user statements from a conversation with verified authorship.",
    );
  return entries;
}

export async function verifyDecisionEntries(
  thread: string,
  title: string,
  entries: Entry[],
) {
  entries = entries.map((entry) => ({
    ...entry,
    sources: entry.sources.map((source) => {
      if (!t3Source(source.url)) return source;
      const address = new URL(source.url);
      if (!address.searchParams.has("comment")) return source;
      address.searchParams.delete("comment");
      return { ...source, url: address.href };
    }),
  }));
  const settings = records();
  const check = (process.env.PLANE_MAY_READ ?? settings.mayRead).trim();
  if (!check)
    throw Error("Configure the T3 reading permit before recording decisions.");
  const attest = () =>
    withDB((db, environment) => {
      const checkEntry = witnesses(
        db,
        environment,
        thread,
        title,
        settings.hidden,
      );
      return entries.map((entry) => checkEntry(entry));
    });
  const witnessed = attest();
  const allowed = await allowedTurns(thread, witnessed, check);
  if (!allowed.hasThread)
    throw Error("The T3 reading permit does not allow this conversation.");
  if (!witnessed.every(allowed.includes))
    throw Error("A cited T3 turn is hidden or unavailable.");
  withDB((db) => {
    for (const entry of entries) checkQuotes(db, entry, settings.hidden);
  });
  const confirmed = attest();
  if (confirmed.some((row, i) => row.proof !== witnessed[i].proof))
    throw Error(
      "A cited T3 turn changed during verification. Check the source again.",
    );
  return entries.map((entry, i) => ({ ...entry, proof: confirmed[i].proof }));
}

type Witness = ReturnType<ReturnType<typeof witnesses>>;

async function allowedTurns(thread: string, entries: Witness[], check: string) {
  const turns = new Map<string, Set<string>>();
  for (const chat of new Set([
    thread,
    ...entries.flatMap((row) => row.sources.map((source) => source.thread)),
  ])) {
    try {
      turns.set(
        chat,
        new Set((await permittedTurns(chat, check)).map((turn) => turn.id)),
      );
    } catch {
      turns.set(chat, new Set());
    }
  }
  return {
    hasThread: Boolean(turns.get(thread)?.size),
    includes: (entry: Witness) =>
      entry.sources.every((source) =>
        turns.get(source.thread)?.has(source.permitId),
      ),
  };
}

export async function readDecisionHistory(
  session: Session | undefined,
  standalone: boolean,
): Promise<Histories> {
  const histories = session?.decisionHistory ?? [];
  if (standalone)
    return histories.flatMap(({ entries, ...row }) => {
      const available = entries.filter(
        (entry) => entry.by !== "user" && !entry.proof,
      );
      return available.length ? [{ ...row, entries: available }] : [];
    });
  if (!histories.length || !session?.threadId) return [];
  const thread = session.threadId;
  try {
    const { hidden, mayRead } = records();
    const check = (process.env.PLANE_MAY_READ ?? mayRead).trim();
    if (!check) return [];
    const current = (allowed?: (item: Witness) => boolean) =>
      withDB((db, environment) =>
        histories.map(({ entries, ...row }) => {
          const checkEntry = witnesses(
            db,
            environment,
            thread,
            row.title,
            hidden,
          );
          return {
            ...row,
            entries: entries.flatMap(({ proof, ...entry }) => {
              try {
                const witnessed = checkEntry(entry);
                if (
                  !proof ||
                  proof !== witnessed.proof ||
                  (allowed && !allowed(witnessed))
                )
                  return [];
                if (allowed) checkQuotes(db, entry, hidden);
                return [{ entry, witnessed }];
              } catch {
                return [];
              }
            }),
          };
        }),
      );
    const witnessed = current().flatMap((row) =>
      row.entries.map((item) => item.witnessed),
    );
    if (!witnessed.length) return [];
    const allowed = await allowedTurns(thread, witnessed, check);
    if (!allowed.hasThread) return [];
    return current(allowed.includes).flatMap(({ entries, ...row }) => {
      const available = entries.map((v) => v.entry);
      return available.length ? [{ ...row, entries: available }] : [];
    });
  } catch {
    return [];
  }
}

function witnesses(
  db: Database,
  environment: string,
  thread: string,
  title: string,
  hidden: string[],
) {
  subject(db, thread, hidden);
  return (entry: Omit<Entry, "proof">) => {
    if (!visible(hidden, [title, entry]))
      throw Error("This decision is hidden.");
    const sources = entry.sources.flatMap(({ url }) => {
      const target = t3Source(url);
      if (!target) return [];
      if (target.environment !== environment)
        throw Error("Use T3 sources from this environment.");
      return [
        {
          ...evidence(db, target, hidden),
          thread: target.thread,
          quote: target.text.trim(),
        },
      ];
    });
    if (entry.by !== "external") {
      const authored = sources.filter(
        (source) => source.by === entry.by && canonical(source.at) === entry.at,
      );
      if (!authored.length)
        throw Error(
          "Cite the T3 message by this author at the entry's source time.",
        );
      if (!authored.some((source) => source.quote === entry.text))
        throw Error("Use the verified message excerpt as the entry text.");
    }
    const proof = createHash("sha256")
      .update(JSON.stringify([environment, thread, entry, sources]))
      .digest("hex");
    return { sources, proof };
  };
}

function subject(db: Database, thread: string, hidden: string[]) {
  const row = db
    .query<{ title: string; project: string; root: string }, [string]>(
      `
    SELECT t.title AS title, p.title AS project, p.workspace_root AS root
      FROM orchestration_v2_projection_threads t
      JOIN projection_projects p ON p.project_id=t.project_id
     WHERE t.thread_id=? AND t.deleted_at IS NULL AND p.deleted_at IS NULL
       AND json_extract(t.payload_json,'$.hidden') IS NOT TRUE
       AND json_extract(t.payload_json,'$.lineage.sideChat') IS NOT TRUE
       AND json_extract(t.payload_json,'$.lineage.relationshipToParent') IS NOT 'subagent'
  `,
    )
    .get(thread);
  if (!row || !visible(hidden, [thread, row]))
    throw Error("A T3 source conversation is hidden or unavailable.");
  return row;
}

function evidence(db: Database, target: Target, hidden: string[]): Evidence {
  subject(db, target.thread, hidden);
  const row = db
    .query<Evidence, [string, string]>(
      `
    SELECT m.created_at AS at, json_array(m.updated_at, anchor.updated_at) AS stamp,
      CASE WHEN m.role='assistant' THEN 'agent'
           WHEN m.role='user' AND json_extract(m.payload_json,'$.createdBy')='user' THEN 'user' END AS by,
      CASE WHEN m.role='user' THEN m.message_id
           ELSE json_extract(r.payload_json,'$.userMessageId') END AS permitId
      FROM orchestration_v2_projection_messages m
      LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id AND r.thread_id=m.thread_id
      LEFT JOIN orchestration_v2_projection_messages anchor ON anchor.thread_id=m.thread_id
        AND anchor.message_id=json_extract(r.payload_json,'$.userMessageId')
     WHERE m.message_id=? AND m.thread_id=? AND m.streaming=0
       AND json_extract(m.payload_json,'$.hidden') IS NOT TRUE
       AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
       AND (m.role='user' OR (anchor.role='user'
         AND json_extract(anchor.payload_json,'$.createdBy')='user'
         AND json_extract(anchor.payload_json,'$.hidden') IS NOT TRUE))
  `,
    )
    .get(target.message, target.thread);
  if (!row?.by || !row.permitId)
    throw Error("A cited T3 message or its author could not be verified.");
  return row;
}

function checkQuotes(db: Database, entry: Entry, hidden: string[]) {
  for (const { url } of entry.sources) {
    const target = t3Source(url);
    if (target) checkQuote(db, target, hidden);
  }
}

function checkQuote(db: Database, target: Target, hidden: string[]) {
  const source = db
    .query<{ text: string }, [string, string]>(
      `
    SELECT json_extract(payload_json,'$.text') AS text
      FROM orchestration_v2_projection_messages
     WHERE message_id=? AND thread_id=?
  `,
    )
    .get(target.message, target.thread);
  const normalize = (text: string) => text.replace(/\s+/g, " ");
  const body = normalize(source?.text ?? "");
  const text = normalize(target.text);
  const prefix = normalize(target.prefix),
    suffix = normalize(target.suffix);
  if (
    !source?.text ||
    !visible(hidden, source.text) ||
    target.end - target.start !== text.length ||
    body.slice(target.start, target.end) !== text ||
    body.slice(Math.max(0, target.start - prefix.length), target.start) !==
      prefix ||
    body.slice(target.end, target.end + suffix.length) !== suffix
  )
    throw Error("A citation's quoted text could not be verified.");
}

function t3Source(url: string) {
  if (!url.startsWith("t3-citation://v1/")) return;
  const address = new URL(url);
  const pieces = address.pathname.slice(1).split("/");
  if (pieces.length !== 3 || address.hash || !pieces.every(Boolean))
    throw Error("Give a T3 citation to one message.");
  const [environment, thread, message] = pieces.map(decodeURIComponent);
  const expected = ["text", "start", "end", "prefix", "suffix"];
  if (
    expected.some((key) => address.searchParams.getAll(key).length !== 1) ||
    [...address.searchParams.keys()].some(
      (key) => !expected.includes(key) && key !== "comment",
    ) ||
    address.searchParams.getAll("comment").length > 1
  )
    throw Error("Give a T3 citation to one message.");
  const text = address.searchParams.get("text") ?? "";
  const start = address.searchParams.get("start") ?? "";
  const end = address.searchParams.get("end") ?? "";
  if (
    !text.trim() ||
    !/^\d{1,16}$/.test(start) ||
    !/^\d{1,16}$/.test(end) ||
    !Number.isSafeInteger(Number(end)) ||
    Number(end) <= Number(start)
  )
    throw Error("Give a T3 citation with a quoted message selection.");
  return {
    environment,
    thread,
    message,
    text,
    start: Number(start),
    end: Number(end),
    prefix: address.searchParams.get("prefix") ?? "",
    suffix: address.searchParams.get("suffix") ?? "",
  };
}
