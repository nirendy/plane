import { expect, test } from "bun:test";
import { applyAgent, applyUser, newSession } from "../src/domain/topics";
import type { Action, Topic } from "../src/domain/session";

const start = newSession("How to build a kite?", "Workshop", "test-thread");
const root = start.topics[0]!;
const tangent: Topic = {
  ...root,
  id: "wind",
  parent: root.id,
  question: "What makes wind?",
};
const leaf: Topic = {
  ...tangent,
  id: "heat",
  parent: tangent.id,
  question: "How does heating affect air?",
};
const branch = applyAgent(start, root.id, {
  answer: "Explore wind.",
  topics: [leaf, tangent],
});

test("tangent, correction, return and late answer preserve focus and the correction", () => {
  const focused = applyUser(branch, { type: "focus", id: tangent.id });
  const asked = applyUser(focused, {
    type: "ask",
    id: leaf.id,
    text: "Explain heating.",
  });
  expect(asked.focus).toBe(tangent.id);
  expect(asked.history.at(-1)).toMatchObject({
    who: "user",
    topic: leaf.id,
    text: "Explain heating.",
  });
  const corrected = applyUser(asked, {
    type: "edit",
    id: tangent.id,
    patch: { summary: "Only consider steady wind." },
  });
  const returned = applyUser(corrected, { type: "focus", id: root.id });
  const pending = { ...returned, busy: true, error: "test" };
  const update = { ...leaf, summary: "Warm air rises." };
  const done = applyAgent(pending, leaf.id, {
    answer: "Air expands.",
    topics: [update],
  });
  expect(done).toMatchObject({
    focus: root.id,
    busy: true,
    error: "test",
    revision: 6,
  });
  expect(done.history.at(-1)).toMatchObject({
    who: "agent",
    topic: leaf.id,
    text: "Air expands.",
  });
  expect(done.topics).toEqual([
    root,
    update,
    { ...tangent, summary: "Only consider steady wind." },
  ]);
  update.summary = "changed externally";
  expect(done.topics[1]!.summary).toBe("Warm air rises.");
  expect(branch.topics).toEqual([root, leaf, tangent]);
  expect(() =>
    applyAgent(done, root.id, { answer: "Oops", topics: [leaf, tangent] }),
  ).toThrow(/edit/);
  expect(done.topics[1]!.summary).toBe("Warm air rises.");
});

test("focus and ask do not lock even if the message looks like an edit", () => {
  const focused = applyUser(branch, { type: "focus", id: tangent.id });
  const asked = applyUser(focused, {
    type: "ask",
    id: tangent.id,
    text: "[edit] {}",
  });
  const changed = { ...tangent, summary: "Moving air" };
  expect(
    applyAgent(asked, root.id, { answer: "OK", topics: [changed] }).topics,
  ).toContainEqual(changed);
});

test("reframing requires a separate proposal; root metadata can change", () => {
  const question = "Should we build a glider instead?";
  expect(() =>
    applyAgent(start, root.id, {
      answer: "Try this",
      topics: [{ ...root, question }],
    }),
  ).toThrow(/reframe/);
  const alternative = { ...tangent, id: "glider", question };
  const updated = { ...root, next: "Compare designs" };
  const result = applyAgent(start, root.id, {
    answer: "Try this",
    topics: [alternative, updated],
  });
  expect(result.topics).toEqual([updated, alternative]);
  expect(result.focus).toBe(root.id);
});

for (const stance of ["confirmed", "rejected"] as const) {
  test(`only the user can set or reverse ${stance}`, () => {
    const decision = { ...tangent, stance };
    for (const s of [start, branch]) {
      expect(() =>
        applyAgent(s, root.id, { answer: "No", topics: [decision] }),
      ).toThrow();
    }
    const edited = applyUser(branch, {
      type: "edit",
      id: tangent.id,
      patch: { stance },
    });
    expect(edited.topics).toContainEqual(decision);
    expect(() =>
      applyAgent(edited, root.id, { answer: "No", topics: [tangent] }),
    ).toThrow();
  });
}

test("invalid agent batches and targets fail without changing the session", () => {
  const before = structuredClone(branch);
  const invalid: Topic[][] = [
    [leaf, leaf],
    [{ ...root, parent: tangent.id }],
    [{ ...tangent, parent: leaf.id }],
    [{ ...leaf, parent: null }],
    [{ ...leaf, parent: "missing" }],
    [{ ...leaf, id: "" }],
    [{ ...leaf, parent: leaf.id }],
    [{ ...leaf, question: " " }],
    [{ id: "partial" } as Topic],
  ];
  for (const topics of invalid)
    expect(() =>
      applyAgent(branch, root.id, { answer: "No", topics }),
    ).toThrow();
  expect(() =>
    applyAgent(branch, "missing", { answer: "No", topics: [] }),
  ).toThrow();
  expect(branch).toEqual(before);
});

test("draft grouping and manual add create new revisions", () => {
  const draft = newSession("Paper kite", "");
  expect(draft).toMatchObject({
    threadId: null,
    revision: 0,
    busy: false,
    error: "",
  });
  const grouped = applyUser(draft, { type: "group", group: "Crafts" });
  const added = applyUser(grouped, {
    type: "add",
    parent: draft.focus,
    question: "Which paper?",
  });
  expect(added).toMatchObject({
    group: "Crafts",
    revision: 2,
    focus: added.topics[1]!.id,
  });
  expect(added.topics[1]).toMatchObject({
    parent: draft.focus,
    question: "Which paper?",
  });
  expect(draft.topics).toHaveLength(1);
});

test("invalid user references, malformed edits and parent-managed actions fail", () => {
  const invalid: Action[] = [
    { type: "undo" },
    { type: "create", title: "Test", group: "" },
    { type: "focus", id: "missing" },
    { type: "ask", id: "missing", text: "Test" },
    { type: "add", parent: "missing", question: "Test" },
    { type: "edit", id: "missing", patch: { summary: "Test" } },
    { type: "edit", id: root.id, patch: { parent: leaf.id } },
    { type: "edit", id: tangent.id, patch: { parent: leaf.id } },
    { type: "edit", id: leaf.id, patch: { parent: "missing" } },
    { type: "edit", id: leaf.id, patch: { id: "new" } } as unknown as Action,
    {
      type: "edit",
      id: leaf.id,
      patch: { kind: "invalid" },
    } as unknown as Action,
  ];
  for (const action of invalid)
    expect(() => applyUser(branch, action)).toThrow();
});
