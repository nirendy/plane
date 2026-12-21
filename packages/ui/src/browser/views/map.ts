import type { Tree } from "../navigation.js";
import type { Topic } from "@plane/protocol";
import {
  S,
  KIND_LABEL,
  H,
  GY,
  W,
  GX,
  sess,
  $,
  esc,
  threadInfo,
  stanceTag,
} from "../shared.js";
import { ancestors, tree, ctl } from "../navigation.js";
import { rule } from "../path.js";
const fkey = (id: string) => S.sid + ":" + id;
function folded(t: Topic, tr: Tree) {
  if (!tr.kids.get(t.id)!.length || t === tr.root) return false;
  const k = fkey(t.id);
  if (S.fold.has(k)) return S.fold.get(k);
  if (tr.planPath.has(t.id)) return false;
  if (t.state === "resolved" || t.stance === "rejected") return true;
  return tr.large && tr.par.get(t.id) === tr.root.id;
}
function reveal(id: string, tr: Tree, self = true) {
  for (const a of ancestors(id, tr))
    if (a !== tr.root.id) S.fold.set(fkey(a), false);
  if (self && id !== tr.root.id && tr.kids.get(id)?.length)
    S.fold.set(fkey(id), false);
}
function typeLabel(t: Topic, tr: Tree) {
  return t === tr.plan
    ? "Plan"
    : tr.phase.get(t.id)?.label || KIND_LABEL[t.kind] || t.kind;
}
function layout(tr: Tree) {
  const pos = new Map<string, { x: number; y: number; d: number }>(),
    order: string[] = [];
  let y = 0;
  const walk = (t: Topic, d: number): number => {
    order.push(t.id);
    const ks = folded(t, tr) ? [] : tr.kids.get(t.id)!;
    let my;
    if (!ks.length) {
      my = y;
      y += H + GY;
    } else {
      const ys = ks.map((k) => walk(k, d + 1));
      my = (ys[0] + ys[ys.length - 1]) / 2;
    }
    pos.set(t.id, { x: d * (W + GX), y: my, d });
    return my;
  };
  walk(tr.root, 0);
  return { pos, order };
}
function countDesc(id: string, tr: Tree) {
  let n = 0;
  for (const k of tr.kids.get(id)!) n += 1 + countDesc(k.id, tr);
  return n;
}
const nodes = new Map<string, HTMLElement & { _html?: string }>();
let mapSid: string | null = null,
  lastPos = new Map<string, { x: number; y: number; d: number }>(),
  lastTr: Tree | null = null;
