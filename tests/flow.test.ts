import { expect, test } from "bun:test";
import { applyUser, applyAgent, newSession } from "../src/domain/topics";
import { prompt } from "../src/application/prompt";
const start = newSession("Choose a release", "Projects");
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
const session = applyAgent(start, "root", {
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

test("parking returns to parent; resuming preserves inherited scope and never sends", () => {
  const s = applyUser(session, { type: "focus", id: "idea" });
  const later = applyUser(s, {
    type: "later",
    id: "idea",
    revisit: "After a customer asks",
  });
  expect(later.focus).toBe("branch");
  expect(later.routes?.idea).toMatchObject({
    scope: "outside",
    owner: "none",
    revisit: "After a customer asks",
  });
  const resumed = applyUser(later, { type: "resume", id: "idea" });
  expect(resumed.focus).toBe("idea");
  expect(resumed.routes?.idea).toMatchObject({ scope: "outside", revisit: "" });
  expect(resumed.topics[2].state).toBe("open");
  expect(resumed.busy).toBe(false);
});

test("answers and topic counts do not close gaps, confer approval or achieve goals", () => {
  const s = applyUser(session, {
    type: "answer",
    id: "branch",
    text: "Use the small demo.",
  });
  expect(s.topics[1]).toMatchObject({ state: "resolved", stance: "proposed" });
  expect(s.history.at(-1)?.text).toContain("small demo");
  const more = applyUser(s, {
    type: "add",
    parent: "root",
    question: "A new angle?",
  });
  expect(more.goal?.checks[0].evidence).toBe("");
  expect(more.requirements?.[0].topic).toBeNull();
  const checked = applyUser(applyUser(more, { type: "agreeMeasures" }), {
    type: "goal",
    goal: {
      ...goal,
      checks: [{ label: "Audience named", evidence: "Interview panel" }],
    },
  });
  expect(checked.goal?.checks[0].evidence).toBe("Interview panel");
  expect(checked.requirements).toEqual(requirements);
  expect(() =>
    applyUser(s, {
      type: "coverage",
      requirements: [{ ...requirements[0], topic: "missing" }],
    }),
  ).toThrow("unknown topic");
  expect(() =>
    applyUser(s, {
      type: "coverage",
      requirements: [...requirements, ...requirements],
    }),
  ).toThrow("Duplicate");
});

test("the agent can suggest initial goals but cannot award credit or replace user scope", () => {
  const change = {
    answer: "Changed",
    topics: [],
    goal: {
      ...goal,
      checks: [{ label: "Passed", evidence: "Agent says yes" }],
    },
  };
  expect(() => applyAgent(start, "root", change)).toThrow("evidence");
  const s = applyUser(session, {
    type: "route",
    id: "idea",
    route: {
      scope: "unclear",
      owner: "agent",
      reason: "Need a comparison",
      revisit: "",
    },
  });
  const after = applyAgent(s, "root", {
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
    applyAgent(s, "root", {
      answer: "skip",
      topics: [{ ...topic, state: "resolved" }],
    }),
  ).toThrow("routed");
  const p = prompt(after, "idea", "Clarify");
  expect(p).toContain("No publishing");
  expect(p).toContain("Need a comparison");
});

test("freeze before scoring; changes require a new round, with previous evidence preserved", () => {
  const scored = {
    ...goal,
    checks: [
      { label: "Audience named", evidence: "Organizer: Interview panel" },
    ],
  };
  expect(() => applyUser(session, { type: "goal", goal: scored })).toThrow(
    "Agree",
  );
  const agreed = applyUser(session, { type: "agreeMeasures" });
  expect(() =>
    applyUser(agreed, {
      type: "goal",
      goal: { ...scored, destination: "Easier goal" },
    }),
  ).toThrow("Revise");
  expect(() =>
    applyUser(agreed, { type: "coverage", requirements: [] }),
  ).toThrow("Revise");
  const linked = applyUser(agreed, {
    type: "coverage",
    requirements: requirements.map((r) => ({ ...r, topic: "branch" })),
  });
  const evaluated = applyUser(linked, { type: "goal", goal: scored });
  const draft = applyUser(evaluated, { type: "reviseMeasures" });
  expect(draft.agreedAt).toBeUndefined();
  expect(draft.goal?.checks[0].evidence).toBe("");
  expect(draft.measureHistory?.[0].goal).toEqual(scored);
  expect(draft.measureHistory?.[0].requirements).toEqual(linked.requirements);
});

test("session involvement is human-controlled and applies to asks and replies", () => {
  const low = applyUser(session, { type: "involvement", value: "blockers" });
  expect(session.involvement).toBeUndefined();
  expect(low.routes).toEqual(session.routes);
  expect(prompt(low, "branch", "hi")).toContain("Blockers only");
  expect(prompt(low, "branch", "hi", true)).toContain("Blockers only");
  expect(prompt(session, "branch", "hi")).toContain("Checkpoints:");
  expect(() =>
    applyUser(session, { type: "involvement", value: "auto" as any }),
  ).toThrow("Invalid involvement");
  expect(
    applyAgent(low, "branch", {
      answer: "ok",
      topics: [],
      involvement: "hands-on",
    } as any).involvement,
  ).toBe("blockers");
});
