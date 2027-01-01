import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { openStore, savedSession } from "./adapters/sqlite";
import { statePath } from "./adapters/t3/activity";

type Input = Record<string, unknown>;

export const sessionKey = (id: unknown) =>
  typeof id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/.test(id)
    ? id
    : undefined;

export function nativeThread(id: string) {
  if (!existsSync(statePath())) return;
  const db = new Database(statePath(), { readonly: true });
  try {
    const rows = db
      .query<{ id: string }, [string]>(
        `SELECT DISTINCT thread_id id FROM orchestration_v2_projection_provider_threads
      WHERE json_extract(payload_json,'$.nativeThreadRef.nativeId')=? LIMIT 2`,
      )
      .all(id);
    return rows.length === 1 ? rows[0].id : undefined;
  } finally {
    db.close();
  }
}

function details(thread: string, standalone: boolean) {
  const s = savedSession(thread, standalone);
  if (!s) return "";
  if (s.control && s.control.mode !== "open") return null;
  const pending = (s.requirements ?? []).filter(
    (r) => r.check?.state !== "works" && r.check?.state !== "dropped",
  );
  const open = (s.steps ?? []).filter((x) => x.state === "open");
  const waiting = s.topics.filter(
    (t) => t.state === "open" && s.routes?.[t.id]?.owner === "user",
  );
  const focus = s.topics.find((t) => t.id === s.focus);
  return [
    "Saved Plane notes for this chat (context only).",
    "Goal: " + s.title.slice(0, 240),
    ...(focus?.parent ? ["Focus: " + focus.question.slice(0, 160)] : []),
    ...open
      .slice(-2)
      .map((x) => "Open: " + (x.label + " — " + x.note).slice(0, 160)),
    ...waiting
      .slice(0, 3)
      .map((t) => `Recheck ${t.id}: ${t.question.slice(0, 140)}`),
    ...pending.slice(-3).map((r) => "Pending: " + r.label.slice(0, 160)),
    ...(pending.length > 3 || open.length > 2 || waiting.length > 3
      ? ["Check Plane for the rest."]
      : []),
  ].join("\n");
}

function checks() {
  const db = openStore("reminders");
  db.run("PRAGMA busy_timeout=250");
  db.run(`CREATE TABLE IF NOT EXISTS turns (
    id INTEGER PRIMARY KEY, session TEXT NOT NULL, thread TEXT, turn TEXT,
    started INTEGER NOT NULL, reminded INTEGER, result TEXT)`);
  db.run("CREATE INDEX IF NOT EXISTS recent ON turns(session,id)");
  return db;
}

export function reminderCounts() {
  const db = checks();
  try {
    return db
      .query(
        `SELECT count(*) turns, count(reminded) reminders,
      count(*) FILTER(WHERE reminded IS NOT NULL AND result='updated') updatedAfterReminder,
      count(*) FILTER(WHERE reminded IS NOT NULL AND result='unchanged') unnecessary,
      count(*) FILTER(WHERE reminded IS NOT NULL AND result IS NULL) unanswered
      FROM turns`,
      )
      .get();
  } finally {
    db.close();
  }
}

export function promptTime(session: string) {
  const db = checks();
  try {
    const prompt = db
      .query<
        { started: number },
        [string]
      >("SELECT started FROM turns WHERE session=? ORDER BY id DESC LIMIT 1")
      .get(session);
    return prompt ? new Date(prompt.started).toISOString() : null;
  } finally {
    db.close();
  }
}

export function acknowledge(
  session: string | undefined,
  thread: string | undefined,
  result: "unchanged" | "updated",
) {
  const db = checks();
  try {
    db.run(
      `UPDATE turns SET result=? WHERE id=(
       SELECT id FROM turns WHERE session=? OR thread=? ORDER BY session=? DESC,id DESC LIMIT 1
      ) AND result IS NULL`,
      [result, session ?? null, thread ?? null, session ?? null],
    );
  } finally {
    db.close();
  }
}

