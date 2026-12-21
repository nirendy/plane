import type { Session, Change } from "@plane/protocol";
import type {
  Element as DomElement,
  HTMLInputElement as Field,
} from "happy-dom";
import { launch, html, tick } from "./bundle.ts";
import { test, expect } from "bun:test";
import { Window } from "happy-dom";

function setup(seen?: Record<string, number>) {
  const win = Object.assign(new Window({ url: "http://127.0.0.1:47371/" }), {
    copied: "",
  });
  const doc = win.document;

  doc.body.innerHTML = html.split("<body>")[1].split("<script")[0];
  if (seen) win.localStorage.setItem("plane:seen", JSON.stringify(seen));
  const topics: Session["topics"] = [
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
  const session: Session & {
    control: NonNullable<Session["control"]>;
    context?: Partial<import("@plane/protocol").Context>;
  } = {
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
  const calls: { url: string; body?: Change }[] = [];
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
  const fetchMock = async (url: string, init?: { body?: string }) => {
    const body: Change | undefined = init?.body
      ? JSON.parse(init.body)
      : undefined;
    calls.push({ url, body });
    const ok = (j: unknown) => ({ ok: true, status: 200, json: async () => j });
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
      const a = body!.action,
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
  const events: ES[] = [];
  class ES {
    onopen?: () => void;
    onmessage!: () => void;
    onerror?: () => void;
    constructor() {
      events.push(this);
    }
  }

  const CSSx = { escape: (s: string) => String(s).replace(/["\\]/g, "\\$&") };
  const nav = {
    clipboard: {
      writeText: async (t: string) => {
        win.copied = t;
      },
    },
  };
  launch({
    window: win,
    document: doc,
    location: win.location,
    history: win.history,
    localStorage: win.localStorage,
    navigator: nav,
    fetch: fetchMock,
    EventSource: ES,
    CSS: CSSx,
    matchMedia: (q: string) => win.matchMedia(q),
    requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
    getComputedStyle: win.getComputedStyle.bind(win),
  });
  const $ = (s: string) => doc.querySelector<Field>(s)!;
  const type = (el: Field, v: string) => {
    el.value = v;
    el.dispatchEvent(new win.Event("input", { bubbles: true }));
  };
  const submit = (form: DomElement) =>
    form.dispatchEvent(
      new win.Event("submit", { bubbles: true, cancelable: true }),
    );
  const click = (el: DomElement | null) =>
    el!.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  const actions = () =>
    calls
      .filter((c) => c.url.startsWith("/api/action"))
      .map((c) => c.body!.action);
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
      events.at(-1)!.onmessage();
      await tick(150);
    },
  };
}

test("selected handoff carries queued work and stop conditions without unrelated history or task credentials — the next agent needs constraints, not private history or tokens", async () => {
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
      note: "",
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
  const text = t.win.copied;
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
