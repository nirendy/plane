import { sqliteSessions } from "../src/adapters/sqlite";
import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { workspace } from "../src/application/workspace";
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
  const change = (action: any) =>
    app.change({ action, revision: state().revision, sessionId: created.id });
  const publish = (fields: any) =>
    app.publish({
      threadId: "example",
      target: "root",
      revision: state().revision,
      result: { answer: "Reviewed", topics: [] },
      ...fields,
    });
  const schedule = () => publish({ followUp });
  const assign = () =>
    change({
      type: "route",
      id: "root",
      route: { owner: "agent", scope: "in", reason: "Review", revisit: "" },
    });
  return { app, state, change, publish, schedule, assign, mock, db, bridge };
}

test("follow-up needs an explicit assignment and completed turn; claimed once across restarts", async () => {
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
  ).changes as any[];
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

test("pending permission, interruption, uncertain send and cancellation never replay", async () => {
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

test("steering and pausing supersede an in-flight check", async () => {
  for (const type of ["pause", "steer"]) {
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

test("a persisted queue advances without another user message or manual successor", async () => {
  const { app, assign, publish, state, mock, db, bridge } = await setup();
  assign();
  const next = { topic: "root", task: "Trace missing references." };
  expect(() => publish({ followUp, queue: [followUp] })).toThrow();
  expect(() =>
    publish({ followUp, queue: [{ ...next, topic: "foreign" }] }),
  ).toThrow();
  publish({ followUp, queue: [next] });
  await app.advance(done);
  const finishToken = state().followUp!.token;
  publish({ finishToken });
  expect(state().followUp?.task).toBe(next.task);
  const restarted = workspace(sqliteSessions(db), bridge, () => {});
  await restarted.advance(done);
  await restarted.advance(done);
  expect(mock.sent.length).toBe(2);
  expect(
    restarted.read(new URLSearchParams({ thread: "example" }))
      .remainingAgentTopics,
  ).toHaveLength(1);
  const last = state().followUp!.token;
  expect(() =>
    publish({
      finishToken: last,
      workReview: [{ topic: "root", state: "waiting", reason: "" }],
    }),
  ).toThrow();
  expect(state().followUp!.token).toBe(last);
  publish({
    finishToken: last,
    workReview: [
      {
        topic: "root",
        state: "verified",
        reason: "Matched both source positions.",
      },
    ],
  });
  expect(state().workReview).toHaveLength(1);
  expect(state().followUp).toBeUndefined();
  db.close();
});

test("pause keeps unfinished work visible without rearming it", async () => {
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

test("a decision holds dependent work but permits an expressly independent queued check", async () => {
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

test("short wake reads only the active task, checks revision and cannot replay a finish", async () => {
  const { app, assign, publish, state, mock, db } = await setup();
  assign();
  const initial = publish({
    followUp,
    queue: [{ topic: "root", task: "Check the labels." }],
  });
  const token = initial.followUp!.token;
  const context = (key: string) =>
    app.read(new URLSearchParams({ continuation: key }));
  expect(context(token)).toHaveProperty("stop");
  await app.advance(done);
  expect(mock.sent[0].length).toBeLessThan(100);
  expect(mock.sent[0]).not.toContain(followUp.task);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (req.method === "POST")
        return Response.json(app.publish(await req.json()));
      return Response.json(app.read(new URL(req.url).searchParams));
    },
  });
  async function run(key: string, body?: unknown) {
    const child = Bun.spawn(
      [
        process.execPath,
        `${import.meta.dir}/../src/agent.ts`,
        body ? "finish" : "resume",
        key,
      ],
      {
        env: { ...process.env, PLANE_PORT: String(server.port) },
        stdin: body ? new Blob([JSON.stringify(body)]) : "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: 3000,
      },
    );
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { out, err, code };
  }
  try {
    const first = await run(token);
    expect(first.code).toBe(0);
    expect(first.out).toContain(followUp.task);
    expect(first.out).not.toContain("Check the labels.");
    expect(first.out).not.toContain("owners");
    expect(first.out).not.toContain("workReview");
    const body = {
      revision: state().revision,
      answer: "Compared.",
      status: "Checked",
      next: "Labels",
    };
    expect((await run(token, { ...body, revision: 0 })).code).toBe(1);
    expect((await run(token, body)).code).toBe(0);
    expect((await run(token)).out).toContain("Stop:");
    expect((await run(token, body)).code).toBe(1);
    await app.advance(done);
    const last = state().followUp!.token;
    expect((await run(last)).out).toContain("workReview");
    expect(
      (
        await run(last, {
          ...body,
          revision: state().revision,
          workReview: [
            { topic: "root", state: "verified", reason: "Checked source" },
          ],
        })
      ).code,
    ).toBe(0);
    expect(state().followUp).toBeUndefined();
  } finally {
    server.stop(true);
    db.close();
  }
});
