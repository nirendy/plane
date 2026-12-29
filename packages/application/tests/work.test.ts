import { expect, test } from "bun:test";
import type { Mark } from "@plane/domain/marks";
import type { Session, Step } from "@plane/domain/session";
import { mark, start } from "@plane/domain/marks";
import { pathView, waitingView } from "../src/coordination/view";
import { projectsView } from "../src/coordination/tasks";
import { reconcilePulls, stepsView, type Work } from "../src/coordination/work";

const at = (minute: number) =>
  new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const step = (
  id: string,
  visits: number[],
  more: Partial<Step> = {},
): Step => ({
  id,
  label: id,
  note: `The ${id}`,
  role: "main",
  from: null,
  state: "open",
  topics: [],
  visits: visits.map((message) => ({ message, at: at(message) })),
  ...more,
});
const chat = (thread: string, marks: Mark[]): Session =>
  marks.reduce(
    (s, m) => mark(s, m, { at: at(9), heard: at(8) }),
    start(thread, thread, "Water the garden", at(0)),
  );
const work = (title: string, minute: number): Work => ({
  title,
  uses: [],
  chats: [],
  links: [
    {
      kind: "pr",
      project: "garden",
      label: "#1",
      title: "Add a hose",
      url: "https://git.example/me/garden/pull/1",
      state: "open",
      at: at(minute),
    },
  ],
});

test("Draft and conflicting pulls appeared under requests to merge → keep the links, not the prompts", () => {
  const row = (ready?: boolean) => {
    const w = work("Garden", 1);
    if (ready !== undefined) w.links[0].ready = ready;
    return {
      session: chat(String(ready), [
        {
          type: "open",
          id: "hose",
          question: "Which?",
          under: "root",
          detour: false,
        },
        { type: "handoff", id: "hose", bring: "Merge garden #1." },
      ]),
      work: w,
    };
  };
  const task = (...chats: ReturnType<typeof row>[]) =>
    projectsView(reconcilePulls(chats))[0].tasks[0];
  const draft = row(false);
  expect(waitingView(draft.session, draft.work)).toEqual([]);
  expect(pathView(draft.session, draft.work).topics[0].state).not.toBe("waits");
  const unknown = row();
  expect(waitingView(unknown.session, unknown.work)[0].answers).toEqual([]);
  unknown.session.topics[1].next = "Merge garden #1";
  expect(waitingView(unknown.session, unknown.work)[0].answers).toEqual([]);
  expect(task(row(false)).needsYou).toBe(false);
  expect(task(row()).needsYou).toBe(false);
  expect(task(row(true)).needsYou).toBe(true);
  expect(task(row(true), row()).needsYou).toBe(true);
  expect(task(row(), row(true)).needsYou).toBe(true);
  expect(task(row(true), row(false)).needsYou).toBe(false);
  expect(task(row(false), row(true)).needsYou).toBe(false);
  const merged = row();
  merged.work.links[0].state = "merged";
  const partial = row(false);
  partial.work.links[0].state = "unknown";
  merged.work.links[0].url += "/";
  expect(waitingView(unknown.session, merged.work)).toEqual([]);
  for (const other of [draft, merged, partial]) {
    const [first] = reconcilePulls([row(true), other]);
    const [, last] = reconcilePulls([other, row(true)]);
    expect(waitingView(last.session, last.work)).toEqual([]);
    expect(waitingView(first.session, first.work)).toEqual([]);
    expect(pathView(first.session, first.work).topics[0].state).not.toBe(
      "waits",
    );
  }
});

test("Work done on a side way showed at the main step before it, and steps the user had passed stayed open → follow each visit and close what was passed", () => {
  const steps = [
    step("hose", [1, 5]),
    step("fence", [3], { role: "side", from: "unknown" }),
    step("pump", []),
  ];
  const s = chat("a", [{ type: "steps", steps, whole: true }]);
  const shown = (minute: number) =>
    stepsView(s, work("A", minute)).filter((x) => x.links.length)[0].id;
  expect([2, 3, 4, 6].map(shown)).toEqual(["hose", "fence", "fence", "hose"]);
  expect(stepsView(s, work("A", 2))[1].from).toBe("hose");
  const later = mark(
    s,
    { type: "steps", steps: [step("tap", [7])], whole: false },
    { at: at(9), heard: null },
  );
  expect(
    stepsView(later, work("A", 2)).map((x) => [x.id, x.state, x.now]),
  ).toEqual([
    ["hose", "done", false],
    ["fence", "open", false],
    ["tap", "open", true],
    ["pump", "done", false],
  ]);
});

