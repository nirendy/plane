import {
  S,
  sess,
  draft,
  hkey,
  getContext,
  $,
  esc,
  isOpen,
  PAUSED_TIP,
} from "./shared.js";
import { reveal, renderMap, scrollToNode } from "./map.js";
import { tree, receipt, ctl, goalOf, routeOf } from "./navigation.js";
import { routeEnds } from "./path.js";
import { handoffText } from "./handoff.js";
import { renderSide } from "./sessions.js";
import { renderAgent } from "./agent.js";
import { renderLost, renderOverview } from "./guide.js";
import { renderGoalPane } from "./goals.js";
import { renderMoves } from "./moves.js";
import { renderInsp } from "./inspector.js";
import {
  briefOf,
  guide,
  deferred,
  reviewed,
  tickets,
  measureLine,
  involvementModes,
} from "./tickets.js";
import { bindForms } from "./forms.js";
import { bindCommands } from "./commands.js";
import { bindShortcuts } from "./shortcuts.js";
const KEEP = /^(rep|ask|ans|stz):/,
  STORE = "plane:drafts";
try {
  const d = JSON.parse(localStorage.getItem(STORE) || "{}");
  for (const k in d)
    if (KEEP.test(k) && typeof d[k] === "string") S.drafts[k] = d[k];
} catch {}
let kept = "";
function keepDrafts() {
  const d = {};
  for (const k in S.drafts)
    if (KEEP.test(k) && S.drafts[k].trim()) d[k] = S.drafts[k];
  const j = JSON.stringify(d);
  if (j === kept) return;
  kept = j;
  try {
    localStorage.setItem(STORE, j);
  } catch {}
}
let loading = null,
  again = false;
