import { Database } from "bun:sqlite";
import { statePath } from "./activity";

type Origin = { project: string; model: string | null; agent: string | null };
type Answer = Omit<Origin, "project"> & { message: string; turn: string };

export function ratingTargets(
  thread: string,
  turns: string[],
  messages: string[],
) {
  const targets = new Map<string | undefined, Origin & { turn?: string }>();
  if (!turns.length) return targets;
  const db = new Database(statePath(), { readonly: true });
  try {
    const chat = db
      .query<Origin, [string]>(
        `SELECT t.project_id project,
      json_extract(t.payload_json,'$.modelSelection.model') model,
      coalesce(t.provider_instance_id,json_extract(t.payload_json,'$.modelSelection.instanceId')) agent
      FROM orchestration_v2_projection_threads t
      WHERE t.thread_id=? AND t.archived_at IS NULL AND t.deleted_at IS NULL`,
      )
      .get(thread);
    if (!chat) return targets;
    targets.set(undefined, chat);
    if (!messages.length) return targets;
    const answers = db
      .query<Answer, [string, string, string]>(
        `SELECT m.message_id message, u.message_id turn,
      json_extract(r.payload_json,'$.modelSelection.model') model,
      coalesce(r.provider_instance_id,json_extract(r.payload_json,'$.modelSelection.instanceId')) agent
      FROM orchestration_v2_projection_messages m
      JOIN orchestration_v2_projection_threads t ON t.thread_id=m.thread_id
      JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id AND r.thread_id=m.thread_id
      JOIN orchestration_v2_projection_messages u ON u.thread_id=m.thread_id AND u.run_id=r.run_id
        AND u.message_id=json_extract(r.payload_json,'$.userMessageId') AND u.role='user'
      JOIN orchestration_v2_projection_turn_items i ON i.turn_item_id=(
        SELECT turn_item_id FROM orchestration_v2_projection_turn_items
        WHERE thread_id=m.thread_id AND run_id=r.run_id AND type='assistant_message'
          AND json_extract(payload_json,'$.delivery') IS NULL
        ORDER BY ordinal DESC LIMIT 1)
      WHERE m.thread_id=? AND m.message_id IN (SELECT value FROM json_each(?))
        AND u.message_id IN (SELECT value FROM json_each(?))
        AND coalesce(json_extract(r.payload_json,'$.sourceThreadId'),m.thread_id)=m.thread_id
        AND coalesce(json_extract(u.payload_json,'$.sourceThreadId'),m.thread_id)=m.thread_id
        AND r.status='completed' AND r.completed_at IS NOT NULL
        AND m.created_at>=t.created_at AND u.created_at>=t.created_at
        AND m.role='assistant' AND m.streaming=0
        AND i.status='completed' AND json_extract(i.payload_json,'$.streaming')=0
        AND json_extract(i.payload_json,'$.messageId')=m.message_id
        AND coalesce(json_extract(i.payload_json,'$.phase'),'final_answer')='final_answer'
        AND coalesce(json_extract(i.payload_json,'$.sourceThreadId'),m.thread_id)=m.thread_id
        AND coalesce(json_extract(m.payload_json,'$.sourceThreadId'),m.thread_id)=m.thread_id`,
      )
      .all(thread, JSON.stringify(messages), JSON.stringify(turns));
    for (const { message, ...answer } of answers)
      targets.set(message, { project: chat.project, ...answer });
    return targets;
  } finally {
    db.close();
  }
}
