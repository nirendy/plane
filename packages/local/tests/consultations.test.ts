import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consultations } from "../src/adapters/t3/consultations";

test("Archived consultations lost their question and exchange links → keep the first launch and latest visible prompt", () => {
  const dir = mkdtempSync(join(tmpdir(), "plane-consultations-"));
  const path = join(dir, "t3.sqlite");
  const db = new Database(path);
  try {
    db.exec(`
      CREATE TABLE projection_projects(project_id, workspace_root, deleted_at);
      CREATE TABLE orchestration_v2_projection_threads(
        thread_id, project_id, created_at, archived_at, deleted_at, payload_json
      );
      CREATE TABLE orchestration_v2_projection_runs(
        run_id, thread_id, ordinal, status, requested_at, completed_at, payload_json
      );
      CREATE TABLE orchestration_v2_projection_messages(
        message_id, thread_id, run_id, role, created_at
      );
      CREATE TABLE orchestration_v2_projection_turn_items(run_id, type, status, payload_json);
      CREATE INDEX orchestration_v2_projection_turn_items_run_ordinal_idx
        ON orchestration_v2_projection_turn_items(run_id);
      INSERT INTO projection_projects VALUES ('reviewer', '/work/advisers/reviewer', NULL);
      INSERT INTO orchestration_v2_projection_threads VALUES
        ('parent', 'planning', '2026-01-01', NULL, NULL, '{}'),
        ('consult', 'reviewer', '2026-01-03', '2026-01-06', NULL,
         '{"createdBy":"agent","creationSource":"mcp"}');
      INSERT INTO orchestration_v2_projection_runs VALUES
        ('origin', 'parent', 1, 'completed', '2026-01-01', '2026-01-04',
         '{"userMessageId":"first-question"}'),
        ('first', 'consult', 1, 'completed', '2026-01-03', '2026-01-05', '{}');
      INSERT INTO orchestration_v2_projection_messages VALUES
        ('first-question', 'parent', 'origin', 'user', '2026-01-02'),
        ('actual-question', 'parent', 'origin', 'user', '2026-01-02'),
        ('later-parent-input', 'parent', 'origin', 'user', '2026-01-02T02:00:00Z'),
        ('consultation-prompt', 'consult', 'first', 'user', '2026-01-03');
      INSERT INTO orchestration_v2_projection_turn_items VALUES
        ('origin', 'dynamic_tool', 'completed',
          '{"toolName":"mcp__t3_code__t3_thread_launch","startedAt":"2026-01-02T01:00:00Z",
          "input":{"title":"Planner asks: Which option?"},
          "output":{"structuredContent":{"threadId":"consult"}}}'),
        ('first', 'assistant_message', 'completed', '{"text":"Option A"}');
    `);
    expect(consultations(path)).toEqual([
      {
        source: "parent",
        thread: "consult",
        at: "2026-01-03",
        questionAt: "2026-01-02",
        questionMessageId: "actual-question",
        exchangeAt: "2026-01-03",
        exchangeMessageId: "consultation-prompt",
        progress: "answered",
        state: "answered",
      },
    ]);

    db.run(`UPDATE orchestration_v2_projection_turn_items
      SET payload_json=json_remove(payload_json,'$.startedAt') WHERE run_id='origin'`);
    expect(consultations(path)).toMatchObject([
      { questionMessageId: "first-question" },
    ]);
    db.run(`UPDATE orchestration_v2_projection_turn_items
      SET payload_json=json_set(payload_json,'$.startedAt','2026-01-02T01:00:00Z') WHERE run_id='origin'`);

    const recordLaunchOutput = (output: unknown) =>
      db.run(
        `UPDATE orchestration_v2_projection_turn_items
         SET payload_json=json_set(payload_json,'$.output',json(?)) WHERE run_id='origin'`,
        [JSON.stringify(output)],
      );
    for (const output of [
      { isError: true, threadId: "consult" },
      { threadId: "consult", structuredContent: { threadId: "other" } },
      '{ "threadId": "consult" }',
    ]) {
      recordLaunchOutput(output);
      expect(consultations(path)).toEqual([]);
    }
    recordLaunchOutput({ threadId: "consult" });
    db.exec(`
      INSERT INTO orchestration_v2_projection_turn_items
        SELECT run_id, type, status, json_set(payload_json,'$.startedAt','2026-01-02T03:00:00Z')
        FROM orchestration_v2_projection_turn_items WHERE run_id='origin';
    `);
    expect(consultations(path)).toMatchObject([
      { questionMessageId: "actual-question" },
    ]);

    const expectFollowUp = (progress: string, exchangeMessageId: string) =>
      expect(consultations(path)).toMatchObject([
        {
          source: "parent",
          thread: "consult",
          questionMessageId: "actual-question",
          exchangeMessageId,
          progress,
          state: "waiting",
        },
      ]);
    db.exec(`
      UPDATE orchestration_v2_projection_threads SET archived_at=NULL WHERE thread_id='consult';
      INSERT INTO orchestration_v2_projection_runs VALUES
        ('follow-up', 'consult', 2, 'queued', '2026-01-07', NULL, '{}');
    `);
    expectFollowUp("queued", "consultation-prompt");
    db.run(
      "UPDATE orchestration_v2_projection_runs SET status='running' WHERE run_id='follow-up'",
    );
    expectFollowUp("running", "consultation-prompt");
    db.exec(`
      INSERT INTO orchestration_v2_projection_messages VALUES
        ('follow-up-prompt', 'consult', 'follow-up', 'user', '2026-01-07');
    `);
    expectFollowUp("running", "follow-up-prompt");
    db.exec(`
      UPDATE orchestration_v2_projection_runs SET status='waiting' WHERE run_id='follow-up';
      INSERT INTO orchestration_v2_projection_messages VALUES
        ('redirect', 'consult', 'follow-up', 'user', '2026-01-08');
    `);
    expectFollowUp("waiting", "redirect");
    db.run(
      "UPDATE orchestration_v2_projection_runs SET status='rolled_back' WHERE run_id='follow-up'",
    );
    expect(consultations(path)).toMatchObject([
      { exchangeMessageId: "consultation-prompt", progress: "answered" },
    ]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true });
  }
});