async function load() {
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
      toast(e.message, true);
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
  if (!ss.find((s) => s.id === S.sid)) S.sid = ss[0]?.id || null;
  const s = sess();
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
function syncDelivery(s) {
  if (!s.delivery) return;
  for (const a of [s.delivery, ...(s.delivery.related || [])])
    syncOne(s, receipt(s, a.id));
}
function syncOne(s, d) {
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
async function act(action, sessionId = S.sid) {
  const s = S.data.sessions.find((x) => x.id === sessionId);
  const body = { action };
  if (action.type !== "create") {
    body.sessionId = sessionId;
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
    return j;
  } catch (e) {
    S.pending--;
    toast(e.message, true);
    load();
    return null;
  }
}
function connect() {
  const es = new EventSource("/api/events");
  let t = null;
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
  S.view = ["moves", "path"].includes(p.get("v")) ? p.get("v") : "map";
  if (S.view === "path" && S.sid) routeEnds.set(S.sid, p.get("end") || S.tid);
  S.review = S.view === "moves" && p.get("review") === "1";
}
function writeHash() {
  const p = new URLSearchParams();
  if (S.sid) p.set("s", S.sid);
  if (S.tid) p.set("t", S.tid);
  if (S.view === "moves") {
    p.set("v", "moves");
    if (S.review) p.set("review", "1");
  }
  if (S.view === "path") {
    p.set("v", "path");
    const end = routeEnds.get(S.sid);
    if (end && end !== S.tid) p.set("end", end);
  }
  const h = "#" + p;
  if (location.hash !== h) history.replaceState(null, "", h);
}
const SEEN = "plane:seen";
let seen = {};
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
async function loadHistory(s, topic = "") {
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
    const p = { history: "1" };
    if (topic) p.topic = topic;
    if (h.started && h.before != null) p.before = String(h.before);
    const j = await getContext(s, p);
    const got = (j.history || []).filter((x) => !topic || x.topic === topic);
    h.items = [...got, ...h.items];
    h.started = true;
    h.before = Number.isInteger(j.before) ? j.before : null;
    h.done = h.before === null;
  } catch (e) {
    toast(e.message, true);
  }
  h.loading = false;
  render();
}
async function loadChanges(s, since, append = false) {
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
    toast(e.message, true);
  }
  c.loading = false;
  render();
}
async function copyText(text) {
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
async function makeHandoff(s) {
  const tr = s.topics.length ? tree(s) : null,
    p = {};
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
    S.handoff[s.id] = { error: e.message };
    render();
    toast(e.message, true);
  }
}
function syncSignals(s) {
  const k = "stz:" + s.id;
  for (const g of ctl(s).signals) {
    if (g.kind !== "steer" || g.status !== "failed") continue;
    const mark = s.id + "\n" + g.id;
    if (!S.restored[mark] && !draft(k).trim()) S.drafts[k] = g.text || "";
    S.restored[mark] = true;
  }
}
function render() {
  const a = document.activeElement,
    k = a?.dataset?.k;
  const sel =
    k && "selectionStart" in a ? [a.selectionStart, a.selectionEnd] : null;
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
    const el = document.querySelector('[data-k="' + CSS.escape(k) + '"]');
    if (el && el !== document.activeElement) {
      el.focus({ preventScroll: true });
      if (sel && "setSelectionRange" in el)
        try {
          el.setSelectionRange(sel[0], sel[1]);
        } catch {}
    }
  }
  keepDrafts();
}
function renderSideStatus() {
  const c = $(".conn");
  if (c) {
    c.classList.toggle("on", S.live);
    c.title = S.live ? "Live" : "Reconnecting…";
  }
}
function renderHead() {
  const s = sess(),
    h = $("#head");
  if (!s) {
    h.innerHTML = `<div class="intent"><button class="btn sm only-mobile" data-act="nav">Sessions</button></div>`;
    return;
  }
  const root = s.topics[0],
    g = goalOf(s),
    dest = g?.destination?.trim(),
    br = briefOf(s);
  const editing = !!(S.gd[s.id] || S.cd[s.id]),
    paneOn = S.goalOpen || editing;
  const thread = s.threadId
    ? (S.data.threads || []).find((t) => t.id === s.threadId)
    : null;
  const mode = s.involvement || "checkpoints",
    tr = s.topics.length ? tree(s) : null,
    request = tr && guide(s, tr);
  const nt = !tr
      ? 0
      : request
        ? Number(!deferred(s, request)) +
          (s.decisionQueue || []).filter((x) => !deferred(s, x.request)).length
        : reviewed(s) ||
            (s.delivery?.guided && !s.brief?.nextTicket) ||
            mode === "blockers"
          ? 0
          : tickets(s, tr).length,
    ml = measureLine(s);
  h.innerHTML = `<div class="intent">
    <div class="crumbs"><button class="btn ghost sm only-mobile" data-act="nav" aria-label="Sessions">☰</button>
      <span>${esc(s.title)}</span><span>·</span>
      <input class="groupin" data-k="group:${esc(s.id)}" value="${esc(draft("group:" + s.id, s.group))}" placeholder="Add group" aria-label="Session group">
      <span>·</span><span title="${esc(s.threadId || "")}">${s.threadId ? "T3 · " + esc(thread?.title || "linked thread") : "Local session · nothing is sent"}</span>
      <label title="${involvementModes[mode][1]} Permissions stay unchanged.">Involvement <select class="involvement" aria-label="Involvement for this session" ${s.busy ? "disabled" : ""}>${Object.entries(
        involvementModes,
      )
        .map(
          ([key, [label]]) =>
            `<option value="${key}" ${key === mode ? "selected" : ""}>${label}</option>`,
        )
        .join("")}</select></label></div>
    <div class="goal-lbl">${dest ? "Goal" : "Guiding question"}</div>
    <h1 title="${esc(g?.boundary ? "Boundary: " + g.boundary : "")}">${esc(dest || root?.question || s.title)}</h1>
    <div class="now">${
      br
        ? `<span class="now-k">Now</span>${br.phase ? `<button class="now-ph" data-act="select" data-id="${esc(br.phase.id)}" title="Go to this phase">${esc(br.phase.question)}</button>` : br.missing ? '<span class="muted">phase topic missing</span>' : ""}${br.status ? `<span class="now-st">${esc(br.status)}</span>` : ""}`
        : `<span class="now-k">Now</span><span class="muted">No status from the agent yet.</span>`
    }</div>
    ${request && !deferred(s, request) && (S.view !== "moves" || S.review) ? `<button class="btn decision-prompt" data-act="decision" data-id="${esc(s.id)}"><b>${request.timing === "blocker" ? "Blocked · needs you" : "Decision"}</b> · ${esc(request.question)}</button>` : ""}
    ${br?.next ? `<div class="now next-owner"><span class="now-k">Next</span><span>${esc(br.next)}</span></div>` : ""}
    <div class="measure">
      <button class="btn lostbtn${S.lost ? " on" : ""}" data-act="lost" aria-expanded="${S.lost}" title="Goal, where we are, and the one next decision (I)">I’m lost · Catch me up</button>
      ${nt ? `<button class="meas you" data-act="view" data-v="moves" title="Open tickets waiting on you"><b>${nt}</b> ${nt === 1 ? "needs" : "need"} you</button>` : ""}
      <button class="meas${ml.cls}" data-act="goal-pane" aria-expanded="${paneOn}" title="Goal, milestone checks and coverage">${ml.html}</button>
    </div>
  </div>
  <div class="tools">
    ${s.busy ? `<span class="status busy"><span class="dot"></span>Agent thinking</span>` : ""}
    ${s.error ? `<span class="status err" title="${esc(s.error)}">⚠ ${esc(s.error.slice(0, 60))}</span>` : ""}
    ${S.pending ? `<span class="status muted">Saving…</span>` : ""}
    <span class="seg" role="group" aria-label="View"><button data-act="view" data-v="path" aria-pressed="${S.view === "path"}">Path</button><button data-act="view" data-v="moves" aria-pressed="${S.view === "moves"}" title="Next moves (M)">Next moves</button><button data-act="view" data-v="map" aria-pressed="${S.view === "map"}" title="Map (M)">Map</button></span>
    <button class="btn sm" data-act="undo" title="Undo last change (Z)">Undo</button>
    <button class="btn ghost sm" data-act="help" aria-label="Keyboard shortcuts">?</button>
  </div>`;
  h.querySelector(".involvement").value = mode;
}
function select(id, { scroll = true, open = true, center = false } = {}) {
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
function setView(v) {
  if (v === S.view && !S.review) return;
  S.review = false;
  if (v === "path" && S.sid) routeEnds.set(S.sid, S.tid);
  S.view = v;
  writeHash();
  render();
  if (v === "path") $("#moves").scrollTop = 0;
  if (v === "map" && S.tid) {
    const s = sess();
    if (s) {
      reveal(S.tid, tree(s), false);
      render();
      scrollToNode(S.tid, { center: true });
    }
  }
}
function editGoal(s) {
  if (!S.gd[s.id]) {
    const g = s.goal || {};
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
function editCover(s) {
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
function setStruct(k, v) {
  const s = sess();
  if (!s) return false;
  let m;
  if (k === "gd:destination" || k === "gd:boundary") {
    if (S.gd[s.id]) S.gd[s.id][k.slice(3)] = v;
    return true;
  }
  if ((m = k.match(/^gd:c:(\d+):(label|evidence)$/))) {
    const c = S.gd[s.id]?.checks[+m[1]];
    if (c) c[m[2]] = v;
    return true;
  }
  if ((m = k.match(/^cd:(\d+):(label|source|topic)$/))) {
    const r = S.cd[s.id]?.reqs[+m[1]];
    if (r) r[m[2]] = m[2] === "topic" ? v || null : v;
    return true;
  }
  return false;
}
function sendRoute(t, patch) {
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
function sendCoverage(reqs, msg) {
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
function editPatch(patch) {
  const t = cur();
  if (t) act({ type: "edit", id: t.id, patch });
}
function sendAsk(text) {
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
  act({ type: "ask", id: t.id, text: text.trim() }).then((r) => {
    if (r && draft(k).trim() === text.trim()) {
      delete S.drafts[k];
      renderInsp();
    }
  });
}
function clearEditDrafts() {
  const p = "e:" + S.sid + ":" + S.tid + ":";
  for (const k of Object.keys(S.drafts))
    if (k.startsWith(p)) delete S.drafts[k];
}
let tt = null;
function toast(msg, err = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.className = "on" + (err ? " err" : "");
  clearTimeout(tt);
  tt = setTimeout(
    () => {
      el.className = "";
    },
    err ? 4200 : 1800,
  );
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
load();
connect();
export {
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
  select,
  writeHash,
  reconcile,
  editPatch,
  copyText,
  setView,
  editGoal,
  editCover,
  loadHistory,
  markSeen,
  makeHandoff,
  goPlan,
};
