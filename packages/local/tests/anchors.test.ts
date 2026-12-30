import { expect, test, setSystemTime } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "../src/server";
import { anchors } from "../src/adapters/t3/anchors";

test("Local commands shifted prompt numbers → match the detour and return by saved position", async () => {
  const dir = mkdtempSync(join(tmpdir(), "plane-anchors-"));
  const path = join(dir, "t3.sqlite"),
    t3 = new Database(path);
  t3.run(
    "CREATE TABLE orchestration_v2_projection_runs(run_id,thread_id,ordinal,requested_at,completed_at,provider_instance_id,payload_json)",
  );
  t3.run(
    "CREATE TABLE orchestration_v2_projection_run_attempts(attempt_id,run_id,thread_id,payload_json)",
  );
  t3.run(
    "CREATE TABLE orchestration_v2_projection_messages(message_id,thread_id,role,payload_json)",
  );
  mkdirSync(join(dir, "fh"));
  const items: object[] = [],
    messages: object[] = [];
  let ordinal = 0;
  function turn(text: string, local = false) {
    setSystemTime(Date.now() + 1000);
    const at = new Date(),
      id = `run-${++ordinal}`;
    t3.run(
      "INSERT INTO orchestration_v2_projection_runs VALUES(?,?,?,?,?,?,?)",
      [
        id,
        "demo",
        ordinal,
        at.toISOString(),
        at.toISOString(),
        "freehand",
        JSON.stringify({ userMessageId: id }),
      ],
    );
    t3.run(
      "INSERT INTO orchestration_v2_projection_run_attempts VALUES(?,?,?,?)",
      [id, id, "demo", JSON.stringify({ nativeThreadId: "fh" })],
    );
    t3.run("INSERT INTO orchestration_v2_projection_messages VALUES(?,?,?,?)", [
      id,
      "demo",
      "user",
      JSON.stringify({ text }),
    ]);
    if (local) return;
    messages.push({ time: at.getTime() / 1000, items: items.length });
    items.push(
      {
        role: "user",
        content: [{ text: `<user_request>${text}</user_request>` }],
      },
      { role: "assistant", content: "Answer" },
    );
    writeFileSync(join(dir, "fh/messages.json"), JSON.stringify(messages));
    writeFileSync(join(dir, "fh/transcript.json"), JSON.stringify({ items }));
  }
  let signals = 0;
  const bridge = {
    threads: async () => [{ id: "demo", title: "Train trip" }],
    signal: async () => {
      signals++;
      return "queued";
    },
    ask: async () => {
      throw Error("unexpected model call");
    },
  };
  const db = new Database(":memory:");
  const { server, close } = serve({
    port: 0,
    db,
    bridge,
    readActivity: () => [],
    resolveAnchors: (id, changes) => anchors(id, changes, path, dir),
  });
  const url = server.url + "api/";
  type MapState = { id: string; revision: number; focus: string };
  let state!: MapState;
  async function edit(action: object) {
    setSystemTime(Date.now() + 1000);
    const reply = await fetch(url + "action", {
      method: "POST",
      headers: {
        "X-Plane": "1",
        origin: server.url.origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sessionId: state?.id,
        revision: state?.revision,
        action,
      }),
    });
    state = (await reply.json()) as MapState;
    expect(reply.status).toBe(200);
  }
  const read = async () =>
    (await fetch(url + "anchors?session=" + state.id)).json() as Promise<{
      runs: { topic: string | null; status: string; item?: number }[];
    }>;
  try {
    await edit({
      type: "create",
      title: "Train trip",
      group: "Demo",
      threadId: "demo",
    });
    turn("Plan a train trip");
    await edit({
      type: "add",
      parent: "root",
      question: "Can I bring a bike?",
    });
    const side = state.focus;
    state = (await (await fetch(url + "map?thread=demo")).json()) as MapState;
    turn("Check the bike policy");
    turn("/freehand-history", true);
    await edit({ type: "focus", id: "root" });
    turn("Continue with the route");
    const result = await read();
    expect(result.runs.map((r) => [r.topic, r.status, r.item])).toEqual([
      ["root", "matched", 0],
      [side, "matched", 2],
      [side, "local", undefined],
      ["root", "matched", 4],
    ]);
    expect(JSON.stringify(result)).not.toContain("bike policy");
    expect(await read()).toEqual(result);
    expect(signals).toBe(1);
    writeFileSync(
      join(dir, "fh/transcript.json"),
      JSON.stringify({ items: items.slice(2) }),
    );
    expect((await read()).runs[0].status).toBe("review");
    writeFileSync(join(dir, "fh/transcript.json"), JSON.stringify({ items }));
    t3.run(
      "INSERT INTO orchestration_v2_projection_run_attempts SELECT * FROM orchestration_v2_projection_run_attempts WHERE run_id='run-2'",
    );
    expect((await read()).runs[1].status).toBe("review");
    t3.run(
      "UPDATE orchestration_v2_projection_messages SET payload_json=? WHERE message_id='run-4'",
      [JSON.stringify({ text: "Plan a train trip" })],
    );
    t3.run(`UPDATE orchestration_v2_projection_runs SET (requested_at,completed_at) =
      (SELECT requested_at,completed_at FROM orchestration_v2_projection_runs WHERE run_id='run-1') WHERE run_id='run-4'`);
    const overlap = await read();
    expect(overlap.runs[0].status).toBe("review");
    expect(overlap.runs[3].status).toBe("review");
    rmSync(join(dir, "fh/transcript.json"));
    expect((await read()).runs[2].status).toBe("review");
  } finally {
    setSystemTime();
    await close();
    t3.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