function renderMap() {
  const s = sess(),
    cv = $("#canvas"),
    svg = $("#edges"),
    empty = $("#empty");
  $("#map").hidden = !!s && S.view !== "map";
  if (mapSid !== S.sid) {
    for (const el of nodes.values()) el.remove();
    nodes.clear();
    mapSid = S.sid;
  }
  if (!s || !s.topics.length) {
    svg.innerHTML = "";
    cv.style.width = cv.style.height = "0";
    empty.hidden = false;
    empty.textContent = !S.loaded
      ? "Loading…"
      : s
        ? "This session has no map yet."
        : "Create a session or start from a T3 thread.";
    return;
  }
  empty.hidden = true;
  if (S.view === "now") return;
  const tr = tree(s),
    { pos } = layout(tr);
  lastPos = pos;
  lastTr = tr;
  let mw = 0,
    mh = 0;
  const seen = new Set(),
    selPath = new Set([S.tid, ...ancestors(S.tid ?? tr.root.id, tr)]);
  let paths = "";
  for (const [id, p] of pos) {
    const t = tr.by.get(id)!;
    seen.add(id);
    mw = Math.max(mw, p.x + W);
    mh = Math.max(mh, p.y + H);
    const pid = tr.par.get(id);
    if (pid && pos.has(pid)) {
      const q = pos.get(pid)!,
        x1 = q.x + W,
        y1 = q.y + H / 2,
        x2 = p.x,
        y2 = p.y + H / 2,
        mx = (x1 + x2) / 2;
      const cls = [
        t.state === "open" ? "open" : "",
        t.stance === "rejected" ? "rejected" : "",
        selPath.has(id) ? "hot" : "",
      ].join(" ");
      paths += `<path class="${cls}" d="M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}"/>`;
    }
    let el = nodes.get(id),
      fresh = false;
    if (!el) {
      el = document.createElement("div");
      el.dataset.id = id;
      nodes.set(id, el);
      cv.appendChild(el);
      fresh = true;
    }
    const nk = tr.kids.get(id)!.length,
      isF = folded(t, tr);
    const active = id === s.brief?.phase;
    const html = `<button class="node-body" data-act="select" data-id="${esc(id)}" data-k="node:${esc(id)}" aria-label="${active ? "Current phase: " : ""}${esc(t.question)}" aria-pressed="${id === S.tid}">
        <span class="node-kind">${rule(s, id) !== "auto" ? `<b class="trail-badge">${esc(rule(s, id))} · </b>` : ""}${esc(typeLabel(t, tr))}${active ? " · CURRENT" : ""}${(() => {
          const o = ctl(s).owners[id];
          return o?.length && !(o.length === 1 && o[0] === s.threadId)
            ? ` · <span class="node-own">${esc(threadInfo(o[0], s).title.slice(0, 22))}${o.length > 1 ? " +" + (o.length - 1) : ""}</span>`
            : "";
        })()}</span>
        <span class="node-q">${esc(t.question)}</span>
        ${tr.phase.has(id) && t.next ? `<span class="node-meta phase-condition" title="${esc(t.next)}">${esc(t.next)}</span>` : `<span class="node-meta">${t.state !== "open" ? `<span class="pill ${t.state}">${t.state}</span>` : ""}${stanceTag(t, tr)}${t.importance === "high" ? '<span class="pill high">important</span>' : ""}${t.next && t.state === "open" ? `<span class="muted" style="font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">→ ${esc(t.next)}</span>` : ""}</span>`}
      </button>${nk && id !== tr.root.id ? `<button class="fold" data-act="fold" data-id="${esc(id)}" aria-label="${isF ? "Expand" : "Collapse"} ${nk} branches" aria-expanded="${!isF}">${isF ? "+" + countDesc(id, tr) : "–"}</button>` : ""}`;
    if (el._html !== html) {
      el.innerHTML = html;
      el._html = html;
    }
    el.className = `node${active ? " phase-now" : ""} k-${t.kind}${t === tr.plan ? " t-plan" : tr.phase.has(id) ? " t-phase" : ""} s-${t.state} st-${t.stance} i-${t.importance}${id === S.tid ? " sel" : ""}${id === s.focus ? " focus" : ""}${s.busy ? " busy" : ""}`;
    if (fresh) {
      el.style.transform = `translate(${p.x}px,${p.y}px)`;
      el.classList.add("enter");
      requestAnimationFrame(() => el.classList.remove("enter"));
    } else el.style.transform = `translate(${p.x}px,${p.y}px)`;
  }
  for (const [id, el] of nodes)
    if (!seen.has(id)) {
      el.remove();
      nodes.delete(id);
    }
  svg.innerHTML = paths;
  cv.style.width = mw + "px";
  cv.style.height = mh + "px";
  svg.setAttribute("width", String(mw));
  svg.setAttribute("height", String(mh));
}
function scrollToNode(id: string, { center = false, smooth = false } = {}) {
  const p = lastPos.get(id),
    m = $("#map"),
    cv = $("#canvas");
  if (!p || !lastTr) return;
  const vw = m.clientWidth,
    mobile = matchMedia("(max-width:820px)").matches;
  const vh = Math.max(
      140,
      m.clientHeight - (mobile ? $("#insp").offsetHeight : 0),
    ),
    pad = 24;
  const nx = cv.offsetLeft + p.x,
    ny = cv.offsetTop + p.y;
  let x1 = nx,
    y1 = ny,
    x2 = nx + W,
    y2 = ny + H;
  for (const k of lastTr.kids.get(id)! || []) {
    const q = lastPos.get(k.id);
    if (!q || folded(lastTr.by.get(id)!, lastTr)) continue;
    x2 = Math.max(x2, cv.offsetLeft + q.x + W);
    y1 = Math.min(y1, cv.offsetTop + q.y);
    y2 = Math.max(y2, cv.offsetTop + q.y + H);
  }

  if (x2 - x1 > vw - 2 * pad) x2 = x1 + Math.max(W, vw - 2 * pad);
  if (y2 - y1 > vh - 2 * pad) {
    const span = Math.max(H, vh - 2 * pad);
    y1 = Math.max(y1, Math.min(ny + H / 2 - span / 2, y2 - span));
    y2 = y1 + span;
  }
  let left = m.scrollLeft,
    top = m.scrollTop;
  if (center) {
    left = (x1 + x2) / 2 - vw / 2;
    top = (y1 + y2) / 2 - vh / 2;
  } else {
    if (x1 - pad < left) left = x1 - pad;
    else if (x2 + pad > left + vw) left = x2 + pad - vw;
    if (y1 - pad < top) top = y1 - pad;
    else if (y2 + pad > top + vh) top = y2 + pad - vh;
  }
  left = Math.max(0, Math.round(left));
  top = Math.max(0, Math.round(top));
  if (left === m.scrollLeft && top === m.scrollTop) return;
  const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
  m.scrollTo({ left, top, behavior: smooth && !calm ? "smooth" : "auto" });
}
export {
  reveal,
  renderMap,
  scrollToNode,
  layout,
  folded,
  typeLabel,
  fkey,
  nodes,
};
