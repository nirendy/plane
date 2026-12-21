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

test("latest answer by default from compact state", async () => {
  const t = setup();
  await tick();
  expect(t.calls[0].url).toBe("/api/state?compact=1");
  expect(t.$("#agent").hidden).toBe(false);
  expect(t.$("#agent .ag-text").textContent).toContain(
    "The API part is half done.",
  );
  expect(t.calls.some((c) => c.url.includes("history=1"))).toBe(false);
});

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

test("paused session renders checkpoint and resume", async () => {
  const t = setup();
  t.session.control.mode = "paused";
  t.session.control.checkpoint = {
    done: "Routes",
    gaps: "Tests",
    next: "Write tests",
    at: "2024-01-21T10:10:00Z",
  };
  await tick();
  const cp = t.$("#agent .ag-cp").textContent;
  expect(cp).toContain("Routes");
  expect(cp).toContain("Tests");
  expect(cp).toContain("Write tests");
  expect(t.$("#agent .ag-state").textContent).toContain("Paused");
  t.click(t.$('#agent [data-act="resume-session"]'));
  await tick();
  expect(t.actions().at(-1)).toEqual({ type: "resumeSession" });
  expect(t.$("#agent .ag-steer")).not.toBeNull();
});

test("history loads on request, 20 at a time, older via before", async () => {
  const t = setup();
  await tick();
  t.click(t.doc.querySelector('#agent [data-act="drawer"][data-v="history"]'));
  await tick();
  const h = t.calls.filter((c) => c.url.includes("history=1"));
  expect(h.length).toBe(1);
  expect(h[0].url).toBe("/api/context?session=S+1&history=1");
  expect(t.$("#agent .ag-drawer").textContent).toContain("Earlier ask");
  t.click(t.$('#agent [data-act="hist-more"]'));
  await tick();
  expect(t.calls.at(-1)!.url).toContain("before=7");
  expect(t.$("#agent .ag-drawer").textContent).toContain("Oldest");
  expect(t.$("#agent .ag-drawer").textContent).toContain(
    "Start of the history",
  );
});

test("changes since last visit, then a chosen revision", async () => {
  const t = setup({ "S 1": 2 });
  await tick();
  expect(t.$("#agent .badge").textContent).toBe("3");
  t.click(t.doc.querySelector('#agent [data-act="drawer"][data-v="changes"]'));
  await tick();
  expect(t.calls.at(-1)!.url).toBe("/api/context?session=S+1&since=2");
  expect(t.$("#agent .chg").textContent).toContain("Agent added API part");
  t.click(t.$('#agent [data-act="chg-more"]'));
  await tick();
  expect(t.calls.at(-1)!.url).toContain("since=3");
  t.type(t.$('#agent [data-k="since:S 1"]'), "4");
  t.submit(t.$("#agent .ag-since"));
  await tick();
  expect(t.calls.at(-1)!.url).toContain("since=4");
  expect(JSON.parse(t.win.localStorage.getItem("plane:seen")!)["S 1"]).toBe(5);
});

test("handoff copies revision and agent read command", async () => {
  const t = setup();
  await tick();
  t.click(t.$('#agent [data-act="handoff"]'));
  await tick();
  const txt = (t.win as any).copied as string;
  expect(txt).toContain("revision 5");
  expect(txt).toContain("plane-agent read T1");
  expect(txt).toContain("since=5");
  expect(txt).toContain("API worker");
  expect(t.$("#agent textarea.ho").value).toBe(txt);
});

test("owners: inherited from nearest explicit, editable", async () => {
  const t = setup();
  await tick();
  t.click(t.doc.querySelector('[data-act="select"][data-id="b"]'));
  await tick();
  const box = t.$("#insp .owners").textContent;
  expect(box).toContain("API worker");
  expect(box).toContain("Inherited from");
  t.click(t.$('#insp [data-act="owners-edit"]'));
  await tick();
  const boxes = [...t.doc.querySelectorAll("#insp input[name=owner]")] as any[];
  expect(boxes.map((b) => b.value)).toEqual(["T1", "T2"]);
  boxes[0].checked = true;
  boxes[1].checked = false;
  t.submit(t.$("#insp .own-form"));
  await tick();
  expect(t.actions().at(-1)).toEqual({
    type: "owners",
    id: "b",
    threads: ["T1"],
  });
  t.click(t.doc.querySelector('[data-act="select"][data-id="root"]'));
  await tick();
  expect(t.$("#insp .owners").textContent).toContain("Default");
  expect(
    t.doc.querySelector('#overview [data-pop="work"]').textContent,
  ).toContain("Owns");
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

test("pause shows unfinished child snapshot without creating human requests", async () => {
  const t = setup();
  t.session.control.mode = "paused";
  t.session.control.checkpoint = {
    done: "Saved",
    gaps: "Verification",
    next: "Check work",
    at: "2024-01-21T10:10:00Z",
    children: [{ id: "child", title: "Review <img>", status: "running" }],
  };
  await tick();
  expect(t.$(".decision-inbox").textContent).toContain("Needs you · 0");
  expect(t.$("#agent .ag-cp").textContent).toContain("Review <img> · running");
  expect(t.doc.querySelector("#agent .ag-cp img")).toBeNull();
  t.click(t.$('[data-act="handoff"]'));
  await tick();
  expect((t.win as any).copied).toContain("Review <img> · running");
  expect(t.actions()).toHaveLength(0);
});
