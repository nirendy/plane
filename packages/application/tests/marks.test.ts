import { expect, test } from "bun:test";
import type { Mark } from "@plane/domain/marks";
import type { Session } from "@plane/domain/session";
import { paths } from "../src/coordination/marks";
import { outline } from "../src/coordination/outline";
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
  let locked = false;
  const readings = new Map<string, string>();
  const reads: string[] = [];
  const path = paths({
    sessions: () => (saved ? [saved] : []),
    latest: () => saved,
    write: (s) => {
      if (locked) throw Error("database is locked");
      saved = s;
    },
    undo: () => undefined,
    changes: () => [],
  });
  return {
    save: (m: Mark, second = 0, heard = 0) =>
      path.save("main", m, { at: at(second), heard: at(heard) }),
    lock: (value: boolean) => (locked = value),
    reads,
    get: () => saved!,
    follow: (until: number, answer: () => Mark[], heard = 0) =>
      pathReader({
        path,
        heard: () => at(heard),
        said: (_, after) => {
          reads.push(`${after} → ${at(until)}`);
          return [
            {
              who: "user",
              text: "What about the garden?",
              at: at(until),
              number: until,
            },
          ];
        },
        ask: async () => ({ marks: answer() }),
        projects: () => Promise.reject(Error("no list")),
        permit: () => Promise.resolve(),
        log: {
          until: (thread) => readings.get(thread) ?? "",
          save: (turn) => readings.set(turn.thread, turn.until),
        },
        clock: () => Date.parse(at(until + 20)),
      })({ thread: "main", until: at(until) }),
  };
}

test("A reply sent while the model was reading was lost, and so were later automatic turns → read every turn once, from where the last reading ended", async () => {
  const { follow, reads, get } = setup();
  const problems = await follow(10, () => [
    open("root"),
    open("hose"),
    { type: "handoff", id: "hose", bring: "Pick one." },
    { type: "close", id: "missing", outcome: "Done" },
  ]);
  expect(problems.join()).toMatch(/no list.*Unknown topic: missing/);
  const close: Mark = { type: "close", id: "hose", outcome: "The green one" };
  await follow(50, () => [close], 28);
  expect(get().topics[1].state).toBe("resolved");
  await follow(90, () => [], 28);
  await follow(90, () => [], 28);
  expect(reads).toEqual([
    ` → ${at(10)}`,
    `${at(10)} → ${at(50)}`,
    `${at(50)} → ${at(90)}`,
  ]);
});

test("A late answer closed the wrong topic, and a failed call, a locked file or a missing main question ended the reading → change nothing and read the turn again", async () => {
  const { follow, save, lock, get, reads } = setup();
  const failure = (answer: () => Mark[]) => follow(10, answer).catch(String);
  lock(true);
  expect(await failure(() => [open("root")])).toContain("locked");
  lock(false);
  expect(await failure(() => [])).toContain("No main question");
  save(open("root"));
  save(open("alpha"));
  await follow(10, () => {
    save(open("beta"));
    return [{ type: "close", id: "alpha", outcome: "Done" }];
  });
  expect(get().topics.every((t) => t.state === "open")).toBe(true);
  await follow(10, () => []);
  expect(reads).toEqual(Array(4).fill(` → ${at(10)}`));
});

test("A merge the user still had to do disappeared, and an answered one kept waiting → keep it until they reply", () => {
  const { save, get } = setup();
  save(open("root"));
  save(open("updates"));
  save(open("old-tools", "updates"));
  save({ type: "handoff", id: "old-tools", bring: "Merge it." }, 5);
  const close: Mark = { type: "close", id: "old-tools", outcome: "Merged" };
  for (const m of [
    close,
    { type: "park", id: "old-tools", until: "Later" },
    { type: "delegate", id: "old-tools", thread: "helper", bring: "Look" },
  ] satisfies Mark[])
    expect(() => save(m, 6)).toThrow("not replied");
  expect(() =>
    save({ type: "close", id: "updates", outcome: "Installed" }, 6),
  ).toThrow("Still open under updates: old-tools");
  const back: Mark = { type: "return", id: "old-tools" };
  expect(save(back, 6).routes?.["old-tools"].owner).toBe("user");
  expect(save(back, 8, 7).routes?.["old-tools"].owner).toBe("agent");
  save(close, 8, 7);
  save({ type: "close", id: "updates", outcome: "Installed" }, 8, 7);
  save(back, 9, 7);
  expect(get().topics.map((t) => t.state)).toEqual(["open", "open", "open"]);
});

test("A topic was printed under the wrong parent, so the model misread the path → print each topic below its own", () => {
  const { save, get } = setup();
  for (const m of [open("root"), open("a"), open("b"), open("a1", "a")])
    save(m);
  expect(outline(get()).map((line) => line.split(" | ")[0])).toEqual([
    "root",
    "  a",
    "    a1",
    "  b",
  ]);
});

