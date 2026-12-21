import { sqliteSessions } from "../src/adapters/sqlite";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { workspace } from "../src/application/workspace";
import { t3Bridge } from "../src/adapters/t3/bridge";
import { serve } from "../src/server";
import type { Action } from "../src/domain/session";

async function setup(waiting = false) {
  const db = new Database(":memory:");
  const messages: string[] = [];
  const answer = Promise.withResolvers<any>();
  const bridge = t3Bridge(async (args, text) => {
    if (args[0] === "list")
      return [
        {
          threadId: "demo",
          title: "Demo",
          status: "idle",
          waitingForInput: waiting,
        },
      ];
    messages.push(text!);
    if (args.includes("--wait")) return answer.promise;
    return { threadId: "demo", delivery: "queued" };
  });
  const w = workspace(sqliteSessions(db), bridge, () => {});
  await w.refresh();
  const initial = w.change({
    action: { type: "create", title: "Example", threadId: "demo", group: "" },
  });
  const get = () => w.state().sessions[0];
  const act = (action: Action) =>
    w.change({ sessionId: initial.id, revision: get().revision, action });
  const pub = (ack: string[], checkpoint?: any) =>
    w.publish({
      threadId: "demo",
      revision: get().revision,
      target: "root",
      ack,
      checkpoint,
      result: { answer: "Read.", topics: [] },
    });
  return { db, w, get, act, pub, answer, messages, bridge };
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("pause and steer survive a pending response; queue is not receipt; no silent resumption", async () => {
  const { db, get, act, pub, answer, messages } = await setup();
  act({ type: "ask", id: "root", text: "Start" });
  act({ type: "steer", id: "root", text: "Focus on the handoff." });
  act({ type: "pause", id: "root" });
  await tick();
  expect(messages).toHaveLength(3);
  expect(get().control?.signals.map((x) => x.status)).toEqual([
    "queued",
    "queued",
  ]);
  answer.resolve({
    threadId: "demo",
    status: "completed",
    output: { answer: "Current turn", topics: [] },
  });
  await tick();
  expect(get().history.at(-1)?.text).toBe("Current turn");
  expect(get().control?.mode).toBe("pausing");
  expect(() => act({ type: "ask", id: "root", text: "More" })).toThrow(
    "pausing",
  );
  const ids = get().control!.signals.map((x) => x.id);
  const cp = { done: "Saved", gaps: "One test", next: "Run it" };
  expect(() => pub([ids[1]], cp)).toThrow("all outstanding");
  expect(() => pub(ids, { ...cp, gaps: "" })).toThrow("gaps");
  expect(pub(ids, cp).control?.mode).toBe("paused");
  expect(() => pub([])).toThrow("Resume");
  expect(act({ type: "resumeSession" }).control?.checkpoint).toMatchObject(cp);
  expect(messages).toHaveLength(3);
  db.close();
});

test("pending T3 input does not consume a signal; local recovery and thread boundaries", async () => {
  const { db, get, act, pub, messages } = await setup(true);
  act({ type: "steer", id: "root", text: "Correction" });
  await tick();
  expect(messages).toHaveLength(0);
  const x = get().control!.signals[0];
  expect(x.status).toBe("failed");
  expect(() => pub(["unknown"])).toThrow();
  expect(pub([x.id]).control?.signals[0].status).toBe("acknowledged");
  expect(() =>
    act({ type: "owners", id: "root", threads: ["other"] }),
  ).toThrow();
  expect(
    act({ type: "owners", id: "root", threads: ["demo"] }).control?.owners.root,
  ).toEqual(["demo"]);
  db.close();
});

test("compact reads separate latest answer, bounded change feed and explicit history", async () => {
  const { db, act, pub, get, bridge } = await setup();
  pub([]);
  for (let i = 0; i < 22; i++)
    act({ type: "edit", id: "root", patch: { summary: `note ${i}` } });
  const { server, close } = serve(0, db, bridge);
  try {
    const read = async (q = "") =>
      await (
        await fetch(`${server.url}api/context?session=${get().id}${q}`)
      ).json();
    const current = await read();
    expect(current.history).toBeUndefined();
    expect(current.answer).toBe("Read.");
    const delta = await read("&since=0");
    expect(delta.changes).toHaveLength(20);
    expect(delta.more).toBeTrue();
    expect((await read("&since=20")).changes).toHaveLength(3);
    const page = await read("&history=1");
    expect(page.history).toHaveLength(20);
    expect(
      (await read(`&history=1&before=${page.before}`)).history,
    ).toHaveLength(3);
    expect((await read("&topic=root")).topic.summary).toBe("note 21");
    expect(
      (await (await fetch(`${server.url}api/state?compact=1`)).json())
        .sessions[0].history,
    ).toHaveLength(3);
  } finally {
    close();
  }
});

test("branch context resolves inherited ownership and excludes unrelated latest answers", async () => {
  const { db, w, act, pub } = await setup();
  act({ type: "owners", id: "root", threads: ["demo"] });
  const child = act({
    type: "add",
    parent: "root",
    question: "Separate branch",
  }).focus;
  pub([]);
  const read = w.read(new URLSearchParams({ thread: "demo", topic: child }));
  expect(read.topicOwners).toEqual({ from: "root", threads: ["demo"] });
  expect(read.answer).toBeUndefined();
  expect(read.history).toBeUndefined();
  expect(
    w.read(new URLSearchParams({ thread: "demo", topic: "root" })).answer,
  ).toBe("Read.");
  db.close();
});
