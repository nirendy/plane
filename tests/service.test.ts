import { sqliteSessions } from "../src/adapters/sqlite";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { serve } from "../src/server";
import { t3Bridge } from "../src/adapters/t3/bridge";
import { workspace } from "../src/application/workspace";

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

test("the same session receives the answer and publishes the map to another client", async () => {
  const db = new Database(":memory:");
  const { server, close } = serve(0, db, bridge);
  const url = server.url + "api/";
  function post(body: any, path = "action", origin = server.url.origin) {
    return fetch(url + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Plane": "1", origin },
      body: JSON.stringify(body),
    });
  }
  try {
    const stream = (await fetch(url + "events")).body!.getReader();
    await stream.read();
    expect((await post(create, "action", "https://other.example")).status).toBe(
      403,
    );
    const s = await (await post(create)).json();
    expect(s.threadId).toBe("example");
    expect(new TextDecoder().decode((await stream.read()).value)).toContain(
      "refresh",
    );
    await stream.cancel();
    const turn = {
      sessionId: s.id,
      revision: s.revision,
      action: { type: "ask", id: s.focus, text: "Which part is open?" },
    };
    const sent = await (await post(turn)).json();
    expect(sent.busy).toBe(true);
    expect((await post(turn)).status).toBe(409);
    const updated = await (await fetch(url + "map?thread=example")).json();
    expect(updated.error).toBe("");
    expect(updated.history.at(-1).text).toBe("Which constraint applies?");
    const update = {
      threadId: s.threadId,
      revision: updated.revision,
      target: s.focus,
      result: { answer: "One new finding.", topics: [] },
    };
    expect((await post(update, "publish")).status).toBe(200);
    expect((await post(update, "publish")).status).toBe(409);
    expect((await post(create)).status).toBe(400);
  } finally {
    close();
  }
});

test("session edits survive reopening; undo invalidates stale writes and local drafts stay offline", () => {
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

test("forwarded localhost accepts only matching loopback host and origin", async () => {
  const { server, close } = serve(0, new Database(":memory:"), bridge);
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
    close();
  }
});

test("a detour can be saved, revisited and answered offline without changing the goal or counting a missing request", async () => {
  const { server, close } = serve(0, new Database(":memory:"), bridge);
  const url = server.url + "api/";
  let sessionId: string | undefined, revision: number | undefined;
  const send = async (action: unknown) => {
    const response = await fetch(url + "action", {
      method: "POST",
      headers: { "X-Plane": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, revision, action }),
    });
    expect(response.status).toBe(200);
    const data = await response.json();
    sessionId = data.id;
    revision = data.revision;
    return data;
  };
  try {
    await send({ type: "create", title: "Next decision?", group: "Trial" });
    const goal = {
      destination: "Choose an option",
      boundary: "No execution",
      checks: [{ label: "Tradeoff identified", evidence: "" }],
    };
    await send({ type: "goal", goal });
    await send({
      type: "coverage",
      requirements: [
        { source: "Initial request", label: "Alternatives", topic: null },
      ],
    });
    const id = (
      await send({ type: "add", parent: "root", question: "New project?" })
    ).focus;
    await send({
      type: "route",
      id,
      route: {
        scope: "outside",
        owner: "user",
        reason: "Different outcome",
        revisit: "",
      },
    });
    expect(
      (await send({ type: "later", id, revisit: "Next review" })).focus,
    ).toBe("root");
    expect((await send({ type: "resume", id })).focus).toBe(id);
    await send({ type: "answer", id, text: "Keep it separate." });
    const saved = (await (await fetch(url + "state")).json()).sessions[0];
    expect(saved.goal).toEqual(goal);
    expect(saved.requirements[0].topic).toBeNull();
    expect(saved.routes[id].scope).toBe("outside");
    expect(saved.topics[1].state).toBe("resolved");
    expect((await send({ type: "undo" })).topics[1].state).toBe("open");
  } finally {
    close();
  }
});