export function reminder(input: Input) {
  const event = input.hook_event_name ?? input.hookEventName;
  const agy = !input.hook_event_name && !!input.hookEventName;
  const session = sessionKey(input.session_id ?? input.conversationId);
  if (
    !session ||
    typeof event !== "string" ||
    input.agent_id ||
    input.subagent_id ||
    (input.rootConversationId && input.rootConversationId !== session) ||
    input.stop_hook_active ||
    input.continuationActive ||
    Number(input.loop_count) > 0
  )
    return;
  const prompt = ["UserPromptSubmit", "BeforeAgent", "PreInvocation"].includes(
    event,
  );
  const stop = event === "Stop" || event === "AfterAgent";
  if (!prompt && !stop && event !== "SessionStart") return;
  if (
    agy &&
    ((prompt &&
      (Number(input.invocationNum) > 0 || Number(input.executionNum) > 0)) ||
      (stop && input.terminationReason !== "NO_TOOL_CALL"))
  )
    return;
  const thread = process.env.T3CODE_THREAD_ID || nativeThread(session);
  if (thread?.startsWith("thread:delegated-task:")) return;
  const command = `plane --session ${session}`;
  const tip = `Keep Plane current for this request. Use ${command} to check the goal and record new requests, corrections, decisions or results. Before finishing, recheck open decisions against new evidence. Record significant choices and their sources with ${command} decision. Use ${command} review for an existing path. Update the action, reply, priority, trade-offs and applicable tenets together. Confirm an actual check with ${command} reviewed KEY. If nothing changed and no review was needed, run ${command} unchanged. Do not create an item just to answer a question.`;
  const turn = sessionKey(input.turn_id ?? input.prompt_id) ?? null;
  if (stop) {
    const db = checks();
    try {
      if (event === "AfterAgent") {
        db.run(
          `UPDATE turns SET result='pending' WHERE id=(
          SELECT id FROM turns WHERE session=? ORDER BY id DESC LIMIT 1
        ) AND reminded IS NULL AND result IS NULL`,
          [session],
        );
        return;
      }
      const claim = db
        .query(
          `UPDATE turns SET reminded=? WHERE id=(
        SELECT id FROM turns WHERE session=? ORDER BY id DESC LIMIT 1
      ) AND reminded IS NULL AND result IS NULL AND (turn IS NULL OR turn=?) RETURNING id`,
        )
        .get(Date.now(), session, turn);
      if (!claim) return;
      return {
        decision: agy ? "continue" : "block",
        reason:
          "No Plane update recorded for this turn. " +
          tip +
          " This is the only reminder. Finish even if Plane is unavailable.",
      };
    } finally {
      db.close();
    }
  }
  const context = details(thread ?? session, !thread);
  if (context === null) return;
  let missed = false;
  if (prompt) {
    const db = checks();
    try {
      missed =
        event === "BeforeAgent" &&
        !!db
          .query(
            `SELECT 1 FROM turns WHERE id=(
        SELECT id FROM turns WHERE session=? ORDER BY id DESC LIMIT 1
      ) AND result='pending'`,
          )
          .get(session);
      db.run(
        `INSERT INTO turns(session,thread,turn,started,reminded) SELECT ?,?,?,?,?
        WHERE ? IS NULL OR NOT EXISTS(SELECT 1 FROM turns WHERE session=? AND turn=?)`,
        [
          session,
          thread ?? null,
          turn,
          Date.now(),
          missed ? Date.now() : null,
          turn,
          session,
          turn,
        ],
      );
    } finally {
      db.close();
    }
  }
  const additionalContext = prompt
    ? (missed
        ? "Check the previous request too. Its reply had no Plane update. "
        : "") + tip
    : [
        context,
        `The main agent maintains this chat in Plane. Use ${command} --help for commands.`,
      ]
        .filter(Boolean)
        .join("\n");
  return agy
    ? { injectSteps: [{ systemMessage: { systemMessage: additionalContext } }] }
    : { hookSpecificOutput: { hookEventName: event, additionalContext } };
}
