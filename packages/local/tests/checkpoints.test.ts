import { sqliteSessions } from "../src/adapters/sqlite";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { workspace } from "@plane/application/workspace";
import { t3Bridge } from "../src/adapters/t3/bridge";
import type { Action } from "@plane/domain/session";

async function setup() {
  const db = new Database(":memory:");
  const w = workspace(
    sqliteSessions(db),
    {
      threads: async () => [{ id: "demo", title: "Demo" }],
      signal: async () => "queued",
      ask: async () => {
        throw Error("Unexpected reply");
      },
    },
    () => {},
    () => [
      { id: "demo", parent: null, title: "Demo", status: "running" },
      { id: "child", parent: "demo", title: "Review", status: "running" },
    ],
  );
  await w.refresh();
  const initial = w.change({
    action: { type: "create", title: "Example", threadId: "demo", group: "" },
  });
  const get = () => w.state().sessions[0];
  const act = (action: Action) =>
    w.change({ sessionId: initial.id, revision: get().revision, action });
  const pub = (
    ack: string[],
    checkpoint?: import("@plane/domain/session").Checkpoint,
  ) =>
    w.publish({
      threadId: "demo",
      revision: get().revision,
      target: "root",
      ack,
      checkpoint,
      result: { answer: "Read.", topics: [] },
    });
  return { db, w, get, act, pub };
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("Pause was acknowledged without saving progress → require a checkpoint and capture unfinished child work", async () => {
  const { db, act, pub, get } = await setup();
  try {
    act({ type: "pause", id: "root" });
    await tick();
    const ids = [get().control!.signals[0].id];
    expect(() => pub(ids)).toThrow("checkpoint");
    const saved = pub(ids, {
      done: "Saved",
      gaps: "Review",
      next: "Read results",
    });
    expect(saved.control?.checkpoint?.children?.map((row) => row.id)).toEqual([
      "child",
    ]);
  } finally {
    db.close();
  }
});
test("A follow-up raced an unread correction → wait for acknowledgment before scheduling", async () => {
  const { db, w, get, act, pub } = await setup();
  try {
    act({
      type: "route",
      id: "root",
      route: { owner: "agent", scope: "in", reason: "Review", revisit: "" },
    });
    await tick();
    const schedule = () =>
      w.publish({
        threadId: "demo",
        target: "root",
        revision: get().revision,
        result: { answer: "Reviewed", topics: [] },
        followUp: { topic: "root", task: "Review" },
      });
    expect(() => schedule()).toThrow("pending signals");
    pub(get().control!.signals.map((s) => s.id));
    expect(schedule().followUp?.status).toBe("ready");
  } finally {
    db.close();
  }
});
test("A child history query returned two root events → filter history and changes by topic while advancing the cursor", async () => {
  const { db, w, act, pub } = await setup();
  act({ type: "owners", id: "root", threads: ["demo"] });
  const child = act({
    type: "add",
    parent: "root",
    question: "Separate branch",
  }).focus;
  pub([w.state().sessions[0].control!.signals[0].id]);
  await tick();
  const scoped = w.read(
    new URLSearchParams({
      thread: "demo",
      topic: child,
      history: "1",
      since: "0",
    }),
  );
  expect(scoped.history).toEqual([]);
  expect(scoped.changes).toMatchObject([{ topic: child, revision: 2 }]);
  expect(scoped.through).toBe(scoped.revision);
  db.close();
});

test("Saved edits left the agent working from stale state → notify the inherited live owner with the corrected branch", async () => {
  const db = new Database(":memory:");
  const sent: string[][] = [];
  const main = { threadId: "main", status: "running" };
  const child = {
    threadId: "child",
    parentThreadId: "main",
    status: "running",
  };
  const bridge = t3Bridge(async (args, text) => {
    if (args[0] === "list") return [main];
    if (args[0] === "show") return { thread: child };
    sent.push([args[1], text!]);
    return { threadId: args[1], delivery: "queued" };
  });
  const w = workspace(
    sqliteSessions(db),
    bridge,
    () => {},
    () => [
      { id: "child", parent: "main", status: child.status, title: "Side" },
    ],
  );
  await w.refresh();
  const first = w.change({
    action: { type: "create", title: "Example", threadId: "main", group: "" },
  });
  const state = () => w.state().sessions[0];
  const change = (action: Action) =>
    w.change({ sessionId: first.id, revision: state().revision, action });
  w.publish({
    threadId: "main",
    target: "root",
    revision: first.revision,
    result: {
      answer: "Seed",
      topics: [
        {
          ...first.topics[0],
          id: "branch",
          parent: "root",
          question: "Which?",
        },
      ],
    },
  });
  change({ type: "owners", id: "root", threads: ["child"] });
  change({ type: "focus", id: "branch" });
  const saved = change({
    type: "edit",
    id: "branch",
    patch: { summary: "Corrected" },
  });
  expect(saved.control?.signals[0].status).toBe("sending");
  await tick();
  expect(sent).toHaveLength(1);
  expect(sent[0][0]).toBe("child");
  expect(sent[0][1]).toContain("read main topic=branch");
  expect(sent[0][1]).not.toContain("Corrected");
  expect(state().control!.signals[0].status).toBe("queued");
  db.close();
});