for (const fail of [false, true])
  test(`ticket reply stays on the linked thread without closing the question (failure: ${fail})`, async () => {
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

test("grouped replies queue one turn, preserve individual history and reject stale tickets atomically", async () => {
  const db = new Database(":memory:");
  const messages: string[] = [];
  const app = workspace(
    sqliteSessions(db),
    t3Bridge(async (args, input) => {
      if (args[0] === "list")
        return [{ threadId: "example", status: "running" }];
      messages.push(input!);
      return {
        threadId: "example",
        status: "completed",
        output: { answer: "Both understood.", topics: [] },
      };
    }),
    () => {},
  );
  await app.refresh();
  const s = app.change(create);
  const child = app.change({
    sessionId: s.id,
    revision: 0,
    action: { type: "add", parent: "root", question: "Second question?" },
  }).focus;
  app.publish({
    threadId: "example",
    revision: 1,
    target: "root",
    result: {
      answer: "Both?",
      topics: [],
      routes: ["root", child].map((id) => ({
        id,
        owner: "user",
        scope: "in",
        reason: "Your call",
        revisit: "",
      })),
    },
  });
  const send = (id: string) =>
    app.change({
      sessionId: s.id,
      revision: 2,
      action: {
        type: "reply",
        id: "root",
        text: "First answer",
        related: [{ id, text: "Second answer" }],
      },
    });
  expect(() => send("missing")).toThrow("ticket");
  expect(() => send("root")).toThrow("ticket");
  expect(messages).toHaveLength(0);
  send(child);
  await Bun.sleep(0);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toContain("First answer");
  expect(messages[0]).toContain("Second answer");
  const result = app.state().sessions[0];
  expect(result.answeredTickets).toEqual(["root", child]);
  expect(result.delivery).toMatchObject({
    status: "received",
    related: [{ id: child, text: "Second answer" }],
  });
  expect(
    result.history.some((h) => h.topic === child && h.text === "Second answer"),
  ).toBe(true);
  db.close();
});

test("one guided trial uses only explicit input; parked questions and missing scores block sending", async () => {
  const db = new Database(":memory:");
  const sent: string[] = [];
  const app = workspace(
    sqliteSessions(db),
    t3Bridge(async (args, input) => {
      if (args[0] === "list")
        return [{ threadId: "example", status: "completed" }];
      sent.push(input!);
      return {
        threadId: "example",
        status: "completed",
        output: { answer: "Noted.", topics: [] },
      };
    }),
    () => {},
  );
  await app.refresh();
  const s = app.change(create);
  const change = (action: any) =>
    app.change({
      sessionId: s.id,
      revision: app.state().sessions[0].revision,
      action,
    });
  const ids = ["Where?", "How hard?"].map(
    (question) => change({ type: "add", parent: "root", question }).focus,
  );
  app.publish({
    threadId: "example",
    target: "root",
    revision: 2,
    result: {
      answer: "One test",
      topics: [],
      routes: ids.map((id) => ({
        id,
        scope: "in",
        owner: "user",
        reason: "Your input",
        revisit: "",
      })),
      brief: {
        phase: "",
        nextTicket: ids[0],
        status: "Waiting for input",
        next: "Try it",
        request: {
          question: "Did you recover?",
          why: "One test",
          together: [ids[1]],
          effort: true,
        },
      },
    },
  });
  const trial = {
    type: "guided",
    success: false,
    text: "Too many cards",
    effort: 4,
  };
  expect(() => change({ ...trial, effort: undefined })).toThrow("effort");
  change({ type: "later", id: ids[1], revisit: "Tomorrow" });
  expect(() => change(trial)).toThrow("in-scope");
  expect(sent).toHaveLength(0);
  change({ type: "undo" });
  change(trial);
  await Bun.sleep(0);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("Too many cards");
  const saved = app.state().sessions[0];
  expect(saved.trials).toMatchObject([
    { effort: 4, success: false, topics: ids },
  ]);
  expect(saved.answeredTickets).toEqual(ids);
  const historyIndex = saved.history.findIndex(
    (h) => h.who === "user" && h.topic === ids[0],
  );
  const review = (index: number) =>
    app.publish({
      threadId: "example",
      target: "root",
      revision: saved.revision,
      receiptHistory: [index],
      result: { answer: "Reviewed", topics: [] },
    });
  expect(() => review(historyIndex + 1)).toThrow();
  const reviewed = review(historyIndex);
  expect(reviewed.answeredTickets).toEqual(ids);
  expect(reviewed.topics).toEqual(saved.topics);
  expect(saved.brief?.request).toBeUndefined();
  expect(saved.agreedAt).toBeUndefined();
  db.close();
});

test("inbox preserves a decision behind a blocker, survives updates and failure, advances only after receipt", async () => {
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
  const act = (action: any) =>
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
