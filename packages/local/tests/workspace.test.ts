import { sqliteSessions } from "../src/adapters/sqlite";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { serve } from "../src/server";
import { t3Bridge } from "../src/adapters/t3/bridge";
import { workspace } from "@plane/application/workspace";

const bridge = t3Bridge(async (args) =>
  args[0] === "list"
    ? [{ threadId: "example", title: "Example", status: "completed" }]
    : {
        threadId: "example",
        status: "completed",
        output: { answer: "Which constraint applies?", topics: [] },
      },
);
const create = {
  action: {
    type: "create",
    title: "What are we deciding?",
    group: "Planning",
    threadId: "example",
  },
} as const;

test("session edits survive reopening; undo invalidates stale writes and local drafts stay offline — a stale tab must not undo a newer change", () => {
  const db = new Database(":memory:");
  const open = () => workspace(sqliteSessions(db), bridge, () => {});
  const s = open().change({
    action: { type: "create", title: "Choose?", group: "Local" },
  });
  expect(() =>
    open().change({
      sessionId: s.id,
      revision: s.revision,
      action: { type: "ask", id: s.focus, text: "Test" },
    }),
  ).toThrow("Local draft");
  const edited = open().change({
    sessionId: s.id,
    revision: s.revision,
    action: { type: "group", group: "New" },
  });
  const restored = open().change({
    sessionId: s.id,
    revision: edited.revision,
    action: { type: "undo" },
  });
  expect(restored.group).toBe("Local");
  expect(restored.revision).toBeGreaterThan(edited.revision);
  db.close();
});

test("forwarded localhost accepts only matching loopback host and origin — another website must not control the local agent", async () => {
  const { server, close } = serve({
    port: 0,
    db: new Database(":memory:"),
    bridge,
    readActivity: () => null,
  });
  const get = (host: string, origin = host) =>
    fetch(server.url + "api/state", {
      headers: { host, origin: `http://${origin}` },
    });
  try {
    const local = `localhost:${server.port}`;
    expect((await get(local)).status).toBe(200);
    expect((await get(local, "untrusted.example")).status).toBe(403);
    expect((await get("untrusted.example")).status).toBe(403);
    expect((await get("localhost:1")).status).toBe(403);
  } finally {
    await close();
  }
});

for (const fail of [false, true])
  test(`ticket reply stays on the linked thread without closing the question (failure: ${fail}) — delivery is not approval`, async () => {
    const db = new Database(":memory:");
    const sent: string[] = [];
    const app = workspace(
      sqliteSessions(db),
      t3Bridge(async (args, input) => {
        if (args[0] === "list")
          return [
            { threadId: "example", title: "Example", status: "completed" },
          ];
        expect(args[1]).toBe("example");
        sent.push(input!);
        if (fail) throw Error("Thread unavailable");
        return {
          threadId: "example",
          status: "completed",
          output: { answer: "Understood.", topics: [] },
        };
      }),
      () => {},
    );
    await app.refresh();
    const s = app.change(create);
    const action = {
      type: "reply" as const,
      id: "root",
      text: "Keep this local.",
    };
    expect(() => app.change({ sessionId: s.id, revision: 0, action })).toThrow(
      "ticket",
    );
    const prepared = app.publish({
      threadId: "example",
      revision: 0,
      target: "root",
      result: {
        answer: "Choose",
        topics: [],
        routes: [
          {
            id: "root",
            scope: "in",
            owner: "user",
            reason: "Your choice",
            revisit: "",
          },
        ],
        decisions: [
          {
            id: "root",
            recommended: 0,
            options: [
              { label: "Local", tradeoff: "One device" },
              { label: "Remote", tradeoff: "Setup" },
            ],
          },
        ],
        brief: { phase: "", status: "Testing", next: "Choose scope" },
      },
    });
    const pending = app.change({
      sessionId: s.id,
      revision: prepared.revision,
      action,
    });
    expect(pending.delivery?.status).toBe("sending");
    await Bun.sleep(0);
    const saved = app.state().sessions[0];
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("User reply to a Needs you ticket");
    expect(sent[0]).toContain("Act now within prior permissions");
    expect(sent[0]).not.toContain("Discussion only");
    expect(sent[0]).toContain("Keep this local.");
    expect(sent[0]).toContain("One device");
    expect(saved.delivery).toMatchObject({
      status: fail ? "failed" : "received",
      text: action.text,
    });
    expect(saved.topics[0]).toMatchObject({
      state: "open",
      stance: "proposed",
    });
    expect(saved.busy).toBe(false);
    expect(saved.error).toBe(fail ? "Thread unavailable" : "");
    db.close();
  });

test("inbox preserves a decision behind a blocker, survives updates and failure, advances only after receipt — a failed reply must not bury a decision", async () => {
  const db = new Database(":memory:");
  let fail = true;
  const app = workspace(
    sqliteSessions(db),
    t3Bridge(async (args) => {
      if (args[0] === "list")
        return [{ threadId: "example", status: "completed" }];
      if (fail) throw Error("Not delivered");
      return {
        threadId: "example",
        status: "completed",
        output: { answer: "Received.", topics: [] },
      };
    }),
    () => {},
  );
  await app.refresh();
  const s = app.change(create),
    get = () => app.state().sessions[0];
  const act = (action: import("@plane/domain/session").Action) =>
    app.change({ sessionId: s.id, revision: get().revision, action });
  const ids = ["Which approach?", "Can we proceed?"].map(
    (question) => act({ type: "add", parent: "root", question }).focus,
  );
  const post = (id?: string, timing: "blocker" | "checkpoint" = "checkpoint") =>
    app.publish({
      threadId: "example",
      target: "root",
      revision: get().revision,
      result: {
        answer: "Progress",
        topics: [],
        routes: ids.map((id) => ({
          id,
          scope: "in",
          owner: "user",
          reason: "Personal judgment",
          revisit: "",
        })),
        brief: {
          phase: "",
          status: "Working",
          next: "More work",
          ...(id
            ? {
                nextTicket: id,
                request: {
                  timing,
                  question: id,
                  why: "Only you know",
                  together: [],
                },
              }
            : {}),
        },
      },
    });
  post(ids[0]);
  post(ids[1], "blocker");
  post();
  post(ids[0]);
  expect(get().brief?.nextTicket).toBe(ids[1]);
  expect(get().decisionQueue?.map((x) => x.nextTicket)).toEqual([ids[0]]);
  const reply = () => act({ type: "guided", text: "My choice" });
  reply();
  await Bun.sleep(1);
  expect(get().delivery?.status).toBe("failed");
  expect(get().brief?.nextTicket).toBe(ids[1]);
  fail = false;
  reply();
  await Bun.sleep(1);
  expect(get().brief?.nextTicket).toBe(ids[0]);
  expect(get().decisionQueue).toEqual([]);
  reply();
  await Bun.sleep(1);
  expect(get().brief?.request).toBeUndefined();
  expect(
    get()
      .topics.slice(1)
      .every((t) => t.state === "open"),
  ).toBeTrue();
  db.close();
});
