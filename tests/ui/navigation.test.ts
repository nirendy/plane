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

test("header shows goal and brief phase, not a guess", async () => {
  const { $ } = await boot(base(), () => ({}));
  expect($("#head h1").textContent).toBe("Book a trip");
  expect($("#head .now-ph").textContent).toBe("Phase 2: pick dates");
  expect($("#head .now-st").textContent).toContain("blocked on budget");
  const nb = await boot(base({ brief: undefined }), () => ({}));
  expect(nb.$("#head .now").textContent).toContain(
    "No status from the agent yet",
  );
  expect(nb.$("#head .now-ph")).toBeNull();
});

test("I'm lost reveals goal, where, next decision and jumps", async () => {
  const { $, click, doc } = await boot(base(), () => ({}));
  click($('[data-act="lost"]'));
  expect($("#lost").hidden).toBe(false);
  expect(doc.querySelectorAll(".lost-steps li").length).toBe(1);
  click($('[data-act="lost-more"]'));
  click($('[data-act="lost-more"]'));
  const t = $("#lost").textContent;
  expect(t).toContain("Budget or comfort?");
  expect(t).toContain("Only you know the budget");
  click($('[data-act="lost-jump"]'));
  expect($("#lost").hidden).toBe(true);
  expect($("#moves").hidden).toBe(false);
  expect($('#moves [data-tk="q1"]')).not.toBeNull();
  expect($("#insp .ticket")).not.toBeNull();
});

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

test("local session ticket saves locally with answer, never reply", async () => {
  let s = base({ threadId: null });
  const { $, click, posts, win } = await boot(s, (b) => ({
    ...s,
    revision: 4,
  }));
  click($('[data-act="view"][data-v="moves"]'));
  const card = $('#moves [data-tk="q1"]');
  expect(card.textContent).toContain("nothing is sent");
  const ta = card.querySelector("textarea");
  ta.value = "Budget";
  ta.dispatchEvent(new win.Event("input", { bubbles: true }));
  card
    .querySelector("form")
    .dispatchEvent(
      new win.Event("submit", { bubbles: true, cancelable: true }),
    );
  await tick();
  expect(posts[0].action).toEqual({ type: "answer", id: "q1", text: "Budget" });
});

