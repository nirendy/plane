import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { statePath } from "./activity";

type Consultation = {
  source: string;
  thread: string;
  at: string;
  questionAt: string | null;
  state: "waiting" | "answered" | "unanswered";
};

export function consultations(path = statePath()) {
  if (!existsSync(path)) return [];
  const db = new Database(path, { readonly: true });
  try {
    return db
      .query<Consultation, []>(
        `
      SELECT origin.thread_id AS source, chat.thread_id AS thread, chat.created_at AS "at",
        (SELECT max(q.created_at) FROM orchestration_v2_projection_messages q
          WHERE q.run_id=origin.run_id AND q.role='user'
            AND q.created_at<=chat.created_at) AS questionAt,
        CASE WHEN latest.completed_at IS NULL THEN 'waiting'
          WHEN latest.status='completed' AND EXISTS (
            SELECT 1 FROM orchestration_v2_projection_turn_items m
            WHERE m.run_id=latest.run_id AND m.type='assistant_message'
              AND m.status='completed'
              AND coalesce(json_extract(m.payload_json,'$.phase'),'final_answer')='final_answer'
              AND json_extract(m.payload_json,'$.delivery') IS NOT 'async'
              AND length(trim(json_extract(m.payload_json,'$.text')))>0
          ) THEN 'answered' ELSE 'unanswered' END AS state
      FROM orchestration_v2_projection_threads chat
      CROSS JOIN orchestration_v2_projection_runs origin
        ON origin.requested_at<=chat.created_at
        AND (origin.completed_at IS NULL OR origin.completed_at>=chat.created_at)
      CROSS JOIN orchestration_v2_projection_turn_items launch ON launch.run_id=origin.run_id
      JOIN orchestration_v2_projection_threads parent ON parent.thread_id=origin.thread_id
      LEFT JOIN orchestration_v2_projection_runs latest ON latest.run_id=(
        SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id=chat.thread_id
        ORDER BY ordinal DESC LIMIT 1)
      WHERE chat.deleted_at IS NULL AND parent.deleted_at IS NULL
        AND chat.project_id IN (SELECT project_id FROM projection_projects
          WHERE deleted_at IS NULL AND workspace_root GLOB '*/advisers/*')
        AND json_extract(chat.payload_json,'$.createdBy')='agent'
        AND json_extract(chat.payload_json,'$.creationSource')='mcp'
        AND launch.type='dynamic_tool' AND launch.status='completed'
        AND json_extract(launch.payload_json,'$.toolName') GLOB '*t3_thread_launch'
        AND json_extract(launch.payload_json,'$.input.title') GLOB '?* asks: ?*'
        AND json_extract(launch.payload_json,'$.output.structuredContent.threadId')=chat.thread_id
      ORDER BY chat.created_at DESC`,
      )
      .all();
  } finally {
    db.close();
  }
}
