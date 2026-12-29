import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chatWork } from "../src/adapters/t3/work";

test("A skill that was moved, searched or failed to open counted as used, and a page of a private project was copied → keep only what was opened or started, and nothing of a hidden project", () => {
  const dir = mkdtempSync(join(tmpdir(), "plane-work-"));
  const path = join(dir, "t3.sqlite");
  const db = new Database(path);
  db.run(
    "CREATE TABLE orchestration_v2_projection_threads(thread_id,title,created_at,payload_json)",
  );
  db.run(
    "CREATE TABLE orchestration_v2_projection_messages(thread_id,role,created_at,payload_json)",
  );
  db.run(
    "CREATE TABLE orchestration_v2_projection_subagents(thread_id,child_thread_id,started_at,updated_at,payload_json)",
  );
  db.run(
    "CREATE TABLE orchestration_v2_projection_turn_items(thread_id,type,status,updated_at,payload_json)",
  );
  db.run(
    "INSERT INTO orchestration_v2_projection_threads VALUES('demo','Demo','2026-01-01','{}')",
  );
  const item = (type: string, payload: object) =>
    db.run(
      "INSERT INTO orchestration_v2_projection_turn_items VALUES('demo',?,'completed','2026-01-02',?)",
      [type, JSON.stringify(payload)],
    );
  for (const input of [
    "mv skills/moved/SKILL.md old/",
    "sed -i s/a/b/ skills/edited/SKILL.md",
    "for s in a b; do cat skills/$s/SKILL.md; done",
    "cat secret-garden/skills/private/SKILL.md",
    "cd secret-garden; echo 'import \"library/hose\"' > a.ts",
    'import "library/secret-garden"',
    "ls | grep x; rg hose skills/searched/SKILL.md",
    "cd /demo && timeout 9 cat skills/opened/SKILL.md",
  ])
    item("command_execution", { input });
  item("command_execution", { input: "cat no/failed/SKILL.md", exitCode: 1 });
  item("dynamic_tool", { toolName: "Skill", input: { skill: "started" } });
  try {
    const rules = {
      owners: [],
      hidden: ["secret-garden"],
      projects: {},
      shared: [],
      forges: {},
      issues: [],
      offers: [],
      mayRead: "",
      uses: [
        {
          kind: "pattern" as const,
          how: "used" as const,
          in: "code" as const,
          find: 'import "library/(?<name>[^"]+)',
        },
      ],
    };
    const found = chatWork("demo", rules, path)?.uses ?? [];
    expect(found.map(({ name, how }) => [name, how])).toEqual([
      ["hose", "used"],
      ["opened", "read"],
      ["started", "used"],
    ]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true });
  }
});
