import { expect, test } from "bun:test";
import type { Session } from "@plane/domain/session";
import type { ThreadRun } from "../src/ports";
import { marks } from "../src/coordination/marks";

function setup() {
  let saved: Session[] = [];
  let minute = 0;
  const runs = new Map<string, ThreadRun>();
  const at = (m: number) => new Date(Date.UTC(2026, 0, 1, 0, m)).toISOString();
  const run = (id: string, change: Partial<ThreadRun> = {}) =>
    runs.set(id, {
      title: id,
      status: "completed",
      end: at(1),
      heard: { id: "one", at: at(0), count: 1 },
      ...change,
    });
  const path = marks(
    {
      sessions: () => saved,
      latest: (id) => saved.find((s) => s.id === id),
      write: (s) => {
        saved = [s, ...saved.filter((old) => old.id !== s.id)];
      },
      undo: () => undefined,
      changes: () => [],
    },
    (id) => runs.get(id) ?? null,
    () => at(minute),
  );
  const asked = new Set<string>();
  const sent: string[] = [];
  return {
    run,
    at,
    sent,
    path,
    time: (m: number) => (minute = m),
    get: () => saved[0],
    save: (m: Parameters<typeof path.save>[1]) => path.save("main", m),
    check: (deliver = true) =>
      path.check(
        ["main"],
        {
          asked: (_, key) => asked.has(key),
          add: (_, keys) => keys.forEach((k) => asked.add(k)),
          drop: (_, keys) => keys.forEach((k) => asked.delete(k)),
        },
        async (_, text) => {
          if (deliver) sent.push(text);
          return deliver;
        },
      ),
  };
}

test("A closed branch hid questions that were still open → settle each one and return to the main path", () => {
  const { save, get } = setup();
  save({ type: "open", question: "Which layout?" });
  save({ type: "open", question: "Try a side idea", detour: true });
  save({ type: "open", question: "Detail" });
  expect(get().routes?.detail.scope).toBe("outside");
  expect(() =>
    save({ type: "close", id: "try-a-side-idea", outcome: "Rejected" }),
  ).toThrow("detail");
  expect(() => save({ type: "close", id: "2", outcome: "Answered" })).toThrow(
    "Open: try-a-side-idea, detail",
  );
  save({ type: "close", outcome: "Answered" });
  expect(get().focus).toBe("try-a-side-idea");
  save({ type: "park", id: "try-a-side-idea", until: "After the trial" });
  expect(get().focus).toBe("root");
  expect(() => save({ type: "close", id: "root", outcome: "Done" })).toThrow(
    "belongs to the user",
  );
  save({ type: "return", id: "try-a-side-idea" });
  expect(get().topics.map((t) => t.state)).toEqual([
    "open",
    "open",
    "resolved",
  ]);
  expect(get().history.map((h) => h.text)).toContain("[close] Answered");
});

test("The agent settled a decision before the user replied → wait for a later message", () => {
  const { save, run, time, at } = setup();
  run("main");
  save({ type: "open", question: "Main" });
  save({ type: "open", question: "Pick a color" });
  time(5);
  save({ type: "handoff", id: "pick-a-color", to: "user", bring: "Red?" });
  const close = () =>
    save({ type: "close", id: "pick-a-color", outcome: "Red" });
  expect(close).toThrow("not replied");
  run("main", { heard: { id: "two", at: at(6), count: 2 } });
  expect(close().focus).toBe("root");
});

test("A turn ended with no mark or used an unread result → ask once, and never about an automatic turn", async () => {
  const { save, run, time, at, sent, check } = setup();
  run("main");
  save({ type: "open", question: "Main" });
  run("main", { heard: { id: "two", at: at(2), count: 2 }, end: at(3) });
  time(4);
  await check(false);
  expect(sent).toEqual([]);
  await check();
  await check();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("Nothing was marked");
  run("main", { heard: { id: "two", at: at(2), count: 2 }, end: at(5) });
  time(6);
  await check();
  expect(sent).toHaveLength(1);

  run("helper", { end: null });
  save({ type: "open", question: "Review it" });
  save({ type: "handoff", id: "review-it", to: "helper", bring: "Findings" });
  expect(() =>
    save({ type: "close", id: "review-it", outcome: "Fine" }),
  ).toThrow("still running");
  run("helper", { end: at(7) });
  run("main", { heard: { id: "two", at: at(2), count: 2 }, end: at(7) });
  time(8);
  await check();
  expect(sent[1]).toContain('"helper" finished');
  save({ type: "close", id: "review-it", outcome: "Fixed both findings" });
  run("main", { heard: { id: "two", at: at(2), count: 2 }, end: at(9) });
  time(10);
  await check();
  expect(sent).toHaveLength(2);
});

test("A conversation without a path was never checked → ask once to start one, from the second message", async () => {
  const { save, run, time, at, sent, path, check } = setup();
  run("main", { end: at(1) });
  time(2);
  await check();
  expect(sent).toEqual([]);
  run("main", { heard: { id: "two", at: at(3), count: 2 }, end: at(4) });
  time(5);
  await check();
  await check();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("no path yet");
  save({ type: "open", question: "Main" });
  await check();
  expect(sent).toHaveLength(1);
  expect(path.waiting()).toEqual([]);
  save({ type: "open", question: "Pick a color" });
  save({ type: "handoff", to: "user", bring: "Choose red or blue." });
  expect(path.waiting()[0]).toMatchObject({
    thread: "main",
    topics: [{ next: "Choose red or blue." }],
  });
});

test("Closing a parent also closed a merge the user still had to do → keep it until they did it", () => {
  const { save, get } = setup();
  save({ type: "open", question: "Main" });
  save({ type: "open", question: "Track updates" });
  save({ type: "open", question: "Remove old tools" });
  save({ type: "handoff", to: "user", bring: "Merge pull request 8." });
  for (const type of ["close", "park"] as const)
    expect(() =>
      save(
        type === "close"
          ? { type, id: "track-updates", outcome: "Installed", all: true }
          : { type, id: "track-updates", until: "Later", all: true },
      ),
    ).toThrow("remove-old-tools (Merge pull request 8.)");
  expect(get().topics.every((t) => t.state === "open")).toBe(true);
});

test("A path kept no project, so chats could not be connected → join one at the start or later", () => {
  const { save, get } = setup();
  save({ type: "open", question: "Main", project: "Garden / Water" });
  expect(get().group).toBe("Garden / Water");
  save({ type: "open", question: "Which hose?" });
  save({ type: "project", name: "House" });
  expect(get()).toMatchObject({ group: "House", focus: "which-hose" });
});
