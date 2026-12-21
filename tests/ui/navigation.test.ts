import { browserCode } from "./bundle.js";
import { test, expect } from "bun:test";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";

const PUB = import.meta.dir + "/../../src/web/";
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function base(over: any = {}) {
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

async function boot(session: any, onAction: (b: any) => any) {
  const win = new Window({ url: "http://127.0.0.1:47371/" });
  const doc = win.document;
  doc.write(
    readFileSync(PUB + "index.html", "utf8")
      .replace(/<script.*<\/script>/, "")
      .replace(/<link[^>]*>/, ""),
  );
  const posts: any[] = [];
  const state = {
    sessions: [session],
    threads: [{ id: "th1", title: "T" }],
    warning: "",
  };
  (win as any).fetch = async (url: string, o?: any) => {
    if (url.startsWith("/api/context?"))
      return { ok: true, json: async () => ({ answer: "" }) };
    if (url.startsWith("/api/state"))
      return { ok: true, json: async () => structuredClone(state) };
    const b = JSON.parse(o.body);
    posts.push(b);
    const r = onAction(b);
    if (r.error) return { ok: false, status: 400, json: async () => r };
    state.sessions = [r];
    return { ok: true, json: async () => structuredClone(r) };
  };
  const sse: any[] = [];
  (win as any).EventSource = class {
    onmessage: any;
    onopen: any;
    onerror: any;
    constructor() {
      sse.push(this);
    }
  };
  (win as any).matchMedia = () => ({ matches: false });
  const names = [
    "window",
    "document",
    "location",
    "history",
    "CSS",
    "localStorage",
    "EventSource",
    "fetch",
    "matchMedia",
    "requestAnimationFrame",
    "setTimeout",
    "clearTimeout",
    "Event",
    "MouseEvent",
  ];
  (win as any).CSS ??= { escape: (v: string) => v.replace(/["\\]/g, "\\$&") };
  (win as any).requestAnimationFrame ??= (f: any) => setTimeout(f, 0);
  new Function(...names, browserCode)(
    ...names.map((n) => (n === "window" ? win : (win as any)[n])),
  );
  await tick();
  return {
    win,
    doc,
    posts,
    state,
    sse,
    $: (s: string) => doc.querySelector(s) as any,
    click: (el: any) =>
      el.dispatchEvent(new win.MouseEvent("click", { bubbles: true })),
  };
}

test("ticket options only draft; reply is explicit; draft kept until received; SSE keeps typing", async () => {
  let s = base();
  const app = await boot(s, (b) => {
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
  expect(card.querySelector(".tk-opt.rec").textContent).toContain("Comfort");
  expect($('#moves [data-tk="q2"]')).toBeNull();
  click(card.querySelector('[data-act="opt"][data-v="1"]'));
  expect(posts.length).toBe(0);
  const ta = $('#moves [data-tk="q1"] textarea');
  expect(ta.value).toBe("I choose: Comfort.");
  ta.value = "I choose: Comfort. Max 3k.";
  ta.dispatchEvent(new win.Event("input", { bubbles: true }));

  await app.sse[0].onmessage();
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
      delivery: { ...s.delivery, status: "failed" },
    },
  ];
  await app.sse[0].onmessage();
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
        ...s.delivery,
        status: "received",
        response: "Booked comfort options.",
      },
    },
  ];
  await app.sse[0].onmessage();
  await tick(150);
  expect($('#moves [data-tk="q1"] .tk-resp').textContent).toBe(
    "Booked comfort options.",
  );
  expect($('#moves [data-tk="q1"] textarea').value).toBe("");
  expect(doc.querySelector('#moves [data-tk="q1"]')).not.toBeNull();
});

test("one guided trial, no other draft included", async () => {
  const s = base();
  s.routes.q2 = s.routes.q1;
  s.brief.nextTicket = "q1";
  s.brief.request = {
    question: "Recover?",
    why: "Same trial",
    together: ["q2"],
    effort: true,
  };
  const { $, click, posts, win } = await boot(s, () => s);
  click($('[data-act="view"][data-v="moves"]'));
  const f = $('#moves form[data-form="guided"]');
  expect(f).not.toBeNull();
  expect($('#moves [data-tk="q2"]')).toBeNull();
  f.querySelector("[name=success]").value = "no";
  f.querySelector("[name=effort]").value = "4";
  f.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
  await tick();
  expect(posts.map((x) => x.action)).toEqual([
    { type: "guided", success: false, effort: 4, text: "" },
  ]);
});
test("review protects scheduled tasks and returns to next moves", async () => {
  const s = base({ pendingWork: [{ topic: "q1", task: "Check budget" }] });
  const { $, click, posts } = await boot(s, () => s);
  click($('[data-act="review-loose"]'));
  click($('[data-act="review-item"][data-id="q1"]'));
  for (const v of ["done", "later", "delegate"])
    expect($(`[data-act="review-action"][data-v="${v}"]`).disabled).toBeTrue();
  click($('#moves [data-act="view"]'));
  expect($("[data-review]")).toBeNull();
  expect(posts).toHaveLength(0);
});

test("decision inbox excludes agent waits, opens the right cross-session blocker with its queue, never sends on open", async () => {
  const s = base({
    workReview: [{ topic: "p1", state: "waiting", reason: "Check internally" }],
  });
  const app = await boot(s, () => s);
  const { $, click, state, posts } = app;
  expect($(".decision-inbox").textContent).toContain("Needs you · 0");
  const request = {
    question: "Approve the dates?",
    why: "Travel depends on this",
    timing: "blocker",
    together: [],
  };
  const other = base({
    id: "s2",
    threadId: "th2",
    title: "Another trip",
    brief: { phase: "p1", nextTicket: "q1", request },
    decisionQueue: [
      {
        nextTicket: "q2",
        request: { ...request, timing: "checkpoint", question: "Which meal?" },
      },
    ],
  });
  state.sessions = [s, other];
  await app.sse[0].onmessage();
  await tick(150);
  expect($(".decision-inbox").textContent).toContain("Needs you · 2");
  click($(".inbox-card"));
  expect($("#moves .guided").textContent).toContain("Which meal?");
  expect($("#moves .guided").textContent).toContain("Travel depends on this");
  expect(app.win.location.hash).toContain("s=s2");
  expect(posts).toHaveLength(0);
});

test("path preserves active work, pause and outstanding questions without exposing transcript or tokens", async () => {
  const s = base({
    followUp: {
      topic: "q1",
      task: "Check primary source",
      token: "do not copy",
      status: "sent",
    },
    history: [{ who: "user", topic: "root", text: "Hidden history" }],
    control: {
      mode: "pausing",
      signals: [{ kind: "pause", text: "Save first", status: "queued" }],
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

test("path v1 download matches the preview, including corrected route, side branch and outstanding decision", async () => {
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
      { who: "user", topic: "direction", text: "[edit] PRIVATE OLD WORDING" },
    ],
  });
  const root = { ...s.topics[0], question: "How can we reduce entry queues?" };
  const branch = { ...root, parent: "root", stance: "proposed" };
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
    const a = e.target as any;
    if (a.tagName === "A") {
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
    const raw = await (file as unknown as Blob).text();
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
        (t: any) => Object.keys(t).sort().join(",") === "id,mode",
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
  expect(data.topics.map((x: any) => x.mode)).toEqual([
    "keep",
    "keep",
    "brief",
    "omit",
    "brief",
  ]);
  const fixture = import.meta.dir + "/../../fixtures/path-v1.json";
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