test("measures: no evidence before agreement; frozen definitions after; revise with history", async () => {
  let s: any = base();
  const app = await boot(s, (b) => {
    const a = b.action;
    if (a.type === "agreeMeasures")
      s = { ...s, revision: s.revision + 1, agreedAt: "2024-01-21T10:00:00Z" };
    else if (a.type === "goal")
      s = { ...s, revision: s.revision + 1, goal: a.goal };
    else if (a.type === "reviseMeasures")
      s = {
        ...s,
        revision: s.revision + 1,
        agreedAt: undefined,
        measureHistory: [
          {
            goal: s.goal,
            requirements: s.requirements,
            agreedAt: s.agreedAt,
            endedAt: "2024-01-21T11:00:00Z",
          },
        ],
        goal: {
          ...s.goal,
          checks: s.goal.checks.map((c: any) => ({ ...c, evidence: "" })),
        },
      };
    return s;
  });
  const { $, click, posts, doc, win } = app;
  click($('#head [data-act="goal-pane"]'));
  click($('[data-act="goal-edit"]'));
  expect(doc.querySelector('[data-k$=":evidence"]')).toBeNull();
  expect($('[data-act="agree"]').disabled).toBe(true);
  click($('[data-act="gd-cancel"]'));
  expect($('[data-act="agree"]').disabled).toBe(false);
  click($('[data-act="agree"]'));
  await tick();
  expect(posts.at(-1).action).toEqual({ type: "agreeMeasures" });
  click($('[data-act="goal-edit"]'));
  expect(doc.querySelector('[data-k="gd:destination"]')).toBeNull();
  expect(doc.querySelector('[data-k^="gd:c:0:label"]')).toBeNull();
  const ev = $('[data-k="gd:c:0:evidence"]');
  ev.value = "Calendar invite";
  ev.dispatchEvent(new win.Event("input", { bubbles: true }));
  $('form[data-form="goal"]').dispatchEvent(
    new win.Event("submit", { bubbles: true, cancelable: true }),
  );
  await tick();
  expect(posts.at(-1).action.goal).toEqual({
    destination: "Book a trip",
    boundary: "No flights",
    checks: [{ label: "Dates fixed", evidence: "Calendar invite" }],
  });
  click($('[data-act="cd-edit"]'));
  expect(doc.querySelector('[data-k="cd:0:label"]')).toBeNull();
  expect(doc.querySelector('[data-k="cd:0:topic"]')).not.toBeNull();
  click($('[data-act="cd-cancel"]'));
  click($('[data-act="revise"]'));
  expect(posts.at(-1).action.type).toBe("goal");
  click($('[data-act="revise-go"]'));
  await tick();
  expect(posts.at(-1).action).toEqual({ type: "reviseMeasures" });
  expect($(".gp-hist").textContent).toContain("Earlier measures · 1");
  expect($(".gp-hist").textContent).toContain("Calendar invite");
});
test("active phase stays marked and grouped answers include only selected drafts", async () => {
  const s = base();
  s.routes.q2 = s.routes.q1;
  const { $, click, posts, win } = await boot(s, () => s);
  expect($(".phase-now .node-kind").textContent).toContain("CURRENT");
  click($('[data-act="view"][data-v="moves"]'));
  for (const [id, text] of [
    ["q1", "one"],
    ["q2", "two"],
  ]) {
    const ta = $(`#moves [data-tk="${id}"] textarea`);
    ta.value = text;
    ta.dispatchEvent(new win.Event("input", { bubbles: true }));
  }
  const f = $('#moves [data-tk="q1"] form');
  f.querySelector("input[name=related]").checked = true;
  f.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
  await tick();
  expect(posts.map((x) => x.action)).toEqual([
    {
      type: "reply",
      id: "q1",
      text: "one",
      related: [{ id: "q2", text: "two" }],
    },
  ]);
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
test("involvement defers only non-blockers and never removes the reply form", async () => {
  for (const mode of ["hands-on", "checkpoints", "blockers"])
    for (const timing of ["preference", "checkpoint", "blocker"]) {
      const s = base({ involvement: mode });
      s.brief.nextTicket = "q1";
      s.brief.request = {
        question: "What now?",
        why: "One tradeoff",
        together: [],
        timing,
      };
      const { $, click, posts } = await boot(s, () => s);
      if ($(".involvement").value !== mode)
        console.log(mode, timing, $(".involvement").outerHTML);
      expect($(".involvement").value).toBe(mode);
      click($('[data-act="view"][data-v="moves"]'));
      const later =
        timing !== "blocker" &&
        (mode === "blockers" ||
          (mode === "checkpoints" && timing === "preference"));
      expect(!!$("[data-deferred]")).toBe(later);
      expect(!!$(".meas.you")).toBe(!later);
      expect($("form[data-form=guided]")).not.toBeNull();
      expect(posts.length).toBe(0);
    }
});

test("older answers are optional and an explicit new request takes precedence", async () => {
  const s = base({ answeredTickets: ["q1"] });
  const app = await boot(s, () => s);
  const { $, click, state } = app;
  click($('[data-act="view"][data-v="moves"]'));
  expect($(".g-answered summary").textContent).toContain("Answered");
  expect($(".meas.you")).toBeNull();
  state.sessions = [
    { ...s, revision: 4, brief: { ...s.brief, nextTicket: "q1" } },
  ];
  await app.sse[0].onmessage();
  await tick(150);
  expect($(".meas.you")).not.toBeNull();
  expect($(".g-answered")).toBeNull();
});

test("session shows upcoming work and final evidence without rendering markup from tasks", async () => {
  const s = base({
    followUp: { task: "Trace one branch", status: "ready", note: "Scheduled" },
    pendingWork: [{ topic: "q1", task: "Check <img src=x>" }],
  });
  const app = await boot(s, () => s);
  expect(app.$("#agent").textContent).toContain("1 more scheduled");
  expect(app.$("#agent img")).toBeNull();
  app.state.sessions = [
    {
      ...s,
      revision: 4,
      followUp: undefined,
      pendingWork: undefined,
      workReview: [
        { topic: "q1", state: "waiting", reason: "Next real steering signal" },
      ],
    },
  ];
  await app.sse[0].onmessage();
  await tick(150);
  expect(app.$("#agent").textContent).toContain("Next real steering signal");
  expect(app.$("#agent").textContent).not.toContain("more scheduled");
});

test("review includes unresolved parents, leaves, parked topics and the root exactly once; no implicit execution", async () => {
  const s = base();
  s.topics[3].state = "parked";
  s.topics.push(
    { ...s.topics[1], id: "closed", state: "resolved" },
    { ...s.topics[1], id: "rejected", stance: "rejected" },
  );
  const { doc, $, click, posts, win } = await boot(s, () => s);
  click($('[data-act="review-loose"]'));
  expect(win.location.hash).toContain("review=1");
  expect(
    [...doc.querySelectorAll("[data-review]")]
      .map((x) => x.getAttribute("data-review"))
      .sort(),
  ).toEqual(["p1", "q1", "q2", "root"]);
  expect(doc.querySelectorAll("[data-review] .ticket").length).toBe(1);
  click($('[data-act="review-item"][data-id="q2"]'));
  expect(
    $('[data-act="review-action"][data-v="delegate"]').disabled,
  ).toBeTrue();
  click($('[data-act="review-item"][data-id="p1"]'));
  click($('[data-act="review-action"][data-v="delegate"]'));
  expect($("#insp .composer textarea").value).toContain("Do not launch");
  click($('[data-act="review-action"][data-v="clarify"]'));
  expect($("#insp .composer textarea").value).toContain("Do not launch");
  click($('[data-act="review-action"][data-v="later"]'));
  expect($("#lat")).not.toBeNull();
  expect(posts).toHaveLength(0);
  click($('[data-act="review-item"][data-id="q1"]'));
  click($('[data-act="review-action"][data-v="done"]'));
  expect(posts.map((x) => x.action)).toEqual([
    { type: "edit", id: "q1", patch: { state: "resolved" } },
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

test("path shares selection and branch rules with the tree without steering or deleting", async () => {
  const s = base();
  s.topics[1].summary = "First finding. More detail.";
  const { win, doc, click, $, posts } = await boot(s, () => s);
  const policy = (id: string, v: string) => {
    const el = $(`[data-policy="${id}"]`);
    el.value = v;
    el.dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  const text = () => $(".trail-preview textarea").value;
  click($('#head [data-v="path"]'));
  expect(win.location.hash).toContain("v=path");
  expect($("#map").hidden).toBeTrue();
  expect(text()).toContain("First finding.");
  expect(text()).toContain("More detail.");
  expect(text()).not.toContain("Affects everything");
  policy("p1", "keep");
  expect(text()).toContain("More detail.");
  expect(text()).toContain("Affects everything");
  click($('.trail [data-act="walk"][data-id="p1"]'));
  expect($("#insp h2").textContent).toBe("Phase 2: pick dates");
  click($('.trail [data-act="walk"][data-id="q1"]'));
  expect(text()).toContain("Route: root → p1 → q1");
  expect(text()).toContain("Actual focus: root");
  click($('.trail [data-act="view"]'));
  expect($("#map").hidden).toBeFalse();
  expect($('#map [data-id="q1"].node').className).toContain("sel");
  click($('#map .node-body[data-id="q2"]'));
  policy("q2", "omit");
  click($('#map .node-body[data-id="q1"]'));
  click($('#head [data-v="path"]'));
  expect(text()).not.toContain("Inherited user?");
  expect($('[data-stop="q1"]')).not.toBeNull();
  click($('.trail [data-act="forks"][data-id="root"]'));
  expect($('[data-stop="q2"]')).not.toBeNull();
  click($('.trail [data-act="reset-path"]'));
  expect(text()).toContain("Inherited user?");
  expect(posts.length).toBe(0);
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
