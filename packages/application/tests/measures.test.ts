import { expect, test } from "bun:test";
import { applyUser, applyAgent, newSession } from "@plane/domain/topics";
import { prompt } from "../src/coordination/prompt";
const start = newSession("fixture", "Choose a release", "Projects");
const branch = {
  ...start.topics[0]!,
  id: "branch",
  parent: "root",
  question: "Which demo?",
};
const topic = {
  ...branch,
  id: "idea",
  parent: "branch",
  question: "What about a second app?",
  kind: "idea" as const,
};
const goal = {
  destination: "Pick a demo to share",
  boundary: "No publishing",
  checks: [{ label: "Audience named", evidence: "" }],
};
const requirements = [
  { label: "Pick an audience", source: "Turn 1", topic: null },
  { label: "Demo", source: "Turn 2", topic: "branch" },
];
const session = applyAgent("2026-01-01T00:00:00Z", start, "root", {
  answer: "Try a private demo.",
  topics: [branch, topic],
  goal,
  requirements,
  routes: [
    {
      id: "branch",
      scope: "outside",
      owner: "user",
      reason: "Different release",
      revisit: "",
    },
  ],
});

test("the agent can suggest initial goals but cannot award credit or replace user scope — the agent cannot grade its own work", () => {
  const change = {
    answer: "Changed",
    topics: [],
    goal: {
      ...goal,
      checks: [{ label: "Passed", evidence: "Agent says yes" }],
    },
  };
  expect(() =>
    applyAgent("2026-01-01T00:00:00Z", start, "root", change),
  ).toThrow("evidence");
  const s = applyUser({ at: "2026-01-01T00:00:00Z", id: "fixture" }, session, {
    type: "route",
    id: "idea",
    route: {
      scope: "unclear",
      owner: "agent",
      reason: "Need a comparison",
      revisit: "",
    },
  });
  const after = applyAgent("2026-01-01T00:00:00Z", s, "root", {
    ...change,
    requirements: [],
    routes: [
      { id: "idea", scope: "in", owner: "user", revisit: "", reason: "" },
    ],
  });
  expect(after.goal).toEqual(goal);
  expect(after.requirements).toEqual(requirements);
  expect(after.routes?.idea).toEqual(s.routes?.idea);
  expect(() =>
    applyAgent("2026-01-01T00:00:00Z", s, "root", {
      answer: "skip",
      topics: [{ ...topic, state: "resolved" }],
    }),
  ).toThrow("routed");
  const p = prompt(after, "idea", "Clarify");
  expect(p).toContain("No publishing");
  expect(p).toContain("Need a comparison");
});

test("freeze before scoring; changes require a new round, with previous evidence preserved — changing the target must not rewrite earlier scores", () => {
  const scored = {
    ...goal,
    checks: [
      { label: "Audience named", evidence: "Organizer: Interview panel" },
    ],
  };
  expect(() =>
    applyUser({ at: "2026-01-01T00:00:00Z", id: "fixture" }, session, {
      type: "goal",
      goal: scored,
    }),
  ).toThrow("Agree");
  const agreed = applyUser(
    { at: "2026-01-01T00:00:00Z", id: "fixture" },
    session,
    { type: "agreeMeasures" },
  );
  expect(() =>
    applyUser({ at: "2026-01-01T00:00:00Z", id: "fixture" }, agreed, {
      type: "goal",
      goal: { ...scored, destination: "Easier goal" },
    }),
  ).toThrow("Revise");
  expect(() =>
    applyUser({ at: "2026-01-01T00:00:00Z", id: "fixture" }, agreed, {
      type: "coverage",
      requirements: [],
    }),
  ).toThrow("Revise");
  const linked = applyUser(
    { at: "2026-01-01T00:00:00Z", id: "fixture" },
    agreed,
    {
      type: "coverage",
      requirements: requirements.map((r) => ({ ...r, topic: "branch" })),
    },
  );
  const evaluated = applyUser(
    { at: "2026-01-01T00:00:00Z", id: "fixture" },
    linked,
    { type: "goal", goal: scored },
  );
  const draft = applyUser(
    { at: "2026-01-01T00:00:00Z", id: "fixture" },
    evaluated,
    { type: "reviseMeasures" },
  );
  expect(draft.agreedAt).toBeUndefined();
  expect(draft.goal?.checks[0].evidence).toBe("");
  expect(draft.measureHistory?.[0].goal).toEqual(scored);
  expect(draft.measureHistory?.[0].requirements).toEqual(linked.requirements);
});
