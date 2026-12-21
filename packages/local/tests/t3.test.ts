import { requestReply } from "@plane/application/prompt";
import { expect, test } from "bun:test";
import { t3Bridge } from "../src/adapters/t3/bridge";
import { newSession } from "@plane/domain/topics";
const session = newSession("fixture", "Question?", "", "demo");
session.focus = session.topics[0].id = "q";

test("private local draft, busy, pending and missing threads never send — an unavailable thread must not receive a prompt", async () => {
  for (const row of [
    { threadId: "different" },
    { status: "running" },
    { waitingForInput: true },
  ]) {
    const bridge = t3Bridge(async (args) => {
      expect(args).toEqual(["list"]);
      return [{ threadId: "demo", status: "completed", ...row }];
    });
    await expect(
      requestReply(bridge.ask, session, "q", "hello"),
    ).rejects.toThrow("Nothing sent");
    await expect(
      requestReply(bridge.ask, { ...session, threadId: null }, "q", "hello"),
    ).rejects.toThrow("linked");
  }
});

test("ticket replies refuse a pending T3 input even during a running turn — a reply must not authorize unrelated work", async () => {
  const bridge = t3Bridge(async (args) => {
    expect(args).toEqual(["list"]);
    return [{ threadId: "demo", status: "running", pendingRequestCount: 1 }];
  });
  await expect(
    requestReply(bridge.ask, session, "q", "answer", true),
  ).rejects.toThrow("Nothing sent");
});

test("one compact trial response, without history, unrelated topics or repeated ratings — a score belongs to exactly one trial", async () => {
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
  expect(await requestReply(bridge.ask, s, "q", text, true)).toMatchObject({
    answer: "Noted.",
    topics: [],
    brief: { status: "Done", next: "Review" },
  });
});
