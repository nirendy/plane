import { expect, test } from "bun:test";
import type { Mark } from "@plane/domain/marks";
import type { Session } from "@plane/domain/session";
import type { ThreadRun } from "../src/ports";
import { paths } from "../src/coordination/marks";
import { pathReader } from "../src/coordination/reader";

const at = (second: number) =>
  new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
const open = (id: string, under = "root"): Mark => ({
  type: "open",
  id,
  question: `Which ${id}?`,
  under,
  detour: false,
});

function setup() {
  let saved: Session | undefined;
  let run: ThreadRun = { status: "completed", end: at(10), heard: at(0) };
  let now = 30;
  const heard: string[] = [];
  const reads: { after: string; until: string }[] = [];
  const readings = new Map<string, string>();
  const path = paths({
    sessions: () => (saved ? [saved] : []),
    latest: () => saved,
    write: (s) => (saved = s),
    undo: () => undefined,
    changes: () => [],
  });
  const save = (m: Mark, second = 0) =>
    path.save("main", m, { at: at(second), heard: run.heard });
  save(open("root"));
  return {
    save,
    reads,
    heard,
    get: () => saved!,
    turn: (change: Partial<ThreadRun>, second: number) => {
      run = { ...run, ...change };
      now = second;
    },
    follow: (ask: () => unknown) =>
      pathReader({
        path,
        read: () => run,
        said: (_, after, until) => {
          reads.push({ after, until });
          return [{ who: "user", text: "What about the garden?" }];
        },
        ask: async (prompt) => {
          heard.push(prompt);
          return { marks: ask() };
        },
        projects: async () => ["Garden / Plants: what grows where"],
        log: {
          until: (thread) => readings.get(thread) ?? "",
          save: (thread, until) => readings.set(thread, until),
        },
        clock: () => Date.parse(at(now)),
      })("main"),
  };
}

test("A reply sent while the model was reading was lost, and so were later automatic turns → read every turn once, from where the last reading ended", async () => {
  const { follow, turn, reads, get } = setup();
  const refused = await follow(() => {
    turn({ status: "running", end: null, heard: at(28) }, 36);
    return [
      open("hose"),
      { type: "handoff", id: "hose", bring: "Pick one." },
      { type: "close", id: "missing", outcome: "Done" },
      { type: "project", name: "Invented" },
      { type: "project", name: "Garden / Plants" },
    ];
  });
  expect(refused.join()).toMatch(/Unknown topic: missing.*Invented/);
  expect(get()).toMatchObject({ focus: "hose", group: "Garden / Plants" });

  turn({ status: "completed", end: at(50) }, 70);
  await follow(() => [{ type: "close", id: "hose", outcome: "The green one" }]);
  expect(get().topics[1].state).toBe("resolved");

  turn({ end: at(90) }, 110);
  await follow(() => []);
  await follow(() => []);
  expect(reads).toEqual([
    { after: "", until: at(10) },
    { after: at(10), until: at(50) },
    { after: at(50), until: at(90) },
  ]);
});

test("A late answer closed the topic opened meanwhile, and a failed call was never repeated → change nothing and read the turn again", async () => {
  const { follow, save, get, reads } = setup();
  save(open("alpha"));
  await follow(() => {
    save(open("beta"));
    return [{ type: "close", id: "alpha", outcome: "Done" }];
  });
  expect(get().topics.every((t) => t.state === "open")).toBe(true);
  const failed = await follow(() => {
    throw Error("rate limit");
  }).catch(String);
  expect(failed).toContain("rate limit");
  await follow(() => []);
  expect(reads.map((r) => r.until)).toEqual([at(10), at(10), at(10)]);
});

test("A merge the user still had to do disappeared → keep it until they reply", () => {
  const { save, get, turn } = setup();
  save(open("updates"));
  save(open("old-tools", "updates"));
  save({ type: "handoff", id: "old-tools", bring: "Merge it." }, 5);
  const leave: Mark[] = [
    { type: "close", id: "old-tools", outcome: "Done" },
    { type: "park", id: "old-tools", until: "Later" },
    { type: "delegate", id: "old-tools", thread: "helper", bring: "Look" },
  ];
  for (const m of leave) expect(() => save(m)).toThrow("not replied");
  expect(() =>
    save({ type: "close", id: "updates", outcome: "Installed" }),
  ).toThrow("Still open under updates: old-tools");
  turn({ heard: at(6) }, 30);
  expect(save(leave[0]).focus).toBe("updates");
  save({ type: "close", id: "updates", outcome: "Installed" });
  save({ type: "return", id: "old-tools" });
  expect(get().topics.map((t) => t.state)).toEqual(["open", "open", "open"]);
});
