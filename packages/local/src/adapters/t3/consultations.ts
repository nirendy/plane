import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { statePath } from "./activity";

type AnswerState = "waiting" | "answered" | "unanswered";

type Consultation = {
  source: string;
  thread: string;
  at: string;
  questionAt: string | null;
  questionMessageId: string | null;
  exchangeAt: string | null;
  exchangeMessageId: string | null;
  progress: AnswerState | "queued" | "running";
};

export function consultations(path = statePath()) {
  if (!existsSync(path)) return [];
  const db = new Database(path, { readonly: true });
  try {
    return db
      .query<Consultation, []>(
        `
      SELECT origin.thread_id AS source, chat.thread_id AS thread, chat.created_at AS "at",
        question.created_at AS questionAt, question.message_id AS questionMessageId,
        exchange.created_at AS exchangeAt, exchange.message_id AS exchangeMessageId,
        CASE WHEN latest.status='queued' THEN 'queued'
          WHEN latest.status IN ('preparing','starting','running') THEN 'running'
          WHEN latest.completed_at IS NULL THEN 'waiting'
          WHEN latest.status='completed' AND EXISTS (
            SELECT 1 FROM orchestration_v2_projection_turn_items m
            WHERE m.run_id=latest.run_id AND m.type='assistant_message'
              AND m.status='completed'
              AND coalesce(json_extract(m.payload_json,'$.phase'),'final_answer')='final_answer'
              AND json_extract(m.payload_json,'$.delivery') IS NOT 'async'
              AND length(trim(json_extract(m.payload_json,'$.text')))>0
          ) THEN 'answered' ELSE 'unanswered' END AS progress
      FROM orchestration_v2_projection_threads chat
      JOIN orchestration_v2_projection_turn_items launch ON launch.rowid=(
        SELECT tool.rowid
        FROM orchestration_v2_projection_runs r
        CROSS JOIN orchestration_v2_projection_turn_items tool
          INDEXED BY orchestration_v2_projection_turn_items_run_ordinal_idx
          ON tool.run_id=r.run_id
        JOIN orchestration_v2_projection_threads parent ON parent.thread_id=r.thread_id
        WHERE r.requested_at<=chat.created_at
          AND (r.completed_at IS NULL OR r.completed_at>=chat.created_at)
          AND r.status<>'rolled_back' AND parent.deleted_at IS NULL
          AND tool.type='dynamic_tool' AND tool.status='completed'
          AND json_extract(tool.payload_json,'$.toolName') GLOB '*t3_thread_launch'
          AND json_extract(tool.payload_json,'$.input.title') GLOB '?* asks: ?*'
          AND coalesce(json_type(tool.payload_json,'$.output.isError'),'false')='false'
          AND CASE
            WHEN json_type(tool.payload_json,'$.output.structuredContent') IS NULL
              THEN tool.payload_json->'$.output.threadId'
            WHEN json_type(tool.payload_json,'$.output.threadId') IS NULL
              THEN tool.payload_json->'$.output.structuredContent.threadId'
          END=json_quote(chat.thread_id)
        ORDER BY coalesce(json_extract(tool.payload_json,'$.startedAt'),r.requested_at),
          tool.rowid LIMIT 1)
      JOIN orchestration_v2_projection_runs origin ON origin.run_id=launch.run_id
      LEFT JOIN orchestration_v2_projection_messages question
        ON question.thread_id=origin.thread_id AND question.role='user'
        AND question.message_id NOT GLOB 'async-answer:*' AND question.message_id=coalesce(
        (SELECT q.message_id FROM orchestration_v2_projection_messages q
          WHERE q.thread_id=origin.thread_id AND q.run_id=origin.run_id AND q.role='user'
            AND q.created_at<=min(chat.created_at,json_extract(launch.payload_json,'$.startedAt'))
            AND q.message_id NOT GLOB 'async-answer:*'
          ORDER BY q.created_at DESC, q.rowid DESC LIMIT 1),
        json_extract(origin.payload_json,'$.userMessageId'))
      LEFT JOIN orchestration_v2_projection_runs latest ON latest.run_id=(
        SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id=chat.thread_id
        AND status<>'rolled_back'
        AND (status<>'cancelled' OR json_extract(payload_json,'$.startedAt') IS NOT NULL)
        ORDER BY ordinal DESC LIMIT 1)
      LEFT JOIN orchestration_v2_projection_messages exchange ON exchange.message_id=(
        SELECT prompt.message_id FROM orchestration_v2_projection_runs r
        JOIN orchestration_v2_projection_messages prompt ON prompt.message_id=coalesce(
          (SELECT q.message_id FROM orchestration_v2_projection_messages q
            WHERE q.thread_id=chat.thread_id AND q.run_id=r.run_id AND q.role='user'
              AND q.message_id NOT GLOB 'async-answer:*'
            ORDER BY q.created_at DESC, q.rowid DESC LIMIT 1),
          json_extract(r.payload_json,'$.userMessageId'))
        WHERE r.thread_id=chat.thread_id AND prompt.thread_id=chat.thread_id
          AND prompt.role='user' AND prompt.message_id NOT GLOB 'async-answer:*'
          AND r.status NOT IN ('queued','preparing','starting','rolled_back')
          AND (r.status<>'cancelled' OR json_extract(r.payload_json,'$.startedAt') IS NOT NULL)
        ORDER BY r.ordinal DESC LIMIT 1)
      WHERE chat.deleted_at IS NULL
        AND chat.project_id IN (SELECT project_id FROM projection_projects
          WHERE deleted_at IS NULL AND workspace_root GLOB '*/advisers/*')
        AND json_extract(chat.payload_json,'$.createdBy')='agent'
        AND json_extract(chat.payload_json,'$.creationSource')='mcp'
      ORDER BY chat.created_at DESC`,
      )
      .all()
      .map((link) => {
        const { progress } = link;
        const state: AnswerState =
          progress === "queued" || progress === "running"
            ? "waiting"
            : progress;
        return { ...link, state };
      });
  } finally {
    db.close();
  }
}
