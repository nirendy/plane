import { sqliteSessions } from "../src/adapters/sqlite";
import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { workspace } from "@plane/application/workspace";
import { t3Bridge } from "../src/adapters/t3/bridge";

const done = [{ id: "example", status: "completed" }];
const followUp = { topic: "root", task: "Compare the two map paths." };
async function setup() {
  const db = new Database(":memory:");
  const mock = { sent: [] as string[], pending: false, fail: false };
  const bridge = t3Bridge(async (args, input) => {
    if (args[0] === "list")
      return [
        {
          threadId: "example",
          status: "completed",
          waitingForInput: mock.pending,
        },
      ];
    mock.sent.push(input!);
    if (mock.fail) throw Error("Uncertain delivery");
    return { threadId: "example", delivery: "started" };
  });
  const app = workspace(sqliteSessions(db), bridge, () => {});
  await app.refresh();
  const created = app.change({
    action: { type: "create", title: "Review", group: "", threadId: "example" },
  });
  const state = () => app.state().sessions[0];
  const change = (action: import("@plane/domain/session").Action) =>
    app.change({ action, revision: state().revision, sessionId: created.id });
  const publish = (fields: Partial<Parameters<typeof app.publish>[0]>) =>
    app.publish({
      threadId: "example",
      target: "root",
      revision: state().revision,
      result: { answer: "Reviewed", topics: [] },
      ...fields,
    });
  const schedule = () => publish({ followUp });
  const assign = () =>
    publish({
      result: {
        answer: "Assigned",
        topics: [],
        routes: [
          {
            id: "root",
            owner: "agent",
            scope: "in",
            reason: "Review",
            revisit: "",
          },
        ],
      },
    });
  return { app, state, change, publish, schedule, assign, mock, db, bridge };
}

test("follow-up needs an explicit assignment and completed turn; claimed once across restarts — one assignment must not launch twice", async () => {
  const { app, state, assign, schedule, publish, mock, db, bridge } =
    await setup();
  expect(() => schedule()).toThrow();
  assign();
  const token = schedule().followUp!.token;
  await app.advance([{ id: "example", status: "running" }]);
  await app.advance(null);
  expect(mock.sent.length).toBe(0);
  await Promise.all([app.advance(done), app.advance(done)]);
  expect(state().followUp?.status).toBe("sent");
  await workspace(sqliteSessions(db), bridge, () => {}).advance(done);
  expect(mock.sent.length).toBe(1);
  expect(mock.sent[0]).toContain(token);
  const changes = app.read(
    new URLSearchParams({ thread: "example", since: "2" }),
  ).changes as { text: string }[];
  expect(changes.map((c) => c.text)).toEqual([
    "Sending to T3 · delivery not yet confirmed",
    "T3: started · awaiting agent report",
  ]);
  expect(() => publish({ finishToken: "invalid" })).toThrow();
  expect(() => publish({ finishToken: token, followUp })).toThrow();
  expect(() => publish({ finishToken: token })).toThrow("Before stopping");
  expect(() => publish({ finishToken: token, workReview: [] })).toThrow(
    "Missing dispositions",
  );
  publish({
    finishToken: token,
    workReview: [
      { topic: "root", state: "verified", reason: "Compared both paths." },
    ],
  });
  expect(state().followUp).toBeUndefined();
  db.close();
});

test("pending permission, interruption, uncertain send and cancellation never replay — uncertain delivery is not permission to retry", async () => {
  for (const reason of ["permission", "cancel", "interrupt", "error"]) {
    const { app, state, assign, schedule, change, mock, db } = await setup();
    assign();
    schedule();
    mock.pending = reason === "permission";
    mock.fail = reason === "error";
    const start = app.advance(
      reason === "interrupt"
        ? [{ id: "example", status: "interrupted" }]
        : done,
    );
    if (reason === "cancel") change({ type: "cancelFollowUp" });
    await start;
    mock.pending = false;
    mock.fail = false;
    await app.advance(done);
    expect(mock.sent.length).toBe(reason === "error" ? 1 : 0);
    expect(state().followUp?.status).toBe(
      reason === "cancel" ? undefined : "held",
    );
    db.close();
  }
});

