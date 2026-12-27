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
  const prompts: string[] = [];
  const reply = (type: string, change: object = {}) => ({
    do: type,
    id: null,
    text: null,
    under: null,
    detour: false,
    ...change,
  });
  return {
    run,
    at,
    prompts,
    path,
    reply,
    time: (m: number) => (minute = m),
    get: () => saved[0],
    save: (m: Parameters<typeof path.save>[1]) => path.save("main", m),
    check: (...answer: object[]) =>
      path.check(
        ["main"],
        {
          asked: (_, key) => asked.has(key),
          add: (_, keys) => keys.forEach((k) => asked.add(k)),
        },
        () => [{ who: "user", text: "What about the garden?" }],
        (prompt) => {
          prompts.push(prompt);
          return Promise.resolve({ marks: answer });
        },
        () => Promise.resolve(["Garden / Plants: what grows where"]),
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

test("Each check added a message and a turn to the conversation → read an unmarked turn once, outside it", async () => {
  const { save, run, time, at, prompts, check, get, reply } = setup();
  run("main");
  save({ type: "open", question: "Main" });
  run("main", { heard: { id: "two", at: at(2), count: 2 }, end: at(3) });
  time(4);
  const problems = await check(
    reply("open", { id: "tools", text: "Which hose?", detour: true }),
    reply("handoff", { id: "tools", text: "Pick one." }),
    reply("close", { id: "missing", text: "Done" }),
  );
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("Unknown topic: missing");
  expect(prompts[0]).toContain("What about the garden?");
  expect(get()).toMatchObject({
    focus: "which-hose",
    routes: { "which-hose": { scope: "outside", owner: "user" } },
  });
  await check();
  expect(prompts).toHaveLength(1);

  run("helper", { end: null });
  save({ type: "open", question: "Review it" });
  save({ type: "handoff", id: "review-it", to: "helper", bring: "Findings" });
  expect(() =>
    save({ type: "close", id: "review-it", outcome: "Fine" }),
  ).toThrow("still running");
  run("helper", { end: at(7) });
  run("main", { heard: { id: "two", at: at(2), count: 2 }, end: at(7) });
  time(8);
  await check(reply("close", { id: "review-it", text: "Fixed both findings" }));
  expect(prompts[1]).toContain('"helper" finished');
  expect(get().topics.at(-1)?.state).toBe("resolved");
});

test("A conversation without a path stayed out of every project → start one and join a known project only", async () => {
  const { save, run, time, at, path, check, get, reply } = setup();
  run("main", { end: at(1) });
  time(2);
  await check(
    reply("open", { text: "Main" }),
    reply("project", { text: "Invented" }),
    reply("project", { text: "Garden / Plants" }),
  );
  expect(get()).toMatchObject({ title: "Main", group: "Garden / Plants" });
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
