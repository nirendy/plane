import type { Topic } from "@plane/protocol";
import {
  sess,
  $,
  S,
  mergedHistory,
  draft,
  esc,
  stanceTag,
  UNREVIEWED,
  CHIPS,
  isOpen,
  PAUSED_TIP,
  KINDS,
  IMPS,
  STATES,
  STANCES,
  hkey,
  WHO,
  fmt,
  moreHistory,
} from "../shared.js";
import { tree, ancestors, phasesOf } from "../navigation.js";
import { typeLabel } from "./map.js";
import {
  isTicket,
  guide,
  ticketCard,
  movesBox,
  routeBox,
  coverBox,
  opt,
} from "./tickets.js";
import { policyControl } from "../path.js";
import { ownerBox } from "./agent.js";
function renderInsp() {
  const s = sess(),
    box = $("#insp");
  const t = s && s.topics.find((x) => x.id === S.tid);
  if (!t) {
    box.innerHTML = `<p class="muted">Select a topic on the map to browse it.</p>`;
    return;
  }
  const tr = tree(s),
    isRoot = t === tr.root,
    anc = ancestors(t.id, tr);
  const base = s.id + ":" + t.id,
    ek = (f: string) => "e:" + base + ":" + f;
  const hist = mergedHistory(s, t.id);
  const kids = tr.kids.get(t.id)!;

  const desc = new Set();
  (function d(id: string) {
    for (const k of tr.kids.get(id)!) {
      desc.add(k.id);
      d(k.id);
    }
  })(t.id);
  const parents = s.topics.filter((x) => x.id !== t.id && !desc.has(x.id));
  const curPar = draft(ek("parent"), tr.par.get(t.id) || "");
  const canAsk = !!s.threadId;
  const isPl = t === tr.plan || tr.phase.has(t.id);
  const isPlan = t === tr.plan,
    ph = isPlan ? phasesOf(tr) : [],
    other = isPlan ? kids.filter((k) => !tr.phase.has(k.id)) : kids;
  const kidBtn = (k: Topic) =>
    `<button data-act="select" data-id="${esc(k.id)}">${tr.phase.has(k.id) ? `<span class="node-kind">${esc(tr.phase.get(k.id)!.label)}${s.brief?.phase === k.id ? " · CURRENT" : ""}</span> ` : ""}<span class="pill ${k.state}">${k.state}</span>${tr.phase.has(k.id) ? " " + stanceTag(k, tr, true) : ""} ${esc(k.question)}${tr.phase.has(k.id) ? `<small class="phase-line">${esc(k.next)}</small>` : ""}</button>`;
  box.innerHTML = `
    <button class="grab" data-act="sheet" aria-label="Expand details"></button>
    ${anc.length ? `<nav class="path" aria-label="Path">${anc.map((a) => `<button data-act="select" data-id="${esc(a)}">${esc(tr.by.get(a)!.question)}</button><span>›</span>`).join("")}</nav>` : ""}
    <h2>${esc(t.question)}</h2>
    <div class="pills"><span class="pill${isPl ? " type" : ""}">${esc(typeLabel(t, tr))}</span><span class="pill ${t.state}">${t.state}</span>${stanceTag(t, tr, true)}${t.importance !== "normal" ? `<span class="pill ${t.importance === "high" ? "high" : ""}">${t.importance} importance</span>` : ""}${t.id === s.focus ? '<span class="pill open">current focus</span>' : ""}</div>
    ${isPl && t.stance === "proposed" ? `<p class="note-unrev">${esc(UNREVIEWED)}</p>` : ""}
    ${t.summary ? `<p class="summary">${esc(t.summary)}</p>` : `<p class="summary muted">No summary yet.</p>`}
    ${t.next && t.state === "open" ? `<div class="next"><div class="h">Suggested next</div><p>${esc(t.next)}</p>${canAsk ? `<button class="btn sm" data-act="ask-next" ${s.busy ? "disabled" : ""}>Draft a question about this step</button>` : ""}</div>` : ""}
    ${isTicket(s, t) ? (guide(s, tr)?.ids.includes(t.id) ? '<button class="btn primary" data-act="view" data-v="moves">One shared reply in Next moves</button>' : ticketCard(s, t, tr, "insp")) : ""}
    ${movesBox(s, t, tr, base, canAsk)}
    <div class="acts minor">
      ${t.stance !== "confirmed" ? `<button class="btn sm" data-act="stance" data-v="confirmed" data-id="${esc(t.id)}" title="C">${isPl ? "Mark agreed" : "Confirm"}</button>` : ""}
      ${t.stance !== "rejected" && !isRoot ? `<button class="btn sm" data-act="stance" data-v="rejected" data-id="${esc(t.id)}" title="X">Reject</button>` : ""}
      ${t.state !== "resolved" ? `<button class="btn sm" data-act="state" data-v="resolved" title="R">Resolve</button>` : ""}
      ${t.state === "resolved" ? `<button class="btn sm" data-act="state" data-v="open">Reopen</button>` : ""}
    </div>
    <form class="composer" data-form="ask">
      <textarea data-k="ask:${esc(base)}" rows="2" placeholder="${canAsk ? "Ask about this topic… Nothing is sent until you press Ask." : "Asking needs a linked T3 thread"}" aria-label="Ask about this topic" ${canAsk ? "" : "disabled"}>${esc(draft("ask:" + base))}</textarea>
      <div class="row">${canAsk ? CHIPS.map(([l, p]) => `<button type="button" class="btn ghost sm" data-act="chip" data-v="${esc(p)}">${l}</button>`).join("") : `<span class="note">Local draft: edit and add topics by hand, or create a session from a T3 thread to ask.</span>`}
        <span class="sp"></span>${canAsk ? `<button class="btn primary sm" type="submit" ${!isOpen(s) ? `disabled title="${PAUSED_TIP}"` : s.busy ? 'disabled title="Wait for the current answer. You can keep drafting. To redirect the running work, use Steer."' : ""}>Ask <span class="kbd">⌘↵</span></button>` : ""}</div>
    </form>
    ${isRoot ? "" : routeBox(s, t, tr, base)}
    <div class="sec"><h3>Context draft</h3><div class="trail-row">${policyControl(s, t, tr)} <button class="btn sm" data-act="walk" data-id="${esc(t.id)}">Path to here</button></div><p class="hint">Applies to this branch in the draft only. The chosen route, agent focus and scheduled tasks stay.</p></div>
    ${ownerBox(s, t, tr)}
    ${coverBox(s, t)}
    <div class="sec"><h3>Add a branch</h3><form class="addrow" data-form="add">
      <input class="field" data-k="add:${esc(base)}" value="${esc(draft("add:" + base))}" placeholder="New sub-question under this" aria-label="New sub-question"><button class="btn sm" type="submit">Add</button></form></div>
    ${ph.length ? `<div class="sec kids phases"><h3>Phases · ${ph.length}</h3>${ph.map(kidBtn).join("")}</div>` : ""}
    ${other.length ? `<div class="sec kids"><h3>${ph.length ? "Other branches" : "Branches"} · ${other.length}</h3>${other.map(kidBtn).join("")}</div>` : ""}
    <details class="sec" data-k="edit:${esc(base)}" ${S.editing ? "open" : ""}><summary>Correct / edit</summary>
      <form data-form="edit">
        <label class="lbl" for="eq">Question</label><textarea id="eq" class="field" rows="2" data-k="${esc(ek("question"))}">${esc(draft(ek("question"), t.question))}</textarea>
        <label class="lbl" for="es">Summary</label><textarea id="es" class="field" rows="3" data-k="${esc(ek("summary"))}">${esc(draft(ek("summary"), t.summary))}</textarea>
        <label class="lbl" for="en">Next step</label><input id="en" class="field" data-k="${esc(ek("next"))}" value="${esc(draft(ek("next"), t.next))}">
        ${isRoot ? "" : `<label class="lbl" for="ep">Belongs under</label><select id="ep" class="field" data-k="${esc(ek("parent"))}">${parents.map((p) => `<option value="${esc(p.id)}"${p.id === curPar ? " selected" : ""}>${esc(p.question.slice(0, 80))}</option>`).join("")}</select>`}
        <div class="grid2">
          <div><label class="lbl" for="ek">Kind</label><select id="ek" class="field" data-k="${esc(ek("kind"))}">${opt(KINDS, draft(ek("kind"), t.kind))}</select></div>
          <div><label class="lbl" for="ei">Relevance</label><select id="ei" class="field" data-k="${esc(ek("importance"))}">${opt(IMPS, draft(ek("importance"), t.importance))}</select></div>
          <div><label class="lbl" for="est">State</label><select id="est" class="field" data-k="${esc(ek("state"))}">${opt(STATES, draft(ek("state"), t.state))}</select></div>
          <div><label class="lbl" for="esn">Stance</label><select id="esn" class="field" data-k="${esc(ek("stance"))}">${opt(STANCES, draft(ek("stance"), t.stance))}</select></div>
        </div>
        <div class="acts" style="margin-top:10px"><button class="btn primary sm" type="submit">Save correction</button><button class="btn ghost sm" type="button" data-act="edit-reset">Discard</button></div>
      </form></details>
    <details class="sec" open><summary>Origin</summary><p class="source">${t.source ? esc(t.source) : "No recorded origin."}</p></details>
    <details class="sec" ${hist.length ? "open" : ""}><summary>History · ${S.hist[hkey(s, t.id)]?.started ? hist.length : "recent"}</summary>
      ${hist.length ? `<ul class="hist">${hist.map((h) => `<li class="${h.who}"><span class="w">${WHO(h.who)} · ${esc(fmt(h.at))}</span>${esc(h.text)}</li>`).join("")}</ul>` : '<p class="muted" style="margin:0 0 6px">Nothing recent on this topic.</p>'}
      ${moreHistory(s, t.id)}</details>
  `;
}
export { renderInsp };