test("steering and pausing supersede an in-flight check — a newer instruction takes precedence over an old claim", async () => {
  for (const type of ["pause", "steer"] as const) {
    const { app, state, assign, schedule, change, mock, db } = await setup();
    assign();
    schedule();
    const start = app.advance(done);
    change({ type, id: "root", text: "Change course" });
    await start;
    await Bun.sleep(1);
    await app.advance(done);
    expect(mock.sent.length).toBe(1);
    expect(mock.sent[0]).toContain(`${type} notification`);
    expect(state().followUp).toBeUndefined();
    db.close();
  }
});

test("pause keeps unfinished work visible without rearming it — a pause must not lose or silently restart work", async () => {
  const { app, assign, publish, state, change, db, mock } = await setup();
  assign();
  publish({ followUp, queue: [{ topic: "root", task: "Another step" }] });
  change({ type: "pause", id: "root" });
  await Bun.sleep(1);
  expect(state().interruptedWork).toHaveLength(2);
  publish({
    ack: [state().control!.signals[0].id],
    checkpoint: { done: "Saved", gaps: "Review", next: "Check source" },
  });
  change({ type: "resumeSession" });
  await app.advance(done);
  expect(mock.sent).toHaveLength(1);
  expect(state().followUp).toBeUndefined();
  db.close();
});

test("a decision holds dependent work but permits an expressly independent queued check — a decision should block only dependent work", async () => {
  const { app, assign, change, publish, state, db } = await setup();
  assign();
  const add = (owner: "user" | "agent") => {
    const id = change({ type: "add", parent: "root", question: owner }).focus;
    change({
      type: "route",
      id,
      route: { owner, scope: "in", reason: "Test", revisit: "" },
    });
    return id;
  };
  const nextTicket = add("user"),
    independent = add("agent");
  expect(() => publish({ followUp })).toThrow("pending signals");
  await new Promise<void>((resolve) => setImmediate(resolve));
  publish({ ack: state().control!.signals.map((x) => x.id) });
  publish({
    followUp,
    queue: [
      { topic: "root", task: "Apply decision" },
      { topic: independent, task: "Check archive labels" },
    ],
  });
  await app.advance(done);
  const finishToken = state().followUp!.token;
  const report = (independentTopics?: string[]) =>
    publish({
      finishToken,
      result: {
        answer: "A decision is needed.",
        topics: [],
        brief: {
          phase: "root",
          status: "Waiting",
          next: "Check archive",
          nextTicket,
          request: {
            question: "Which option?",
            why: "Affects root",
            timing: "blocker",
            together: [],
            independentTopics,
          },
        },
      },
    });
  expect(() => report()).toThrow("Before stopping");
  expect(() => report([nextTicket])).toThrow("Only known");
  const s = report([independent]);
  expect(s.followUp?.topic).toBe(independent);
  expect(s.interruptedWork?.[0].task).toBe("Apply decision");
  const ctx = app.read(new URLSearchParams({ thread: "example" }));
  expect(ctx.blocker).toBeUndefined();
  expect(ctx.separateDecision).toBe("Which option?");
  await app.advance(done);
  const out = publish({
    target: independent,
    finishToken: s.followUp!.token,
    result: {
      answer: "Checked.",
      topics: [],
      brief: { phase: "root", status: "Checked", next: "Decision" },
    },
    workReview: [
      { topic: "root", state: "blocked", reason: "Which option?" },
      {
        topic: independent,
        state: "verified",
        reason: "Archive labels checked",
      },
    ],
  });
  expect(out.brief?.nextTicket).toBe(nextTicket);
  expect(app.read(new URLSearchParams({ thread: "example" })).blocker).toBe(
    "Which option?",
  );
  db.close();
});
