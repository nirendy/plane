import { expect, test } from "bun:test";
import { t3Bridge } from "../src/adapters/t3/bridge";
import type { Session } from "../src/domain/session";
const session = {
  threadId: "demo",
  focus: "q",
  topics: [{ id: "q" }],
  history: [],
} as Session;

test("private local draft, busy, pending and missing threads never send", async () => {
  for (const row of [
    { threadId: "different" },
    { status: "running" },
    { waitingForInput: true },
  ]) {
    const bridge = t3Bridge(async (args) => {
      expect(args).toEqual(["list"]);
      return [{ threadId: "demo", status: "completed", ...row }];
    });
    await expect(bridge.ask(session, "q", "hello")).rejects.toThrow(
      "Nothing sent",
    );
    await expect(
      bridge.ask({ ...session, threadId: null }, "q", "hello"),
    ).rejects.toThrow("linked");
  }
});

test("one user ask sends exactly one structured turn to the selected thread via stdin", async () => {
  const sends: string[][] = [];
  const output = { answer: "One answer", topics: [] };
  const bridge = t3Bridge(async (args, input) => {
    if (args[0] === "list")
      return [
        { threadId: "demo", status: "completed" },
        { threadId: "child", parentThreadId: "demo" },
      ];
    sends.push(args);
    expect(input).toContain('"target":"branch"');
    expect(input).toContain("private question");
    expect(input).toContain("check coverage");
    expect(input).toContain("Plan: ");
    expect(input).toContain("Phase 1: ");
    return { threadId: "demo", status: "completed", output };
  });
  expect(await bridge.threads()).toHaveLength(1);
  expect(await bridge.ask(session, "branch", "private question")).toEqual(
    output,
  );
  expect(sends).toHaveLength(1);
  expect(sends[0].slice(0, 5)).toEqual([
    "send",
    "demo",
    "-",
    "--wait",
    "--output-schema",
  ]);
  expect(sends[0].join(" ")).not.toContain("private");
});

test("ticket replies refuse a pending T3 input even during a running turn", async () => {
  const bridge = t3Bridge(async (args) => {
    expect(args).toEqual(["list"]);
    return [{ threadId: "demo", status: "running", pendingRequestCount: 1 }];
  });
  await expect(bridge.ask(session, "q", "answer", true)).rejects.toThrow(
    "Nothing sent",
  );
});

test("one compact trial response, without history, unrelated topics or repeated ratings", async () => {
  const text = "Succeeded: no. My effort: 3/5.";
  const s = {
    ...session,
    delivery: {
      id: "q",
      text,
      status: "sending" as const,
      guided: true,
      related: [{ id: "two", text }],
    },
    topics: [
      ...session.topics,
      { ...session.topics[0], id: "two", question: "Effort?" },
      { ...session.topics[0], id: "hidden", question: "Unrelated" },
    ],
    history: [{ topic: "q", text: "Old note", who: "user" as const, at: "" }],
  };
  const bridge = t3Bridge(async (args, input) => {
    if (!input) return [{ threadId: "demo", status: "completed" }];
    expect(args.at(-1)).toEndWith("/reply.json");
    expect(input.split(text)).toHaveLength(2);
    expect(input).toContain("Effort?");
    expect(input).not.toContain("Unrelated");
    expect(input).not.toContain("Old note");
    expect(
      input.length + JSON.stringify(await Bun.file(args.at(-1)!).json()).length,
    ).toBeLessThan(2200);
    return {
      threadId: "demo",
      status: "completed",
      output: { answer: "Noted.", status: "Done", next: "Review" },
    };
  });
  expect(await bridge.ask(s, "q", text, true)).toMatchObject({
    answer: "Noted.",
    topics: [],
    brief: { status: "Done", next: "Review" },
  });
});

test("an ordinary ask uses the relevant path, not unrelated history or branches", async () => {
  const s = {
    ...session,
    topics: [
      ...session.topics,
      { id: "other", parent: "q", question: "Private detour" },
      { id: "task", parent: "q", question: "Task" },
    ],
    history: [{ topic: "other", text: "Old detail", who: "user", at: "" }],
  } as Session;
  const b = t3Bridge(async (args, text) => {
    if (!text) return [{ threadId: "demo", status: "completed" }];
    expect(text).not.toContain("Private detour");
    expect(text).not.toContain("Old detail");
    expect(text).toContain("Task");
    return {
      threadId: "demo",
      status: "completed",
      output: { answer: "OK", topics: [] },
    };
  });
  await b.ask(s, "task", "Why?");
});

test("a correction follows its branch, not the previously focused detour", async () => {
  const { newSession, applyUser, applyAgent } = await import(
    "../src/domain/topics"
  );
  const { prompt } = await import("../src/application/prompt");
  let s = newSession("What matters?", "Test", "demo");
  const add = (parent: string, question: string) => {
    s = applyUser(s, { type: "add", parent, question });
    return s.focus;
  };
  const path = add("root", "Gate layout");
  const target = add(path, "What next?");
  const detour = add("root", "Unrelated archive investigation");
  s = applyUser(s, {
    type: "edit",
    id: path,
    patch: { summary: "A candidate tactic, not a commitment." },
  });
  s = applyUser(s, {
    type: "route",
    id: detour,
    route: {
      scope: "outside",
      owner: "none",
      reason: "Private archive notes",
      revisit: "",
    },
  });
  s.brief = {
    phase: "root",
    status: "Unrelated archive investigation",
    next: "Private archive notes",
  };
  const text = prompt(s, target, "Which options remain?");
  expect(text).toContain("A candidate tactic, not a commitment.");
  expect(text).not.toContain("Unrelated archive investigation");
  expect(text).not.toContain("Private archive notes");
  expect(text).not.toContain(detour);
  expect(s.focus).toBe(detour);
  const corrected = s.topics.find((t) => t.id === path)!;
  expect(() =>
    applyAgent(s, target, {
      answer: "Wrong",
      topics: [{ ...corrected, summary: "A commitment." }],
    }),
  ).toThrow("user edit");
});
