import type { Session, Change } from "@plane/protocol";
import type {
  Element as DomElement,
  HTMLInputElement as Field,
} from "happy-dom";
import { launch, html, tick } from "./bundle.ts";
import { test, expect } from "bun:test";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";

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

async function boot(session: Session, onAction: (b: Change) => Session) {
  const win = new Window({ url: "http://127.0.0.1:47371/" });
  const doc = win.document;
  doc.write(html.replace(/<script.*<\/script>/, "").replace(/<link[^>]*>/, ""));
  const posts: Change[] = [];
  const state = {
    sessions: [session],
    threads: [{ id: "th1", title: "T" }],
    warning: "",
  };
  const fetchMock = async (url: string, o?: { body: string }) => {
    if (url.startsWith("/api/context?"))
      return { ok: true, json: async () => ({ answer: "" }) };
    if (url.startsWith("/api/state"))
      return { ok: true, json: async () => structuredClone(state) };
    const b: Change = JSON.parse(o!.body);
    posts.push(b);
    const r = onAction(b);
    if (r.error) return { ok: false, status: 400, json: async () => r };
    state.sessions = [r];
    return { ok: true, json: async () => structuredClone(r) };
  };
  const sse: Events[] = [];
  class Events {
    onmessage!: () => void;
    onopen?: () => void;
    onerror?: () => void;
    constructor() {
      sse.push(this);
    }
  }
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
    win,
    doc,
    posts,
    state,
    sse,
    $: (s: string) => doc.querySelector<Field>(s)!,
    click: (el: DomElement | null) =>
      el!.dispatchEvent(new win.MouseEvent("click", { bubbles: true })),
  };
}

test("ticket options only draft; reply is explicit; draft kept until received; SSE keeps typing — drafting is not sending and updates must not erase typing", async () => {
  let s = base();
  const app = await boot(s, (b) => {
    if (b.action.type !== "reply") throw Error("Expected reply");
    s = {
      ...s,
      revision: s.revision + 1,
      busy: true,
      delivery: { id: b.action.id, text: b.action.text, status: "sending" },
    };
    return s;
  });
  const { $, click, posts, doc, win, state } = app;
  click($('[data-act="view"][data-v="moves"]'));
  const card = $('#moves [data-tk="q1"]');
  expect(card.textContent).toContain("Only you know the budget");
  expect(card.querySelector(".tk-opt.rec")!.textContent).toContain("Comfort");
  expect($('#moves [data-tk="q2"]')).toBeNull();
  click(card.querySelector('[data-act="opt"][data-v="1"]'));
  expect(posts.length).toBe(0);
  const ta = $('#moves [data-tk="q1"] textarea');
  expect(ta.value).toBe("I choose: Comfort.");
  ta.value = "I choose: Comfort. Max 3k.";
  ta.dispatchEvent(new win.Event("input", { bubbles: true }));

  app.sse[0].onmessage();
  await tick(150);
  expect($('#moves [data-tk="q1"] textarea').value).toBe(
    "I choose: Comfort. Max 3k.",
  );
  $('#moves [data-tk="q1"] form').dispatchEvent(
    new win.Event("submit", { bubbles: true, cancelable: true }),
  );
  $('#moves [data-tk="q1"] form').dispatchEvent(
    new win.Event("submit", { bubbles: true, cancelable: true }),
  );
  await tick();
  expect(posts.length).toBe(1);
  expect(posts[0].action).toEqual({
    type: "reply",
    id: "q1",
    text: "I choose: Comfort. Max 3k.",
  });
  expect(posts[0].revision).toBe(3);
  expect($('#moves [data-tk="q1"] .tk-st.sending')).not.toBeNull();
  expect($('#moves [data-tk="q1"] textarea').value).toBe(
    "I choose: Comfort. Max 3k.",
  );
  expect($('#moves [data-tk="q1"] button[type=submit]').disabled).toBe(true);

  state.sessions = [
    {
      ...s,
      busy: false,
      error: "T3 timed out",
      delivery: { ...s.delivery!, status: "failed" },
    },
  ];
  app.sse[0].onmessage();
  await tick(150);
  expect($('#moves [data-tk="q1"] .tk-st.failed').textContent).toContain(
    "T3 timed out",
  );
  expect($('#moves [data-tk="q1"] textarea').value).toBe(
    "I choose: Comfort. Max 3k.",
  );
  expect(posts.length).toBe(1);

  state.sessions = [
    {
      ...s,
      busy: false,
      delivery: {
        ...s.delivery!,
        status: "received",
        response: "Booked comfort options.",
      },
    },
  ];
  app.sse[0].onmessage();
  await tick(150);
  expect($('#moves [data-tk="q1"] .tk-resp').textContent).toBe(
    "Booked comfort options.",
  );
  expect($('#moves [data-tk="q1"] textarea').value).toBe("");
  expect(doc.querySelector('#moves [data-tk="q1"]')).not.toBeNull();
});

test("path preserves active work, pause and outstanding questions without exposing transcript or tokens — a context preview must preserve obligations without credentials", async () => {
  const s = base({
    followUp: {
      topic: "q1",
      task: "Check primary source",
      token: "do not copy",
      note: "",
      status: "sent",
    },
    history: [{ at: "", who: "user", topic: "root", text: "Hidden history" }],
    control: {
      mode: "pausing",
      signals: [
        {
          id: "pause",
          at: "",
          topic: "root",
          kind: "pause",
          text: "Save first",
          status: "queued",
        },
      ],
      owners: {},
    },
  });
  const { win, click, $, posts } = await boot(s, () => s);
  click($('#head [data-v="path"]'));
  const el = $('[data-policy="p1"]');
  el.value = "omit";
  el.dispatchEvent(new win.Event("change", { bubbles: true }));
  const text = $(".trail-preview textarea").value;
  for (const x of [
    "Save first",
    "pausing",
    "Check primary source",
    "Affects everything",
  ])
    expect(text).toContain(x);
  for (const x of ["do not copy", "Hidden history"])
    expect(text).not.toContain(x);
  expect(posts.length).toBe(0);
});

