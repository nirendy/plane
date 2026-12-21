import { browserCode } from "./bundle.js";
import { test, expect } from "bun:test";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";

const PUB = import.meta.dir + "/../../src/web/";
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function setup(seen?: Record<string, number>) {
  const win = new Window({ url: "http://127.0.0.1:47371/" });
  const doc = win.document;
  const html = readFileSync(PUB + "index.html", "utf8");
  doc.body.innerHTML = html.split("<body>")[1].split("<script")[0];
  if (seen) win.localStorage.setItem("plane:seen", JSON.stringify(seen));
  const topics = [
    {
      id: "root",
      parent: null,
      question: "Ship the bridge",
      summary: "",
      kind: "question",
      state: "open",
      stance: "confirmed",
      next: "",
      source: "",
      importance: "normal",
    },
    {
      id: "a",
      parent: "root",
      question: "API part",
      summary: "",
      kind: "question",
      state: "open",
      stance: "proposed",
      next: "",
      source: "",
      importance: "normal",
    },
    {
      id: "b",
      parent: "a",
      question: "Endpoint naming",
      summary: "",
      kind: "question",
      state: "open",
      stance: "proposed",
      next: "",
      source: "",
      importance: "normal",
    },
  ];
  const session: any = {
    id: "S 1",
    title: "Bridge",
    group: "",
    threadId: "T1",
    revision: 5,
    focus: "root",
    topics,
    history: [
      {
        at: "2024-01-21T10:00:00Z",
        who: "user",
        topic: "root",
        text: "Where are we?",
      },
      {
        at: "2024-01-21T10:01:00Z",
        who: "agent",
        topic: "a",
        text: "The API part is half done.",
      },
      {
        at: "2024-01-21T10:02:00Z",
        who: "user",
        topic: "b",
        text: "Name check",
      },
    ],
    busy: false,
    error: "",
    control: { mode: "open", signals: [], owners: { a: ["T2"] } },
  };
  const calls: { url: string; body?: any }[] = [];
  const state = () => ({
    sessions: [session],
    threads: [{ id: "T1", title: "Main convo" }],
    warning: "",
    activity: [
      {
        id: "T1",
        title: "Main convo",
        parent: null,
        status: "running",
        link: "t3://T1",
      },
      {
        id: "T2",
        title: "API worker",
        parent: "T1",
        kind: "subagent",
        status: "running",
        link: "t3://T2",
      },
    ],
  });
  const fetchMock = async (url: string, init?: any) => {
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, body });
    const ok = (j: any) => ({ ok: true, status: 200, json: async () => j });
    const bad = (e: string) => ({
      ok: false,
      status: 400,
      json: async () => ({ error: e }),
    });
    if (url.startsWith("/api/state")) return ok(state());
    if (url.startsWith("/api/context")) {
      const p = new URLSearchParams(url.split("?")[1]);
      const base = {
        revision: session.revision,
        goal: "Ship it",
        phase: "a",
        status: "Building",
        next: "Name endpoints",
        focus: "root",
        mode: session.control.mode,
        checkpoint: session.control.checkpoint,
        signals: session.control.signals,
        owners: session.control.owners,
        answer: "The API part is half done.",
      };
      Object.assign(base, session.context || {});
      if (p.get("topic"))
        Object.assign(base, {
          topic: session.topics.find((x) => x.id === p.get("topic")),
        });
      if (p.get("history"))
        return ok({
          ...base,
          history: p.get("before")
            ? [
                {
                  at: "2024-01-20T09:00:00Z",
                  who: "agent",
                  topic: "root",
                  text: "Oldest",
                },
              ]
            : [
                {
                  at: "2024-01-21T09:00:00Z",
                  who: "user",
                  topic: "root",
                  text: "Earlier ask",
                },
                ...session.history,
              ],
          before: p.get("before") ? null : 7,
        });
      if (p.get("since"))
        return ok({
          ...base,
          changes: [
            {
              revision: 3,
              at: "2024-01-21T10:00:00Z",
              topic: "a",
              text: "Agent added API part",
              who: "agent",
              topics: ["a"],
            },
          ],
          more: p.get("since") === "2",
        });
      return ok(base);
    }
    if (url.startsWith("/api/action")) {
      const a = body.action,
        c = session.control;
      if ((a.type === "ask" || a.type === "reply") && c.mode !== "open")
        return bad("Paused");
      if (a.type === "steer") {
        if (c.mode !== "open") return bad("Not open");
        c.signals.push({
          id: "g" + c.signals.length,
          kind: "steer",
          text: a.text,
          topic: a.id,
          status: "queued",
          at: "2024-01-21T10:05:00Z",
        });
      } else if (a.type === "pause") {
        c.mode = "pausing";
        c.signals.push({
          id: "p",
          kind: "pause",
          text: "",
          topic: a.id,
          status: "queued",
          at: "2024-01-21T10:06:00Z",
        });
      } else if (a.type === "resumeSession") {
        c.mode = "open";
      } else if (a.type === "owners") {
        if (a.threads.length) c.owners[a.id] = a.threads;
        else delete c.owners[a.id];
      }
      session.revision++;
      return ok(JSON.parse(JSON.stringify(session)));
    }
    return bad("nf");
  };
  let es: any;
  class ES {
    onopen: any;
    onmessage: any;
    onerror: any;
    constructor() {
      es = this;
    }
  }
  const code = browserCode;
  const CSSx = { escape: (s: string) => String(s).replace(/["\\]/g, "\\$&") };
  const nav = {
    clipboard: {
      writeText: async (t: string) => {
        (win as any).copied = t;
      },
    },
  };
  new Function(
    "window",
    "document",
    "location",
    "history",
    "localStorage",
    "navigator",
    "fetch",
    "EventSource",
    "CSS",
    "matchMedia",
    "requestAnimationFrame",
    "getComputedStyle",
    code,
  )(
    win,
    doc,
    win.location,
    win.history,
    win.localStorage,
    nav,
    fetchMock,
    ES,
    CSSx,
    (q: string) => win.matchMedia(q),
    (f: any) => setTimeout(f, 0),
    win.getComputedStyle.bind(win),
  );
  const $ = (s: string) => doc.querySelector(s) as any;
  const type = (el: any, v: string) => {
    el.value = v;
    el.dispatchEvent(new win.Event("input", { bubbles: true }));
  };
  const submit = (form: any) =>
    form.dispatchEvent(
      new win.Event("submit", { bubbles: true, cancelable: true }),
    );
  const click = (el: any) =>
    el.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  const actions = () =>
    calls
      .filter((c) => c.url.startsWith("/api/action"))
      .map((c) => c.body.action);
  return {
    win,
    doc,
    session,
    calls,
    $,
    type,
    submit,
    click,
    actions,
    push: async () => {
      es.onmessage();
      await tick(150);
    },
  };
}

test("steer with receipt while busy; queued is not acknowledged; draft kept until sent", async () => {
  const t = setup();
  await tick();
  t.session.busy = true;
  t.click(t.doc.querySelector('[data-act="select"][data-id="b"]'));
  await tick();

  expect(t.$("#insp .composer button[type=submit]").disabled).toBe(true);
  t.type(t.$("#agent .ag-steer textarea"), "Keep naming REST style");
  expect(
    JSON.parse(t.win.localStorage.getItem("plane:drafts")!)["stz:S 1"],
  ).toBe("Keep naming REST style");
  t.submit(t.$("#agent .ag-steer"));
  await tick();
  const a = t.actions().at(-1);
  expect(a).toEqual({ type: "steer", id: "b", text: "Keep naming REST style" });
  expect(t.$("#agent .sig.queued").textContent).toContain("Queued");
  expect(t.$("#agent .sig.queued").textContent).toContain("not acknowledged");
  expect(t.$("#agent .ag-steer textarea").value).toBe("");
});

test("failed steer restores its text once", async () => {
  const t = setup();
  await tick();
  t.session.control.signals.push({
    id: "f1",
    kind: "steer",
    text: "Lost words",
    topic: "root",
    status: "failed",
    at: "2024-01-21T10:05:00Z",
  });
  await t.push();
  expect(t.$("#agent .ag-steer textarea").value).toBe("Lost words");
  expect(t.$("#agent .sig.failed").textContent).toContain("Not delivered");
  t.type(t.$("#agent .ag-steer textarea"), "");
  await t.push();
  expect(t.$("#agent .ag-steer textarea").value).toBe("");
});

test("safe pause blocks asks and replies, keeps drafts", async () => {
  const t = setup();
  await tick();
  t.type(t.$("#insp .composer textarea"), "my ask draft");
  t.click(t.$('#agent [data-act="pause"]'));
  await tick();
  expect(t.actions().at(-1)).toEqual({ type: "pause", id: "root" });
  expect(t.$("#agent .ag-steer")).toBeNull();
  expect(t.$("#agent .ag-note").textContent).toContain("safe checkpoint");
  expect(t.$("#agent .ag-state").textContent).toContain("Pausing");
  expect(t.$("#insp .composer button[type=submit]").disabled).toBe(true);
  t.submit(t.$("#insp .composer"));
  await tick();
  expect(t.actions().some((a) => a.type === "ask")).toBe(false);
  expect(t.$("#insp .composer textarea").value).toBe("my ask draft");
});

test("selected handoff carries queued work and stop conditions without unrelated history or task credentials", async () => {
  const t = setup();
  await tick();
  t.session.context = {
    answerTopic: "root",
    boundary: "Only this project",
    involvement: "checkpoints",
    followUp: {
      topic: "b",
      task: "Check endpoints",
      status: "sent",
      token: "TOKEN-NOT-FOR-CLIPBOARD",
    },
    pendingWork: [{ topic: "a", task: "Run tests" }],
    interruptedWork: [{ topic: "a", task: "Old review" }],
    blocker: "Missing approval",
    busy: true,
    error: "Unconfirmed delivery",
  };
  t.click(t.doc.querySelector('[data-act="select"][data-id="b"]'));
  await tick();
  t.click(t.$('#agent [data-act="handoff"]'));
  await tick();
  const text = (t.win as any).copied as string;
  for (const x of [
    "Only this project",
    "via API part",
    "API worker",
    "Check endpoints",
    "Queued",
    "Run tests",
    "Not scheduled",
    "Old review",
    "Missing approval",
    "Unconfirmed delivery",
    "topic='b'",
    "since=5",
  ])
    expect(text).toContain(x);
  for (const x of ["TOKEN-NOT-FOR-CLIPBOARD", "half done", "Where are we?"])
    expect(text).not.toContain(x);
  expect(t.calls.some((c) => c.url.includes("history=1"))).toBeFalse();
});
