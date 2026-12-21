import { dispatch, toast } from "./feedback.js";
import type {
  Session,
  Action,
  Change,
  Route,
  Requirement,
  Topic,
} from "@plane/protocol";
import {
  S,
  sess,
  draft,
  hkey,
  getContext,
  $,
  isOpen,
  PAUSED_TIP,
} from "./shared.js";
import { reveal, renderMap, scrollToNode } from "./views/map.js";
import { tree, receipt, ctl, routeOf } from "./navigation.js";
import { routeEnds } from "./path.js";
import { handoffText } from "./handoff.js";
import { renderSide } from "./views/sessions.js";
import { renderAgent } from "./views/agent.js";
import { renderLost, renderOverview } from "./views/guide.js";
import { renderGoalPane } from "./views/goals.js";
import { renderMoves } from "./views/moves.js";
import { renderInsp } from "./views/inspector.js";
import { renderHead, renderSideStatus } from "./views/header.js";
import { bindForms } from "./input/forms.js";
import { bindCommands } from "./input/commands.js";
import { bindShortcuts } from "./input/shortcuts.js";
const KEEP = /^(rep|ask|ans|stz):/,
  STORE = "plane:drafts";
try {
  const d = JSON.parse(localStorage.getItem(STORE) || "{}");
  for (const k in d)
    if (KEEP.test(k) && typeof d[k] === "string") S.drafts[k] = d[k];
} catch {}
let kept = "";
function keepDrafts() {
  const d: Record<string, string> = {};
  for (const k in S.drafts)
    if (KEEP.test(k) && S.drafts[k].trim()) d[k] = S.drafts[k];
  const j = JSON.stringify(d);
  if (j === kept) return;
  kept = j;
  try {
    localStorage.setItem(STORE, j);
  } catch {}
}
let loading: Promise<void> | null = null,
  again = false;
