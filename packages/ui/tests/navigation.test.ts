import type { Session } from "@plane/protocol";
import type {
  Element as DomElement,
  HTMLInputElement as Field,
} from "happy-dom";
import { launch, html, tick } from "./bundle.ts";
import { test, expect } from "bun:test";
import { Window } from "happy-dom";
import { planContext } from "../src/browser/context-draft";
import { tree } from "../src/browser/navigation";

function base(over: Partial<Session> = {}): Session {
  return {
    id: "s1",
    title: "Trip",
    group: "",
    threadId: "th1",
    revision: 3,
    focus: "root",
    busy: false,
    error: "",
    topics: [
      {
        id: "root",
        parent: null,
        question: "Where to go?",
        summary: "",
        kind: "question",
        state: "open",
        stance: "confirmed",
        next: "",
        source: "",
        importance: "normal",
      },
      {
        id: "p1",
        parent: "root",
        question: "Phase 2: pick dates",
        summary: "",
        kind: "action",
        state: "open",
        stance: "proposed",
        next: "",
        source: "",
        importance: "normal",
      },
      {
        id: "q1",
        parent: "p1",
        question: "Budget or comfort?",
        summary: "Affects everything",
        kind: "question",
        state: "open",
        stance: "proposed",
        next: "",
        source: "",
        importance: "high",
      },
      {
        id: "q2",
        parent: "root",
        question: "Inherited user?",
        summary: "",
        kind: "question",
        state: "open",
        stance: "proposed",
        next: "",
        source: "",
        importance: "normal",
      },
    ],
    history: [],
    routes: {
      q1: {
        scope: "in",
        owner: "user",
        reason: "Only you know the budget",
        revisit: "",
      },
    },
    decisions: {
      q1: {
        id: "q1",
        options: [
          { label: "Budget", tradeoff: "Cheaper, slower" },
          { label: "Comfort", tradeoff: "Costs 2x" },
        ],
        recommended: 1,
      },
    },
    brief: {
      phase: "p1",
      status: "Dates are blocked on budget",
      next: "Decide budget",
    },
    goal: {
      destination: "Book a trip",
      boundary: "No flights",
      checks: [{ label: "Dates fixed", evidence: "" }],
    },
    requirements: [{ label: "Under 2k", source: "Organizer", topic: null }],
    ...over,
  };
}

async function boot(session: Session) {
  const win = new Window({ url: "http://127.0.0.1:47371/" });
  const doc = win.document;
  doc.write(html.replace(/<script.*<\/script>/, "").replace(/<link[^>]*>/, ""));
  const state = {
    sessions: [session],
    threads: [{ id: "th1", title: "T" }],
    warning: "",
  };
  const fetchMock = async (url: string) => {
    if (url.startsWith("/api/context?"))
      return { ok: true, json: async () => ({ answer: "" }) };
    if (url.startsWith("/api/state"))
      return { ok: true, json: async () => structuredClone(state) };
    throw Error("Unexpected write");
  };
  class Events {}
  const globals = {
    window: win,
    document: doc,
    location: win.location,
    history: win.history,
    CSS: win.CSS ?? { escape: (v: string) => v.replace(/['"\\]/g, "\\$&") },
    localStorage: win.localStorage,
    EventSource: Events,
    fetch: fetchMock,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
    setTimeout,
    clearTimeout,
    Event: win.Event,
    MouseEvent: win.MouseEvent,
  };
  launch(globals);
  await tick();
  return {
    $: (s: string) => doc.querySelector<Field>(s)!,
    click: (el: DomElement | null) =>
      el!.dispatchEvent(new win.MouseEvent("click", { bubbles: true })),
  };
}

test("Collapsing older tickets hid the latest reply → keep the received answer visible on the ticket", async () => {
  const s = base({
    delivery: {
      id: "q1",
      text: "Comfort",
      status: "received",
      response: "Booked comfort options.",
    },
  });
  const { click, $ } = await boot(s);
  click($('[data-act="view"][data-v="moves"]'));
  expect($('#moves [data-tk="q1"] .tk-resp').textContent).toBe(
    "Booked comfort options.",
  );
});
test("Empty fields left stray separators in exported paths → join only populated details", () => {
  const s = base();
  s.topics[0].summary = "Corrected";
  const { text } = planContext(s, tree(s), {
    destination: () => "root",
    rule: () => "auto",
    threadInfo: () => {
      throw Error("Unexpected owner");
    },
  });
  expect(text.split("\n").find((line) => line.startsWith("Keep: "))).toEndWith(
    " — Corrected",
  );
});
