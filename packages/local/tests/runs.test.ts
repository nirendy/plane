import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endedSince, lastRun } from "../src/adapters/t3/runs";

test("A later automatic turn hid the user's message → keep the last one they wrote", () => {
  const dir = mkdtempSync(join(tmpdir(), "plane-runs-"));
  const path = join(dir, "t3.sqlite");
  const db = new Database(path);
  db.run(
    "CREATE TABLE orchestration_v2_projection_threads(thread_id,title,updated_at,archived_at,deleted_at)",
  );
  db.run(
    "CREATE TABLE orchestration_v2_projection_runs(run_id,thread_id,ordinal,status,requested_at,completed_at,payload_json)",
  );
  db.run(
    "CREATE TABLE orchestration_v2_projection_messages(message_id,thread_id,role,created_at,payload_json)",
  );
  db.run(
    "INSERT INTO orchestration_v2_projection_threads VALUES(?,?,?,NULL,NULL)",
    ["demo", "Demo", "2026-01-05"],
  );
  let n = 0;
  function turn(message: object) {
    const id = `m${++n}`;
    db.run(
      "INSERT INTO orchestration_v2_projection_runs VALUES(?,?,?,?,?,?,?)",
      [
        `r${n}`,
        "demo",
        n,
        "completed",
        `2026-01-0${n}`,
        `2026-01-0${n}T01`,
        JSON.stringify({ userMessageId: id }),
      ],
    );
    db.run(
      "INSERT INTO orchestration_v2_projection_messages VALUES(?,?,?,?,?)",
      [id, "demo", "user", `2026-01-0${n}`, JSON.stringify(message)],
    );
    return lastRun("demo", path);
  }
  try {
    expect(turn({ createdBy: "user", text: "Which one?" })).toEqual({
      status: "completed",
      end: "2026-01-01T01",
      heard: "2026-01-01",
    });
    for (const automatic of [
      { createdBy: "agent", text: "Plane check" },
      { createdBy: "user", text: " /compact" },
      { createdBy: "user", text: "Daily", scheduledTaskId: "t" },
    ])
      expect(turn(automatic)?.heard).toBe("2026-01-01");
    expect(turn({ createdBy: "user", text: "Next" })?.heard).toBe("2026-01-05");
    expect(endedSince("2026-01-05", path)).toEqual([
      { thread: "demo", end: "2026-01-05T01" },
    ]);
    expect(endedSince("2026-01-06", path)).toEqual([]);
    expect(lastRun("missing", path)).toBeNull();
  } finally {
    db.close();
    rmSync(dir, { recursive: true });
  }
});
