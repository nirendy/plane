import type {
  Session,
  Goal,
  Requirement,
  Topic,
  State,
  Context,
} from "@plane/protocol";
import type { Tree } from "./navigation.js";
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
  reviewId: null as string | null,
  openPop: "",
  review: false,
  previewSid: null as string | null,
  data: { sessions: [], threads: [], warning: "" } as State,
  sid: null as string | null,
  tid: null as string | null,
  drafts: {} as Record<string, string>,
  fold: new Map<string, boolean>(),
  editing: false,
  creating: false,
  filter: "",
  pending: 0,
  live: false,
  loaded: false,
  want: true,
  scrollTo: null as string | null,
  view: "map",
  goalOpen: false,
  gd: {} as Record<string, Goal>,
  cd: {} as Record<string, { reqs: Requirement[] }>,
  panel: null as { key: string; which: string } | null,
  grp: {} as Record<string, boolean>,
  more: {} as Record<string, boolean>,
  mvOrder: [] as string[],
  lost: false,
  lostStep: 1,
  bundles: {} as Record<string, Set<string>>,
  restored: {} as Record<string, boolean>,
  replying: {} as Record<string, boolean>,
  revConfirm: false,

  drawer: "",
  hist: {} as Record<
    string,
    {
      items: Session["history"];
      before: number | null;
      done: boolean;
      loading: boolean;
      started: boolean;
    }
  >,
  chg: {} as Record<
    string,
    {
      since: number;
      items: NonNullable<Context["changes"]>;
      more: boolean;
      loading: boolean;
      loaded?: boolean;
      reset?: boolean;
    }
  >,
  ctx: {} as Record<
    string,
    { rev?: number; answer?: string; loading?: boolean }
  >,
  handoff: {} as Record<
    string,
    { revision?: number; loading?: boolean; text?: string; error?: string }
  >,
  base: {} as Record<string, number>,
  ansOpen: {} as Record<string, boolean>,
  steering: {} as Record<string, boolean>,
  ownEdit: null as string | null,
};
const $ = <T extends Element = HTMLElement>(
  s: string,
  r: ParentNode = document,
) => r.querySelector<T>(s)!;
const esc = (v: string | number | boolean | null | undefined) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c]!,
  );
const draft = (k: string, d = "") => (k in S.drafts ? S.drafts[k] : d);
const sess = () => S.data.sessions.find((s: Session) => s.id === S.sid) || null;
const UNREVIEWED =
  "Not reviewed on the map yet. This does not mean it was not agreed in the conversation. Confirm it to mark it agreed.";
function stanceTag(t: Topic, tr: Tree, always = false) {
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
const SCOPE_LABEL = Object.fromEntries(SCOPES);
const plural = (n: number, w: string) => n + " " + w + (n === 1 ? "" : "s");
const SHUT = new Set(["later", "outside", "answered"]);
const isOpen = (s: Session) => ctl(s).mode === "open";
const PAUSED_TIP =
  "The agent is paused or pausing. Resume first; your draft stays here.";
function threadInfo(id: string, s: Session) {
  const r =
    (S.data.activity || []).find((w) => w.id === id) ||
    (S.data.threads || []).find((t) => t.id === id);
  return {
    id,
    title:
      r?.title ||
      (s?.threadId === id ? "Main thread" : "Thread " + id.slice(0, 8)),
    status:
      (r && "status" in r && typeof r.status === "string" && r.status) || "",
    link: (r && "link" in r && typeof r.link === "string" && r.link) || "",
    main: s?.threadId === id,
  };
}
function threadChip(id: string, s: Session) {
  const w = threadInfo(id, s),
    label =
      esc(w.title) +
      (w.main ? ' <span class="muted">· main</span>' : "") +
      (w.status ? ` <span class="muted">· ${esc(w.status)}</span>` : "");
  return w.link
    ? `<a class="own-chip" href="${esc(w.link)}" target="_blank" rel="noopener noreferrer" title="${esc(id)}">${label}</a>`
    : `<span class="own-chip" title="${esc(id)}">${label}</span>`;
}
function lastAnswer(s: Session) {
  for (let i = s.history.length - 1; i >= 0; i--)
    if (s.history[i].who === "agent") return s.history[i];
  const c = S.ctx[s.id];
  return c?.answer ? { text: c.answer, at: "", topic: "" } : null;
}
async function getContext(s: Session, params: Record<string, string> = {}) {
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
  return j as Context;
}
const WHO = (w: string) =>
  w === "user"
    ? "You"
    : w === "agent"
      ? "Agent"
      : w === "system"
        ? "Plane"
        : esc(w || "");
const hkey = (s: Session, topic?: string) => s.id + (topic ? ":" + topic : "");
function mergedHistory(s: Session, topic = "") {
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
function histList(list: Session["history"], tr: Tree | null) {
  return `<ul class="hist">${list
    .slice()
    .reverse()
    .map((x) => {
      const t = tr?.by.get(x.topic);
      return `<li class="${x.who === "user" ? "user" : "agent"}"><span class="w">${WHO(x.who)} · ${esc(fmt(x.at))}${t && t !== tr?.root ? ` · <button class="lnk" data-act="select" data-id="${esc(t.id)}">${esc(t.question.slice(0, 50))}</button>` : ""}</span>${esc(x.text)}</li>`;
    })
    .join("")}</ul>`;
}
function moreHistory(s: Session, topic = "") {
  const h = S.hist[hkey(s, topic)];
  if (h?.done)
    return `<p class="hint">${h.items.length ? "Start of the history." : "No earlier entries."}</p>`;
  return `<button class="btn sm" data-act="hist-more" data-v="${esc(topic)}" ${h?.loading ? "disabled" : ""}>${h?.loading ? "Loading…" : h?.started ? "Load 20 earlier" : "Load earlier history"}</button>`;
}
function fmt(at: string) {
  const d = new Date(at);
  return isNaN(d.getTime())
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