test("A merged pull still asked for a merge → clear just the verified action in every view", () => {
  const ticket = (bring: string) =>
    chat("a", [
      {
        type: "open",
        id: "hose",
        question: "Which hose?",
        under: "root",
        detour: false,
      },
      { type: "handoff", id: "hose", bring },
    ]);
  const w = work("A", 1);
  const pull = w.links[0];
  pull.ready = true;
  const needs = (session: Session) =>
    projectsView([{ session, work: w }]).flatMap((p) =>
      p.tasks.filter((t) => t.needsYou).map((t) => t.kind),
    );
  expect(needs(chat("a", []))).toEqual([]);
  expect(needs(ticket("Merge garden #1."))).toEqual(["pr"]);
  expect(needs(ticket("Merge garden #1. It costs more."))).toEqual([
    "question",
  ]);
  pull.state = "merged";
  const session = ticket("Review the garden PR. Merge garden #1.");
  expect(pathView(session, w).topics[0].state).not.toBe("waits");
  expect(waitingView(session, w)).toEqual([]);
  expect(projectsView([{ session, work: w }]).flatMap((p) => p.tasks)).toEqual(
    [],
  );
  const question = ticket("Any length?");
  question.topics[1].next = "";
  question.topics[1].question = "Merge garden #1.";
  expect(waitingView(question, w)[0].answers).toEqual([]);
  expect(waitingView(question, w)).toHaveLength(1);
  expect(pathView(question, w).topics[0].state).toBe("waits");
  expect(
    projectsView([{ session: question, work: w }]).flatMap((p) =>
      p.tasks.map((t) => t.kind),
    ),
  ).toContain("question");
  const mixed = ticket("Merge garden #1. Merge garden #12.");
  expect(waitingView(mixed, w)[0].request).toBe("Merge garden #12.");
  expect(pathView(mixed, w).topics[0].note).toBe("Merge garden #12.");
  expect(
    projectsView([{ session: mixed, work: w }]).flatMap((p) =>
      p.tasks.map((t) => t.kind),
    ),
  ).toContain("question");
  const ordered = ticket("Merge garden #12. Merge garden #1. Then deploy it.");
  const text = waitingView(ordered, w)[0].request;
  expect(text).toMatch(/#12\..*#1 .*deploy it/);
  const deploy = ticket("Merge garden #1. Then deploy it.");
  expect(waitingView(deploy, w)[0].request).toContain("deploy it");
  w.links.push({
    ...pull,
    url: "https://git.example/other/garden/pull/1",
    state: "open",
  });
  expect(waitingView(session, w)).toHaveLength(1);
  expect(waitingView(ticket("Merge me/garden #1."), w)).toEqual([]);
  expect(waitingView(ticket("Merge garden #1."))).toHaveLength(1);
});

test("One pull request showed once for each chat and again as a question to merge it → list it once with every chat", () => {
  const session = (thread: string) =>
    chat(thread, [
      {
        type: "open",
        id: "hose",
        question: "Which?",
        under: "root",
        detour: false,
      },
      { type: "handoff", id: "hose", bring: "Merge garden #1." },
    ]);
  const [garden] = projectsView([
    { session: session("a"), work: work("A", 1) },
    { session: session("b"), work: work("B", 2) },
  ]);
  expect(garden.tasks).toHaveLength(1);
  expect(garden.tasks[0].threads.map((t) => t.title)).toEqual(["A", "B"]);
});

test("Changing topics hid a missing request → show its step until the request works", () => {
  const s = chat("a", [
    {
      type: "open",
      id: "water",
      under: "root",
      question: "Water?",
      detour: false,
    },
    { type: "want", label: "Water the beans" },
    { type: "check", number: 1, check: { state: "partly", note: "Only half" } },
    {
      type: "steps",
      steps: [step("hose", [1], { topics: ["water"] }), step("tap", [2])],
      whole: true,
    },
  ]);
  const hose = (session: Session) => stepsView(session, work("A", 2))[0];
  expect(hose(s).state).toBe("open");
  expect(hose(s).now).toBe(false);
  const done = mark(
    s,
    {
      type: "check",
      number: 1,
      check: { state: "works", note: "All watered" },
    },
    { at: at(10), heard: null },
  );
  expect(hose(done).state).toBe("done");
});
