import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  endedSince,
  everythingSaid,
  lastHeard,
  saidAfter,
} from "../src/adapters/t3/runs";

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
        `2026-01-${String(n).padStart(2, "0")}`,
        `2026-01-${String(n).padStart(2, "0")}T01`,
        JSON.stringify({ userMessageId: id }),
      ],
    );
    db.run(
      "INSERT INTO orchestration_v2_projection_messages VALUES(?,?,?,?,?)",
      [
        id,
        "demo",
        "user",
        `2026-01-${String(n).padStart(2, "0")}`,
        JSON.stringify(message),
      ],
    );
    return lastHeard({ thread: "demo", until: "2026-02" }, path);
  }
  try {
    expect(turn({ createdBy: "user", text: "Which one?" })).toBe("2026-01-01");
    for (const automatic of [
      { createdBy: "agent", text: "Plane check" },
      { createdBy: "user", text: " /compact" },
      { createdBy: "user", text: "Daily", scheduledTaskId: "t" },
    ])
      expect(turn(automatic)).toBe("2026-01-01");
    expect(turn({ createdBy: "user", text: "Next" })).toBe("2026-01-05");
    expect(endedSince("2026-01-05", path)).toEqual([
      { thread: "demo", until: "2026-01-05T01" },
    ]);
    const ticket = {
      question: "Day:\nWhich?",
      request: "Pick a day.",
      reply: "Friday.",
      judgment: "essential",
    };
    const reply = (kind: string) =>
      `My reply on the map, about “${ticket.question}”:\n\n> ${ticket.request}\n\nTicket feedback: ${kind}; judgment: essential\nFriday.`;
    const heard = (request = ticket.request) =>
      lastHeard(
        { thread: "demo", until: "2026-02", ticket: { ...ticket, request } },
        path,
      );
    turn({ createdBy: "user", text: reply("disagree") });
    turn({ createdBy: "user", text: reply("bad-question") });
    turn({ createdBy: "agent", text: reply("agree") });
    expect(heard()).toBeNull();
    turn({ createdBy: "user", text: reply("agree") });
    expect(heard()).toBe("2026-01-09");
    expect(heard("Pick a second day.")).toBeNull();
    turn({ createdBy: "user", text: reply("disagree") });
    expect(heard()).toBeNull();
    turn({ createdBy: "user", text: reply("agree") });
    expect(heard()).toBe("2026-01-11");
    turn({ createdBy: "user", text: reply("bad-question") });
    expect(heard()).toBeNull();
  } finally {
    db.close();
    rmSync(dir, { recursive: true });
  }
});

test("A long quoted reply hid the user's correction → read the comment before shortening the turn", () => {
  const dir = mkdtempSync(join(tmpdir(), "plane-reply-"));
  const path = join(dir, "t3.sqlite");
  const db = new Database(path);
  try {
    db.run(
      "CREATE TABLE orchestration_v2_projection_messages(message_id,thread_id,run_id,role,created_at,payload_json)",
    );
    const quote = (comment: string) =>
      `[Assistant quote](t3-citation://v1/env/thread/msg?text=Try+${"x".repeat(4000)}&comment=${comment})`;
    const text = `${quote("").repeat(2)}${quote("Keep+it%3F")} ${quote("Remove+it")}${quote("").repeat(2)} Check both.`;
    db.run(
      "INSERT INTO orchestration_v2_projection_messages VALUES('m','demo','r','user','1',?)",
      [JSON.stringify({ createdBy: "user", text })],
    );
    const turn = { thread: "demo", until: "2" };
    for (const read of [
      everythingSaid(turn, path),
      saidAfter(turn, "", path),
    ]) {
      expect(read[0].text).toContain("Keep it?");
      expect(read[0].text).toContain("Remove it");
      expect(read[0].text).toContain("Check both.");
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true });
  }
});
