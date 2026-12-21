import { expect, test } from "bun:test";
import { applyAgent, applyUser, newSession } from "../../src/domain/topics";
import type { Topic } from "../../src/domain/session";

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

for (const stance of ["confirmed", "rejected"] as const) {
  test(`only the user can set or reverse ${stance} — a proposal must not impersonate a user decision`, () => {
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

test("invalid agent batches and targets fail without changing the session — one invalid edit must not corrupt the map", () => {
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
