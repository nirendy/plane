import { ctl } from "./navigation.js";
const W = 248,
  H = 92,
  GX = 64,
  GY = 16;
const KINDS = ["question", "idea", "term", "action"];
const STATES = ["open", "parked", "resolved"];
const STANCES = ["proposed", "confirmed", "rejected"];
const IMPS = ["high", "normal", "low"];
const KIND_LABEL = {
  question: "Question",
  idea: "Reframe / idea",
  term: "Term",
  action: "Action",
};
const CHIPS = [
  ["Clarify", "Clarify this: "],
  ["Go deeper", "Go deeper on this: "],
  ["Challenge", "Challenge this framing: "],
  ["Example", "Give a concrete example for this."],
];
const S = {
  data: { sessions: [], threads: [], warning: "" },
  sid: null,
  tid: null,
  drafts: {},
  fold: new Map(),
  editing: false,
  creating: false,
  filter: "",
  pending: 0,
  live: false,
  loaded: false,
  want: true,
  scrollTo: null,
  view: "map",
  goalOpen: false,
  gd: {},
  cd: {},
  panel: null,
  grp: {},
  more: {},
  mvOrder: [],
  lost: false,
  lostStep: 1,
  bundles: {},
  restored: {},
  replying: {},
  revConfirm: false,

  drawer: "",
  hist: {},
  chg: {},
  ctx: {},
  handoff: {},
  base: {},
  ansOpen: {},
  steering: {},
  ownEdit: null,
};
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
const draft = (k, d = "") => (k in S.drafts ? S.drafts[k] : d);
const sess = () => S.data.sessions.find((s) => s.id === S.sid) || null;
const UNREVIEWED =
  "Not reviewed on the map yet. This does not mean it was not agreed in the conversation. Confirm it to mark it agreed.";
function stanceTag(t, tr, always = false) {
  const pl = t === tr.plan || tr.phase.has(t.id);
  if (t.stance === "proposed")
    return pl
      ? `<span class="pill unreviewed" title="${esc(UNREVIEWED)}">unreviewed</span>`
      : '<span class="pill proposed">proposed</span>';
  if (t.stance === "confirmed")
    return pl
      ? '<span class="pill agreed">agreed</span>'
      : always
        ? '<span class="pill confirmed">confirmed</span>'
        : "";
  return `<span class="pill ${esc(t.stance)}">${esc(t.stance)}</span>`;
}
const SCOPES = [
  ["in", "In scope"],
  ["unclear", "Unclear"],
  ["outside", "Outside"],
];
const OWNERS = [
  ["user", "You"],
  ["agent", "Agent"],
  ["none", "Nobody"],
];
const SCOPE_LABEL = Object.fromEntries(SCOPES),
  OWNER_LABEL = { user: "You", agent: "Agent", none: "No owner" };
const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
const SHUT = new Set(["later", "outside", "answered"]);
const isOpen = (s) => ctl(s).mode === "open";
const PAUSED_TIP =
  "The agent is paused or pausing. Resume first; your draft stays here.";
function threadInfo(id, s) {
  const r =
    (S.data.activity || []).find((w) => w.id === id) ||
    (S.data.threads || []).find((t) => t.id === id);
  return {
    id,
    title:
      r?.title ||
      (s?.threadId === id ? "Main thread" : "Thread " + id.slice(0, 8)),
    status: r?.status || "",
    link: r?.link || "",
    main: s?.threadId === id,
  };
}
function threadChip(id, s) {
  const w = threadInfo(id, s),
    label =
      esc(w.title) +
      (w.main ? ' <span class="muted">· main</span>' : "") +
      (w.status ? ` <span class="muted">· ${esc(w.status)}</span>` : "");
  return w.link
    ? `<a class="own-chip" href="${esc(w.link)}" target="_blank" rel="noopener noreferrer" title="${esc(id)}">${label}</a>`
    : `<span class="own-chip" title="${esc(id)}">${label}</span>`;
}
function lastAnswer(s) {
  for (let i = s.history.length - 1; i >= 0; i--)
    if (s.history[i].who === "agent") return s.history[i];
  const c = S.ctx[s.id];
  return c?.answer ? { text: c.answer, at: "", topic: "" } : null;
}
async function getContext(s, params = {}) {
  const r = await fetch(
    "/api/context?" + new URLSearchParams({ session: s.id, ...params }),
    { cache: "no-store" },
  );
  let j = null;
  try {
    j = await r.json();
  } catch {}
  if (!r.ok || !j)
    throw new Error(j?.error || "Context request failed (" + r.status + ")");
  return j;
}
const WHO = (w) =>
  w === "user"
    ? "You"
    : w === "agent"
      ? "Agent"
      : w === "system"
        ? "Plane"
        : esc(w || "");
const hkey = (s, topic) => s.id + (topic ? ":" + topic : "");
function mergedHistory(s, topic = "") {
  const h = S.hist[hkey(s, topic)],
    out = [],
    keys = new Set();
  for (const x of [
    ...(h?.items || []),
    ...s.history.filter((x) => !topic || x.topic === topic),
  ]) {
    const k = x.at + "\n" + x.who + "\n" + x.text;
    if (keys.has(k)) continue;
    keys.add(k);
    out.push(x);
  }
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}
function histList(s, list, tr) {
  return `<ul class="hist">${list
    .slice()
    .reverse()
    .map((x) => {
      const t = tr?.by.get(x.topic);
      return `<li class="${x.who === "user" ? "user" : "agent"}"><span class="w">${WHO(x.who)} · ${esc(fmt(x.at))}${t && t !== tr.root ? ` · <button class="lnk" data-act="select" data-id="${esc(t.id)}">${esc(t.question.slice(0, 50))}</button>` : ""}</span>${esc(x.text)}</li>`;
    })
    .join("")}</ul>`;
}
function moreHistory(s, topic = "") {
  const h = S.hist[hkey(s, topic)];
  if (h?.done)
    return `<p class="hint">${h.items.length ? "Start of the history." : "No earlier entries."}</p>`;
  return `<button class="btn sm" data-act="hist-more" data-v="${esc(topic)}" ${h?.loading ? "disabled" : ""}>${h?.loading ? "Loading…" : h?.started ? "Load 20 earlier" : "Load earlier history"}</button>`;
}
function fmt(at) {
  const d = new Date(at);
  return isNaN(d)
    ? at
    : d.toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}
export {
  S,
  sess,
  draft,
  hkey,
  getContext,
  $,
  esc,
  isOpen,
  PAUSED_TIP,
  KIND_LABEL,
  H,
  GY,
  W,
  GX,
  threadInfo,
  stanceTag,
  fmt,
  lastAnswer,
  mergedHistory,
  histList,
  moreHistory,
  WHO,
  threadChip,
  plural,
  SCOPES,
  OWNERS,
  SCOPE_LABEL,
  SHUT,
  UNREVIEWED,
  CHIPS,
  KINDS,
  IMPS,
  STATES,
  STANCES,
};
