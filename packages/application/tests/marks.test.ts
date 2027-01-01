import { expect, test } from "bun:test";
import { decisionEntries, type Mark } from "@plane/domain/marks";
import type { Session } from "@plane/domain/session";
import { paths } from "../src/coordination/marks";
import { outline } from "../src/coordination/outline";
import { pathView, waitingView } from "../src/coordination/view";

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
  const path = paths({
    sessions: () => (saved ? [saved] : []),
    latest: () => saved,
    write: (s) => {
      saved = s;
    },
    undo: () => undefined,
    changes: () => [],
  });
  return {
    save: (m: Mark, second = 0, heard = 0) =>
      path.save("main", m, { at: at(second), heard: at(heard) }),
    get: () => saved!,
  };
}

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

test("A topic was printed under the wrong parent → print each topic below its own", () => {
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

test("Requests the user still lacked disappeared under a closed topic, so later updates lost their context → keep the topic open until the request works", () => {
  const { save, get } = setup();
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
  save({ type: "want", label: "Pause a chat safely" });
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

test("The path displayed only the latest decision outcome → retain earlier choices, attribution and sources after a change", () => {
  const { save, get } = setup();
  save(open("root"));
  save(open("kiosk"));
  save({ type: "handoff", id: "kiosk", bring: "Choose an input method." });
  const pending = waitingView(get());
  type Entry = NonNullable<
    Session["decisionHistory"]
  >[number]["entries"][number];
  const screens: Entry = {
    at: at(2),
    kind: "option",
    by: "agent",
    text: "Suggest a touchscreen for more controls.",
    sources: [{ label: "Agent suggestion", url: "https://example.org/turn/2" }],
  };
  const buttons: Entry = {
    at: at(4),
    kind: "decision",
    by: "user",
    text: "Choose physical buttons so the kiosk works with gloves.",
    sources: [{ label: "User decision", url: "https://example.org/turn/4" }],
  };
  const evidence: Entry = {
    at: at(6),
    kind: "evidence",
    by: "external",
    text: "The accessibility trial found that voice controls worked better.",
    sources: [{ label: "Trial results", url: "https://example.org/trial" }],
  };
  const voice: Entry = {
    at: at(8),
    kind: "decision",
    by: "user",
    text: "Switch to voice controls based on the trial.",
    sources: [{ label: "User decision", url: "https://example.org/turn/8" }],
  };
  const record = (entries: unknown[]) =>
    save({
      type: "decision",
      decision: "input",
      title: "Choose kiosk input",
      entries: decisionEntries(entries),
    });
  record([screens, buttons]);
  record([voice]);
  const late = record([evidence]);
  expect(record([evidence, voice]).revision).toBe(late.revision);
  expect(() => record([{ ...voice, by: "agent" }])).toThrow("user");
  expect(get().decisionHistory).toEqual([
    {
      id: "input",
      title: "Choose kiosk input",
      entries: [screens, buttons, evidence, voice],
    },
  ]);
  expect(pathView(get())).not.toHaveProperty("decisionHistory");
  expect(waitingView(get())).toEqual(pending);
});
