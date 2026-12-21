import { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { existsSync, readFileSync } from "node:fs";

export const statePath = () =>
  `${process.env.T3CODE_HOME || homedir() + "/.t3"}/userdata/statev2.sqlite`;
export function activity(ids: string[], path = statePath()) {
  if (!ids.length || !existsSync(path)) return null;
  let db: Database | undefined;
  try {
    db = new Database(path, { readonly: true });
    let environment = "";
    try {
      environment = readFileSync(
        join(dirname(path), "environment-id"),
        "utf8",
      ).trim();
    } catch {}
    const rows = db
      .query<import("@plane/application/ports").ThreadActivity, [string]>(
        `WITH roots(id) AS (SELECT value FROM json_each(?))
      SELECT t.thread_id id,t.title title,json_extract(t.payload_json,'$.lineage.parentThreadId') parent,
      json_extract(t.payload_json,'$.lineage.relationshipToParent') kind,
      (SELECT status FROM orchestration_v2_projection_runs WHERE thread_id=t.thread_id ORDER BY ordinal DESC LIMIT 1) status
      FROM orchestration_v2_projection_threads t WHERE deleted_at IS NULL AND archived_at IS NULL AND
      (t.thread_id IN roots OR json_extract(t.payload_json,'$.lineage.rootThreadId') IN roots)
      ORDER BY updated_at DESC`,
      )
      .all(JSON.stringify(ids));
    return rows.map((row) =>
      /^[a-f0-9-]{36}$/i.test(environment) && /^[a-z0-9_:%.-]+$/i.test(row.id)
        ? { ...row, link: `t3-thread://v2/${environment}/${row.id}` }
        : row,
    );
  } catch {
    return null;
  } finally {
    db?.close();
  }
}
