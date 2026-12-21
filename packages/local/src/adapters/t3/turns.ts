import { Database } from "bun:sqlite";
import { statePath } from "./activity";

type Turn = {
  id: string;
  role: "user" | "assistant";
  at: string;
  text: string;
};
export function readTurns(
  thread: string,
  before: string | null,
  path = statePath(),
) {
  const db = new Database(path, { readonly: true });
  try {
    const cursor = before
      ? db
          .query(
            "SELECT created_at FROM orchestration_v2_projection_messages WHERE thread_id=? AND message_id=?",
          )
          .values(thread, before)[0]
      : undefined;
    if (before && !cursor) throw Error("Turn not found in this thread");
    const rows = db
      .query<Turn, [string, string, string]>(
        `SELECT message_id id, role, created_at AS "at", substr(json_extract(payload_json,'$.text'),1,2001) AS text
 FROM orchestration_v2_projection_messages
 WHERE thread_id=? AND (created_at,message_id)<(?,?) AND streaming=0 AND role IN ('user','assistant')
 AND json_type(payload_json,'$.text')='text' AND length(trim(json_extract(payload_json,'$.text')))>0
 AND json_extract(payload_json,'$.delegatedCompletion') IS NULL AND json_extract(payload_json,'$.notification') IS NULL
 ORDER BY created_at DESC,message_id DESC LIMIT 21`,
      )
      .all(thread, String(cursor?.[0] ?? "9999"), before ?? "");
    return {
      turns: rows.slice(0, 20).map(({ text, ...row }) => ({
        ...row,
        text: text.length > 2000 ? text.slice(0, 2000) + "…" : text,
      })),
      before: rows.length > 20 ? rows[19].id : null,
    };
  } finally {
    db.close();
  }
}
