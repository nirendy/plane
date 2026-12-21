import { expect, test } from "bun:test";
import { newSession, applyAgent, applyUser } from "../../src/domain/topics";
import { prompt } from "../../src/application/prompt";

test("festival replay: return to the original question with the correction but not the parked investigation — the next reply needs the correction without the detour", () => {
  const original = "How can we reduce entry queues?";
  let s = newSession(original, "Replay", "isolated");
  const ask = (text: string) => {
    s = applyUser(s, { type: "ask", id: s.focus, text });
    const raw = prompt(s, s.focus, text);
    return JSON.parse(raw.split("\nSession data: ")[1].split("\n")[0]);
  };
  const initial = ask("What matters most?");
  expect(initial.topics.map((t: any) => t.question)).toEqual([original]);
  expect(initial.children).toEqual([]);
  const root = s.topics[0];
  const tactic = {
    ...root,
    id: "tactic",
    parent: "root",
    question: "Is a second gate the goal?",
    summary: "A second gate is the goal.",
  };
  s = applyAgent(s, "root", {
    answer: "Consider a second gate.",
    topics: [tactic],
  });
  const correction = "A second gate is one possible tactic, not a commitment.";
  s = applyUser(s, {
    type: "edit",
    id: "tactic",
    patch: { summary: correction },
  });
  s = applyUser(s, { type: "focus", id: "tactic" });
  const corrected = ask("What did I mean?");
  expect(corrected.topics.find((t: any) => t.id === "tactic").summary).toBe(
    correction,
  );
  expect(corrected.children).toEqual([]);
  expect(() =>
    applyAgent(s, "tactic", { answer: "Reverting", topics: [tactic] }),
  ).toThrow("user edit");
  s = applyUser(s, { type: "focus", id: "root" });
  ask("Could old attendance logs be recovered?");
  const archive = {
    ...root,
    id: "archive",
    parent: "root",
    question: "Inspect past events?",
    summary: "Private retrieval detail",
  };
  s = applyAgent(s, "root", {
    answer: "Separate investigation.",
    topics: [archive],
    routes: [
      {
        id: "archive",
        scope: "outside",
        owner: "none",
        reason: "Detour",
        revisit: "",
      },
    ],
  });
  s = applyUser(s, { type: "focus", id: "archive" });
  const detour = ask("Which sources exist?");
  expect(detour.topics.map((t: any) => t.id)).toEqual(["root", "archive"]);
  s = applyAgent(s, "archive", {
    answer: "Sources identified.",
    topics: [],
    brief: {
      phase: "",
      status: "Private retrieval detail",
      next: "Try importing logs",
    },
  });
  const revisit = "When a particular missing attendance record matters";
  s = applyUser(s, { type: "later", id: "archive", revisit });
  expect(s.focus).toBe("root");
  const returned = ask("Back to queue times. What should I focus on?");
  expect(returned.topics[0].question).toBe(original);
  expect(returned.target).toBe("root");
  expect(returned.children.find((t: any) => t.id === "tactic")).toMatchObject({
    summary: correction,
    stance: "proposed",
  });
  expect(returned.locked).toContain("tactic");
  expect(returned.children.map((t: any) => t.id)).not.toContain("archive");
  expect(JSON.stringify(returned)).not.toContain("Private retrieval detail");
  expect(JSON.stringify(returned)).not.toContain("Try importing logs");
  expect(s.topics.find((t) => t.id === "archive")?.state).toBe("parked");
  expect(s.routes?.archive).toMatchObject({ scope: "outside", revisit });
  expect(() =>
    applyAgent(s, "root", { answer: "Reopen", topics: [archive] }),
  ).toThrow("routed");
  expect(s.topics[0].question).toBe(original);

  const inspect = prompt(s, "archive", "Why did we put this aside?");
  expect(inspect).toContain(revisit);
  expect(inspect).not.toContain(correction);
  expect(s.focus).toBe("root");
  expect(s.topics.find((t) => t.id === "archive")?.state).toBe("parked");
  const resumed = applyUser(s, { type: "resume", id: "archive" });
  expect(resumed.focus).toBe("archive");
  expect(resumed.routes?.archive?.scope).toBe("outside");
  expect(resumed.topics.find((t) => t.id === "tactic")?.summary).toBe(
    correction,
  );
});
