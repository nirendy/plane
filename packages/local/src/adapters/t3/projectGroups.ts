import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Session } from "@plane/domain/session";
import { visible } from "../records";
import { statePath } from "./activity";

const tagged =
  /^plane-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function inSidebar(sessions: Session[], hidden: string[]) {
  const ids = sessions.flatMap((s) =>
    s.threadId && (!s.control || s.control.mode === "open") ? [s.threadId] : [],
  );
  const groups = currentGroups(ids, hidden);
  return sessions.map((s) => {
    const sidebar = groups.get(s.threadId ?? "");
    return { ...s, group: sidebar ?? s.group, sidebar };
  });
}

function currentGroups(ids: string[], hidden: string[]) {
  const groups = new Map<string, string>();
  if (!ids.length) return groups;
  const path = statePath();
  let db: Database | undefined;
  try {
    const settings = join(dirname(path), "settings.json");
    const config = JSON.parse(readFileSync(settings, "utf8"));
    if (config.threadGroupsEnabled !== true) return groups;
    const tags =
      config.hideTaggedThreads === true
        ? (config.hiddenThreadTags ?? []).flatMap((tag: unknown) =>
            typeof tag === "string" && tag.trim() ? [tag.trim()] : [],
          )
        : [];
    db = new Database(path, { readonly: true });
    const rows = db
      .query<{ thread: string; id: string; name: string }, [string, string]>(
        `
      SELECT thread_id thread, json_extract(payload_json,'$.group.id') id,
        json_extract(payload_json,'$.group.name') name
      FROM orchestration_v2_projection_threads
      WHERE thread_id IN (SELECT value FROM json_each(?))
        AND deleted_at IS NULL AND archived_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM json_each(payload_json,'$.tags') tag
          WHERE tag.value IN (SELECT value FROM json_each(?))
        )
        AND json_extract(payload_json,'$.lineage.relationshipToParent') IS NOT 'subagent'
        AND json_extract(payload_json,'$.lineage.sideChat') IS NOT 1
        AND json_extract(payload_json,'$.lineage.workflowStep') IS NOT 1
        AND json_extract(payload_json,'$.delegatedFrom') IS NULL
        AND json_extract(payload_json,'$.workflowRun') IS NULL
    `,
      )
      .all(JSON.stringify(ids), JSON.stringify(tags));
    for (const { thread, id, name } of rows) {
      if (
        !tagged.test(id) ||
        typeof name !== "string" ||
        name.length > 80 ||
        /\p{Cc}/u.test(name) ||
        !visible(hidden, name)
      )
        continue;
      const parts = name.split(" / ").map((part) => part.trim());
      if (parts[0] !== "No project" && parts.every(Boolean))
        groups.set(thread, parts.join(" / "));
    }
  } catch {
    groups.clear();
  } finally {
    db?.close();
  }
  return groups;
}
