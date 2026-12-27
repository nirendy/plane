import { requestReply } from "@plane/application/prompt";
import { expect, test } from "bun:test";
import { t3Bridge } from "../src/adapters/t3/bridge";
import { newSession } from "@plane/domain/topics";
const session = newSession("fixture", "Question?", "", "demo");
session.focus = session.topics[0].id = "q";

test("One short reply resent the entire map and schema → send only the answered tickets with the compact schema", async () => {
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