async function load(): Promise<void> {
  if (loading) {
    again = true;
    return loading;
  }
  loading = (async () => {
    try {
      const r = await fetch("/api/state?compact=1", { cache: "no-store" });
      if (!r.ok) throw new Error("State request failed (" + r.status + ")");
      S.data = await r.json();
      S.loaded = true;
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true);
    }
    loading = null;
    if (again) {
      again = false;
      return load();
    }
    reconcile();
    render();
  })();
  return loading;
}
function reconcile() {
  const ss = S.data.sessions || [];
  if (!ss.find((s: Session) => s.id === S.sid)) S.sid = ss[0]?.id || null;
  const s = sess();
  if (s && S.view === "auto") S.view = tree(s).large ? "now" : "map";
  if (s && !s.topics.find((t) => t.id === S.tid))
    S.tid =
      s.focus && s.topics.find((t) => t.id === s.focus)
        ? s.focus
        : s.topics[0]?.id || null;
  for (const x of ss) {
    syncDelivery(x);
    syncSignals(x);
  }
  if (s && !(s.id in S.base)) S.base[s.id] = seen[s.id];
  markSeen();
  if (S.want && S.loaded) {
    S.want = false;
    if (s && S.tid && s.topics.length) {
      reveal(S.tid, tree(s));
      S.scrollTo = S.tid;
    }
  }
  writeHash();
}
function syncDelivery(s: Session) {
  if (!s.delivery) return;
  for (const a of [s.delivery, ...(s.delivery.related || [])]) {
    const d = receipt(s, a.id);
    if (d) syncOne(s, d);
  }
}
function syncOne(s: Session, d: NonNullable<Session["delivery"]>) {
  const k = "rep:" + s.id + ":" + d.id;
  if (
    d.status === "received" &&
    k in S.drafts &&
    S.drafts[k].trim() === String(d.text || "").trim()
  )
    delete S.drafts[k];
  if (d.status === "failed") {
    const mark = k + "\n" + d.text;
    if (!S.restored[mark] && !draft(k).trim()) S.drafts[k] = d.text || "";
    S.restored[mark] = true;
  }
}
async function act(action: Action, sessionId = S.sid) {
  const s = S.data.sessions.find((x) => x.id === sessionId);
  const body: Change = { action };
  if (action.type !== "create") {
    body.sessionId = sessionId ?? undefined;
    body.revision = s ? s.revision : 0;
  }
  S.pending++;
  renderHead();
  try {
    const r = await fetch("/api/action?compact=1", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Plane": "1" },
      body: JSON.stringify(body),
    });
    let j = null;
    try {
      j = await r.json();
    } catch {}
    if (!r.ok || !j?.id)
      throw new Error(j?.error || "Action failed (" + r.status + ")");
    const i = S.data.sessions.findIndex((x) => x.id === j.id);
    if (i < 0) S.data.sessions.unshift(j);
    else if (j.revision >= S.data.sessions[i].revision) S.data.sessions[i] = j;
    if (action.type === "create") {
      S.sid = j.id;
      S.tid = j.topics[0]?.id || null;
      S.want = true;
    }
    S.pending--;
    reconcile();
    render();
    return j as Session;
  } catch (e) {
    S.pending--;
    toast(e instanceof Error ? e.message : String(e), true);
    dispatch(load());
    return null;
  }
}
function connect() {
  const es = new EventSource("/api/events");
  let t: ReturnType<typeof setTimeout> | undefined;
  es.onopen = () => {
    S.live = true;
    renderSideStatus();
  };
  es.onmessage = () => {
    clearTimeout(t);
    t = setTimeout(load, 80);
  };
  es.onerror = () => {
    S.live = false;
    renderSideStatus();
  };
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  S.sid = p.get("s");
  S.tid = p.get("t");
  S.want = true;
  S.editing = false;
  S.view = ["now", "map", "moves", "path"].includes(p.get("v") ?? "")
    ? p.get("v")!
    : S.tid
      ? "map"
      : "auto";
  if (S.view === "path" && S.sid)
    routeEnds.set(S.sid, p.get("end") || S.tid || "");
  S.review = S.view === "moves" && p.get("review") === "1";
}
function writeHash() {
  const p = new URLSearchParams();
  if (S.sid) p.set("s", S.sid);
  if (S.tid) p.set("t", S.tid);
  if (S.view === "now" || S.view === "map") p.set("v", S.view);
  if (S.view === "moves") {
    p.set("v", "moves");
    if (S.review) p.set("review", "1");
  }
  if (S.view === "path") {
    p.set("v", "path");
    const end = S.sid && routeEnds.get(S.sid);
    if (end && end !== S.tid) p.set("end", end);
  }
  const h = "#" + p;
  if (location.hash !== h) history.replaceState(null, "", h);
}
const SEEN = "plane:seen";
let seen: Record<string, number> = {};
try {
  seen = JSON.parse(localStorage.getItem(SEEN) || "{}") || {};
} catch {}
function markSeen() {
  const s = sess();
  if (!s || seen[s.id] === s.revision) return;
  seen[s.id] = s.revision;
  try {
    localStorage.setItem(SEEN, JSON.stringify(seen));
  } catch {}
}
async function loadHistory(s: Session, topic = "") {
  const h = (S.hist[hkey(s, topic)] ||= {
    items: [],
    before: null,
    done: false,
    loading: false,
    started: false,
  });
  if (h.loading || h.done) return;
  h.loading = true;
  render();
  try {
    const p: Record<string, string> = { history: "1" };
    if (topic) p.topic = topic;
    if (h.started && h.before != null) p.before = String(h.before);
    const j = await getContext(s, p);
    const got = j.history || [];
    h.items = [...got, ...h.items];
    h.started = true;
    h.before = Number.isInteger(j.before) ? j.before! : null;
    h.done = h.before === null;
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true);
  }
  h.loading = false;
  render();
}
async function loadChanges(s: Session, since: number, append = false) {
  const c = (S.chg[s.id] ||= {
    since,
    items: [],
    more: false,
    loading: false,
  });
  if (c.loading) return;
  if (!append) {
    c.since = since;
    c.items = [];
    c.more = false;
    c.loaded = false;
  }
  c.loading = true;
  render();
  try {
    const from =
      append && c.items.length ? c.items[c.items.length - 1].revision : c.since;
    const j = await getContext(s, { since: String(from) });
    if (!append) c.reset = j.reset;
    c.items = [...c.items, ...(j.changes || [])];
    c.more = !!j.more;
    c.loaded = true;
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true);
  }
  c.loading = false;
  render();
}
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {}
  ta.remove();
  return ok;
}
async function makeHandoff(s: Session) {
  const tr = s.topics.length ? tree(s) : null,
    p: Record<string, string> = {};
  if (S.tid && tr && S.tid !== tr.root.id) p.topic = S.tid;
  S.handoff[s.id] = { loading: true };
  S.drawer = "handoff";
  render();
  try {
    const j = await getContext(s, p);
    if (
      s.id !== S.sid ||
      j.revision !== sess()?.revision ||
      s.revision !== j.revision
    )
      throw Error("Session changed. Refresh the handoff before copying.");
    const text = handoffText(s, j);
    S.handoff[s.id] = { text, revision: j.revision };
    render();
    toast(
      (await copyText(text))
        ? `Handoff copied · revision ${j.revision}`
        : "Copy failed. Select the text below.",
      false,
    );
  } catch (e) {
    S.handoff[s.id] = { error: e instanceof Error ? e.message : String(e) };
    render();
    toast(e instanceof Error ? e.message : String(e), true);
  }
}
function syncSignals(s: Session) {
  const k = "stz:" + s.id;
  for (const g of ctl(s).signals) {
    if (g.kind !== "steer" || g.status !== "failed") continue;
    const mark = s.id + "\n" + g.id;
    if (!S.restored[mark] && !draft(k).trim()) S.drafts[k] = g.text || "";
    S.restored[mark] = true;
  }
}
function render() {
  const a = document.activeElement as HTMLElement | null,
    k = a?.dataset?.k;
  const sel =
    k &&
    a &&
    (a instanceof window.HTMLInputElement ||
      a instanceof window.HTMLTextAreaElement)
      ? [a.selectionStart, a.selectionEnd]
      : null;
  const scroll = {
    side: $("#side").scrollTop,
    insp: $("#insp").scrollTop,
    moves: $("#moves").scrollTop,
    goal: $("#goalpane").scrollTop,
  };
  renderSide();
  renderHead();
  renderAgent();
  renderLost();
  renderGoalPane();
  renderOverview();
  renderMap();
  renderMoves();
  renderInsp();
  $("#side").scrollTop = scroll.side;
  $("#insp").scrollTop = scroll.insp;
  $("#moves").scrollTop = scroll.moves;
  $("#goalpane").scrollTop = scroll.goal;
  if (S.scrollTo) {
    const id = S.scrollTo;
    S.scrollTo = null;
    if (S.view === "path") $("#moves").scrollTop = 0;
    else if (S.view === "map") scrollToNode(id, { center: true });
  }
  if (k) {
    const el = document.querySelector<HTMLElement>(
      '[data-k="' + CSS.escape(k) + '"]',
    );
    if (el && el !== document.activeElement) {
      el.focus({ preventScroll: true });
      if (
        sel &&
        (el instanceof window.HTMLInputElement ||
          el instanceof window.HTMLTextAreaElement)
      )
        try {
          el.setSelectionRange(sel[0], sel[1]);
        } catch {}
    }
  }
  keepDrafts();
}
function select(
  id: string,
  { scroll = true, open = true, center = false } = {},
) {
  const s = sess();
  if (!s) return;
  const tr = tree(s);
  if (!tr.by.has(id)) return;
  reveal(id, tr, open && id !== S.tid);
  if (id !== S.tid) {
    S.editing = false;
    S.panel = null;
  }
  S.tid = id;
  writeHash();
  render();
  if (S.view !== "map")
    $('[data-k="mv:' + CSS.escape(id) + '"]')?.scrollIntoView?.({
      block: "nearest",
    });
  else if (scroll) scrollToNode(id, { smooth: true, center });
}
function setView(v: string) {
  if (v === S.view && !S.review) return;
  S.review = false;
  if (v === "path" && S.sid) routeEnds.set(S.sid, S.tid ?? "");
  S.view = v;
  writeHash();
  render();
  if (v === "path" || v === "now") $("#moves").scrollTop = 0;
  if (v === "map" && S.tid) {
    const s = sess();
    if (s) {
      reveal(S.tid, tree(s), false);
      render();
      scrollToNode(S.tid, { center: true });
    }
  }
}
function editGoal(s: Session) {
  if (!S.gd[s.id]) {
    const g = s.goal ?? { destination: "", boundary: "", checks: [] };
    S.gd[s.id] = {
      destination: g.destination || "",
      boundary: g.boundary || "",
      checks: (g.checks || []).map((c) => ({
        label: c.label || "",
        evidence: c.evidence || "",
      })),
    };
  }
  S.goalOpen = true;
  render();
  $("#gdd")?.focus();
}
function editCover(s: Session) {
  if (!S.cd[s.id])
    S.cd[s.id] = {
      reqs: (s.requirements || []).map((r) => ({
        label: r.label || "",
        source: r.source || "",
        topic: r.topic ?? null,
      })),
    };
  S.goalOpen = true;
  render();
}
function setStruct(k: string, v: string) {
  const s = sess();
  if (!s) return false;
  let m;
  if (k === "gd:destination" || k === "gd:boundary") {
    if (S.gd[s.id])
      S.gd[s.id][k === "gd:boundary" ? "boundary" : "destination"] = v;
    return true;
  }
  if ((m = k.match(/^gd:c:(\d+):(label|evidence)$/))) {
    const c = S.gd[s.id]?.checks[+m[1]];
    if (c) c[m[2] === "label" ? "label" : "evidence"] = v;
    return true;
  }
  if ((m = k.match(/^cd:(\d+):(label|source|topic)$/))) {
    const r = S.cd[s.id]?.reqs[+m[1]];
    if (r) {
      if (m[2] === "topic") r.topic = v || null;
      else r[m[2] === "label" ? "label" : "source"] = v;
    }
    return true;
  }
  return false;
}
function sendRoute(t: Topic, patch: Partial<Route>) {
  const s = sess();
  if (!s || !t) return null;
  const r = routeOf(s, t.id, tree(s));
  return act({
    type: "route",
    id: t.id,
    route: {
      scope: r.scope,
      owner: r.owner,
      reason: r.reason,
      revisit: r.revisit,
      ...patch,
    },
  });
}
function sendCoverage(reqs: Requirement[], msg?: string) {
  return act({ type: "coverage", requirements: reqs }).then((r) => {
    if (r && msg) toast(msg);
    return r;
  });
}
function goPlan() {
  const s = sess(),
    tr = s && tree(s);
  if (!tr?.plan)
    return toast(
      "No plan on this map yet. A plan is an Action whose question starts “Plan:”.",
    );
  select(tr.plan.id, { center: true });
}
function cur() {
  const s = sess();
  return s && s.topics.find((t) => t.id === S.tid);
}
function editPatch(patch: Partial<Topic>) {
  const t = cur();
  if (t) dispatch(act({ type: "edit", id: t.id, patch }));
}
function sendAsk(text: string) {
  const s = sess(),
    t = cur();
  if (!s || !t || !text.trim()) return;
  if (!isOpen(s)) return toast(PAUSED_TIP);
  if (s.busy)
    return toast(
      "Wait for the current answer, or use Steer. Your draft is still here.",
    );
  if (!s.threadId) return toast("Asking needs a linked T3 thread.", true);
  const k = "ask:" + s.id + ":" + t.id;
  dispatch(
    act({ type: "ask", id: t.id, text: text.trim() }).then((r) => {
      if (r && draft(k).trim() === text.trim()) {
        delete S.drafts[k];
        renderInsp();
      }
    }),
  );
}
function clearEditDrafts() {
  const p = "e:" + S.sid + ":" + S.tid + ":";
  for (const k of Object.keys(S.drafts))
    if (k.startsWith(p)) delete S.drafts[k];
}
bindForms({
  setStruct,
  keepDrafts,
  KEEP,
  act,
  render,
  toast,
  cur,
  sendCoverage,
  sendRoute,
  loadChanges,
  sendAsk,
  clearEditDrafts,
});
bindCommands({
  select,
  writeHash,
  render,
  reconcile,
  act,
  cur,
  editPatch,
  clearEditDrafts,
  toast,
  keepDrafts,
  copyText,
  setView,
  editGoal,
  editCover,
  sendCoverage,
  sendRoute,
  loadHistory,
  loadChanges,
  markSeen,
  makeHandoff,
});
bindShortcuts({ act, cur, select, render, setView, goPlan, editPatch });
window.addEventListener("hashchange", () => {
  readHash();
  reconcile();
  render();
});
readHash();
render();
dispatch(load());
connect();

export type Commands = {
  KEEP: typeof KEEP;
  act: typeof act;
  clearEditDrafts: typeof clearEditDrafts;
  copyText: typeof copyText;
  cur: typeof cur;
  editCover: typeof editCover;
  editGoal: typeof editGoal;
  editPatch: typeof editPatch;
  goPlan: typeof goPlan;
  keepDrafts: typeof keepDrafts;
  loadChanges: typeof loadChanges;
  loadHistory: typeof loadHistory;
  makeHandoff: typeof makeHandoff;
  markSeen: typeof markSeen;
  reconcile: typeof reconcile;
  render: typeof render;
  select: typeof select;
  sendAsk: typeof sendAsk;
  sendCoverage: typeof sendCoverage;
  sendRoute: typeof sendRoute;
  setStruct: typeof setStruct;
  setView: typeof setView;
  toast: typeof toast;
  writeHash: typeof writeHash;
};