test("path v1 download matches the preview, including corrected route, side branch and outstanding decision — the exported route must match what the user reviewed", async () => {
  const s = base({
    id: "00000000-0000-4000-8000-000000000001",
    threadId: "00000000-0000-4000-8000-000000000002",
    title: "Synthetic detour",
    revision: 12,
    focus: "root",
    goal: {
      destination: "Choose one priority",
      boundary: "No archive import",
      checks: [],
    },
    brief: {
      phase: "",
      status: "Back on the main path",
      next: "Compare options",
      nextTicket: "decision",
      request: {
        question: "Which outcome matters most?",
        why: "Sets the priority",
        timing: "checkpoint",
        together: [],
      },
    },
    routes: {
      decision: {
        scope: "in",
        owner: "user",
        revisit: "",
        reason: "Your choice",
      },
    },
    decisions: {},
    requirements: [],
    history: [
      {
        at: "",
        who: "user",
        topic: "direction",
        text: "[edit] PRIVATE OLD WORDING",
      },
    ],
  });
  const root = { ...s.topics[0], question: "How can we reduce entry queues?" };
  const branch: Session["topics"][number] = {
    ...root,
    parent: "root",
    stance: "proposed",
  };
  s.topics = [
    root,
    {
      ...branch,
      id: "direction",
      question: "Which gate should open first?",
      summary: "Correction: a second gate is optional.",
    },
    {
      ...branch,
      id: "archive",
      question: "Check last season’s attendance?",
      summary: "The investigation found gaps. Import was not approved.",
    },
    {
      ...branch,
      id: "raw",
      parent: "archive",
      question: "PRIVATE QUESTION",
      summary: "PRIVATE BODY",
      source: "PRIVATE SOURCE",
    },
    {
      ...branch,
      id: "decision",
      question: "Which outcome matters most?",
      next: "Compare cost and throughput.",
    },
  ];
  const { win, click, $, posts } = await boot(s, () => s);
  let file: Blob | undefined,
    filename = "";
  Object.defineProperty(win.URL, "createObjectURL", {
    configurable: true,
    value: (blob: Blob) => {
      file = blob;
      return "blob:fixture";
    },
  });
  Object.defineProperty(win.URL, "revokeObjectURL", {
    configurable: true,
    value: () => {},
  });
  win.document.addEventListener("click", (e) => {
    const a = e.target;
    if (a instanceof win.HTMLAnchorElement) {
      e.preventDefault();
      filename = a.download;
    }
  });
  click($('#head [data-v="path"]'));
  click($('.trail [data-act="walk"][data-id="direction"]'));
  const download = async () => {
    file = undefined;
    click($('[data-act="export-path"]'));
    expect(filename).toBe("plane-path-r12.json");
    const raw = await file!.text();
    const data = JSON.parse(raw);
    expect(data.text).toBe($(".trail-preview textarea").value);
    expect(Object.keys(data).sort()).toEqual([
      "focus",
      "planeSessionId",
      "revision",
      "route",
      "schema",
      "text",
      "threadId",
      "topics",
    ]);
    expect(
      data.topics.every(
        (t: object) => Object.keys(t).sort().join(",") === "id,mode",
      ),
    ).toBeTrue();
    return { data, raw };
  };
  const { data, raw } = await download();
  expect(raw).not.toContain("PRIVATE");
  expect(data.route).toEqual(["root", "direction"]);
  expect(data.focus).toBe("root");
  expect(data.text).toContain("a second gate is optional");
  expect(data.text).toContain(
    "Decision (checkpoint): Which outcome matters most?",
  );
  expect(data.topics.map((x: { mode: string }) => x.mode)).toEqual([
    "keep",
    "keep",
    "brief",
    "omit",
    "brief",
  ]);
  const fixture = import.meta.dir + "/./fixtures/path-v1.json";
  if (process.env.WRITE_PATH_FIXTURE === "1") await Bun.write(fixture, raw);
  expect(data).toEqual(JSON.parse(readFileSync(fixture, "utf8")));
  click($('.trail [data-act="forks"][data-id="root"]'));
  const policy = $('[data-policy="archive"]');
  policy.value = "omit";
  policy.dispatchEvent(new win.Event("change", { bubbles: true }));
  const revised = await download();
  expect(revised.data.topics[2].mode).toBe("omit");
  expect(revised.raw).not.toContain("investigation found gaps");
  expect(posts).toHaveLength(0);
});

test("large sessions surface the latest branch without changing focus — returning should not require searching the whole map", async () => {
  const s = base();
  for (let i = 0; i < 30; i++)
    s.topics.push({ ...s.topics[1], id: "extra" + i, question: "Branch " + i });
  s.recentTopics = ["extra6"];
  const { click, $, posts } = await boot(s, () => {
    throw Error("Unexpected write");
  });
  expect($('#head [data-v="now"]').getAttribute("aria-pressed")).toBe("true");
  expect($("#map").hidden).toBe(true);
  const rows = $("#moves").querySelectorAll('[data-act="open-recent"]');
  expect(rows[0].textContent).toContain("Branch 6");
  expect(rows.length).toBeLessThanOrEqual(4);
  click(rows[0]);
  expect($("#map").hidden).toBe(false);
  expect(posts).toHaveLength(0);
});
