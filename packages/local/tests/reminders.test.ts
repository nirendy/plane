import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acknowledge, reminder, reminderCounts } from "../src/reminders";

test("One session silenced another in the same chat → check each turn once and accept no change", () => {
  const home = mkdtempSync(join(tmpdir(), "plane-turn-"));
  const before = {
    PLANE_HOME: process.env.PLANE_HOME,
    T3CODE_THREAD_ID: process.env.T3CODE_THREAD_ID,
  };
  process.env.PLANE_HOME = home;
  process.env.T3CODE_THREAD_ID = "demo";
  try {
    const event = (
      session_id: string,
      hook_event_name: string,
      turn_id = "first",
    ) => reminder({ session_id, hook_event_name, turn_id, agent_type: "main" });
    event("a", "UserPromptSubmit");
    event("b", "UserPromptSubmit");
    acknowledge("a", "demo", "unchanged");
    expect(event("a", "Stop")).toBeUndefined();
    expect(event("b", "Stop", "stale")).toBeUndefined();
    expect(event("b", "Stop")?.decision).toBe("block");
    event("b", "UserPromptSubmit");
    expect(event("b", "Stop")).toBeUndefined();
    acknowledge("b", "demo", "updated");
    expect(reminderCounts()).toMatchObject({
      turns: 2,
      reminders: 1,
      updatedAfterReminder: 1,
    });
    event("c", "BeforeAgent");
    expect(event("c", "AfterAgent")).toBeUndefined();
    expect(
      event("c", "BeforeAgent", "second")?.hookSpecificOutput
        ?.additionalContext,
    ).toContain("previous request");
    expect(event("c", "AfterAgent", "second")).toBeUndefined();
    expect(
      event("c", "BeforeAgent", "third")?.hookSpecificOutput?.additionalContext,
    ).not.toContain("previous request");
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(home, { force: true, recursive: true });
  }
});