test("The reader closed a question the agent had just reopened → keep what the agent marked since the last reading, and fill in the rest", async () => {
  const { save, follow, get } = setup();
  await follow(10, () => [open("root"), open("hose"), open("tap")]);
  save({ type: "return", id: "hose" }, 20);
  const problems = await follow(30, () => [
    { type: "close", id: "hose", outcome: "The green one" },
    { type: "close", id: "tap", outcome: "Not broken" },
  ]);
  expect(problems).toContain("close: The agent marked hose itself.");
  expect(get().topics.map((t) => t.state)).toEqual([
    "open",
    "open",
    "resolved",
  ]);
  await follow(50, () => [
    { type: "close", id: "hose", outcome: "The green one" },
  ]);
  expect(get().topics[1].state).toBe("resolved");
});

test("A topic the agent only opened never reached the user, and one they answered at once kept waiting → fill in after an open mark or a reply", async () => {
  const { save, follow, get } = setup();
  await follow(10, () => [open("root")]);
  save(open("merge"), 20);
  await follow(30, () => [
    { type: "handoff", id: "merge", bring: "Merge it." },
  ]);
  expect(get().routes?.merge.owner).toBe("user");
  save({ type: "handoff", id: "merge", bring: "Merge it now." }, 40);
  await follow(
    60,
    () => [{ type: "close", id: "merge", outcome: "Merged" }],
    45,
  );
  expect(get().topics[1].state).toBe("resolved");
});

test("Requests the user still lacked disappeared under a closed topic, and later ones never reached the list → keep the topic open, and let the reader add what the agent missed", async () => {
  const { save, follow, get } = setup();
  save(open("root"));
  save(open("map"));
  save({ type: "want", label: "Correct the agent on the map" });
  const close: Mark = { type: "close", id: "map", outcome: "Agreed" };
  const check = (state: "partly" | "works"): Mark => ({
    type: "check",
    number: 1,
    check: { state, note: "On the map" },
  });
  save(check("partly"));
  expect(() => save(close)).toThrow("still lacks requests 1");
  save(check("works"));
  save(close);
  await follow(10, () => [{ type: "want", label: "Pause a chat safely" }]);
  expect(get().requirements?.map((r) => r.check?.state)).toEqual([
    "works",
    undefined,
  ]);
});

test("A mistaken handoff needed a reply before it could be taken back → correct the ask without answering it or settling its children", () => {
  const { save, get } = setup();
  save(open("root"));
  save(open("hose"));
  save({ type: "handoff", id: "hose", bring: "Approve it." }, 5);
  save(open("tap", "hose"), 6);
  save({ type: "handoff", id: "tap", bring: "Choose a tap." }, 7);
  save(
    {
      type: "revise",
      id: "hose",
      question: "How long should the hose be?",
      bring: "Choose the hose length.",
    },
    10,
  );
  expect(get().topics[1].question).toBe("How long should the hose be?");
  expect(get().topics[1].next).toBe("Choose the hose length.");
  expect(get().routes?.hose.asked).toBe(at(5));
  const withdraw: Mark = {
    type: "withdraw",
    id: "hose",
    reason: "Length is already in the plan.",
  };
  save(withdraw, 11);
  expect(get().routes?.hose.owner).toBe("agent");
  expect(get().topics[1].state).toBe("open");
  expect(get().routes?.tap.owner).toBe("user");
  expect(() => save(withdraw, 12)).toThrow("not waiting");
});

test("Correcting one handoff erased a shared blocker or user edit → protect the original decision", () => {
  const { save, get } = setup();
  save(open("root"));
  for (const id of ["hose", "tap"]) {
    save(open(id));
    save({ type: "handoff", id, bring: "Choose a size." }, 5);
  }
  const s = get();
  const withdraw = () =>
    save({ type: "withdraw", id: "hose", reason: "Size is listed." }, 10);
  s.brief = {
    phase: "Plan",
    status: "Waiting",
    next: "Order",
    nextTicket: "tap",
    request: {
      question: "Which size?",
      why: "Fit both",
      timing: "blocker",
      together: ["hose"],
    },
  };
  expect(withdraw).toThrow("decision");
  delete s.brief;
  s.topics[1].stance = "confirmed";
  expect(withdraw).toThrow("decision");
  s.topics[1].stance = "proposed";
  s.history.push({
    topic: "hose",
    who: "user",
    at: at(7),
    text: "Changed the owner",
  });
  expect(withdraw).toThrow("agent handoff");
  expect(() =>
    save({ type: "handoff", id: "hose", bring: "Repeat the request." }, 9),
  ).toThrow("agent handoff");
  s.history.push({
    topic: "hose",
    who: "agent",
    at: at(9),
    text: "[handoff] user: Repeat the request.",
  });
  expect(withdraw).toThrow("agent handoff");
  s.history.pop();
  s.history.pop();
  s.history.push({
    topic: "hose",
    who: "user",
    at: at(8),
    text: '[edit] {"question":"Which size?"}',
  });
  expect(withdraw).toThrow("user edit");
});
