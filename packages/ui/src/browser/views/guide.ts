import type { Topic, Session, Activity } from "@plane/protocol";
import { sess, $, S, esc, WHO, fmt, stanceTag } from "../shared.js";
import { tree, goalOf, routeOf, ctl, phasesOf } from "../navigation.js";
import {
  briefOf,
  guide,
  deferred,
  reviewed,
  tickets,
  measureLine,
} from "./tickets.js";
import { layout, folded } from "./map.js";
function renderLost() {
  const s = sess(),
    p = $("#lost");
  if (!s || !S.lost || !s.topics.length) {
    p.hidden = true;
    p.innerHTML = "";
    return;
  }
  p.hidden = false;
  const tr = tree(s),
    g = goalOf(s),
    br = briefOf(s),
    f = tr.by.get(s.focus),
    step = S.lostStep;
  const g1 = guide(s, tr),
    tk =
      deferred(s, g1) ||
      (!g1 && s.involvement === "blockers") ||
      reviewed(s) ||
      (s.delivery?.guided && !s.brief?.nextTicket)
        ? null
        : tickets(s, tr)[0] || null,
    r = tk && routeOf(s, tk.id, tr),
    dec = tk && s.decisions?.[tk.id];
  const why = tk
    ? r?.reason ||
      (dec && dec.options[dec.recommended]
        ? `Recommended: ${dec.options[dec.recommended].label}. ${dec.options[dec.recommended].tradeoff}`
        : "") ||
      tk.summary ||
      "No reason recorded."
    : "";
  const steps = [
    `<li><span class="lk">Goal</span><p>${g?.destination?.trim() ? esc(g.destination) : `<span class="muted">No goal set. Guiding question:</span> ${esc(tr.root.question)}`}</p></li>`,
    `<li><span class="lk">Where we are</span><p>${br ? `${br.phase ? `<b>${esc(br.phase.question)}</b>${br.status ? " — " : ""}` : ""}${esc(br.status)}` : '<span class="muted">The agent has not reported a phase or status yet.</span>'}</p>
      ${f && f !== br?.phase ? `<p class="hint">Your focus: ${esc(f.question)}</p>` : ""}</li>`,
    tk
      ? `<li><span class="lk">Next decision</span><p><b>${esc(g1?.question || tk.question)}</b></p><p class="hint">Why: ${esc(g1?.why || why)}</p>
        <div class="acts"><button class="btn primary sm" data-act="lost-jump" data-id="${esc(tk.id)}">Jump there</button></div></li>`
      : `<li><span class="lk">Next decision</span><p class="muted">No input needed from you right now.</p>${br?.next ? `<p class="hint">Next: ${esc(br.next)}</p>` : ""}
        ${f ? `<div class="acts"><button class="btn sm" data-act="lost-jump" data-id="${esc(f.id)}">Go to focus</button></div>` : ""}</li>`,
  ];
  const hist = s.history.slice(-3).reverse();
  p.innerHTML = `<div class="lost-in"><div class="gp-head"><b>Catch me up</b><button class="btn ghost sm" data-act="lost" aria-label="Close catch up">Close</button></div>
    <ol class="lost-steps">${steps.slice(0, step).join("")}</ol>
    <div class="acts">${step < steps.length ? `<button class="btn sm" data-act="lost-more">${["", "Where are we?", "What do I decide next?"][step]} ›</button><button class="btn ghost sm" data-act="lost-all">Show all</button>` : ""}</div>
    ${
      step >= steps.length
        ? `<details class="lost-ctx"><summary>More context</summary>
      ${g?.boundary?.trim() ? `<p><b>Boundary</b> ${esc(g.boundary)}</p>` : ""}
      ${br?.next && tk ? `<p><b>Agent suggests</b> ${esc(br.next)}</p>` : ""}
      <p><b>Measures</b> ${measureLine(s).html}</p>
      ${hist.length ? `<ul class="hist">${hist.map((x) => `<li class="${x.who}"><span class="w">${WHO(x.who)} · ${esc(fmt(x.at))}</span>${esc(x.text.length > 220 ? x.text.slice(0, 219) + "…" : x.text)}</li>`).join("")}</ul>` : ""}
    </details>`
        : ""
    }</div>`;
}
function workstream(s: Session) {
  if (!s.threadId) return "";
  const rows = S.data.activity || [],
    root = rows.find((w) => w.id === s.threadId);
  if (!root) return '<span class="hint">T3 activity unavailable</span>';
  const seen = new Set(),
    parts: string[] = [];
  let active = 0;
  function visit(w: Activity, depth: number) {
    if (seen.has(w.id)) return;
    seen.add(w.id);
    if (w.status === "running") active++;
    const owns = Object.entries(ctl(s).owners).filter(
      ([id, v]) => v?.includes(w.id) && s.topics.some((t) => t.id === id),
    );
    parts.push(
      `<div class="it work-row" style="padding-left:${12 + Math.min(depth, 6) * 12}px"><span class="node-kind">${depth ? esc(w.kind || "subthread") : "Main thread"} · ${esc(w.status || "no run")}</span><span class="q">${w.link ? `<a href="${esc(w.link)}" target="_blank" rel="noopener noreferrer">${esc(w.title)}</a>` : esc(w.title)}</span>${owns.length ? `<span class="owns">Owns ${owns.map(([id]) => `<button class="lnk" data-act="select" data-id="${esc(id)}">${esc(s.topics.find((t) => t.id === id)!.question.slice(0, 40))}</button>`).join(" · ")}</span>` : depth ? "" : '<span class="owns muted">Owns everything not assigned elsewhere</span>'}</div>`,
    );
    for (const child of rows)
      if (child.parent === w.id) visit(child, depth + 1);
  }
  visit(root, 0);
  return `<details data-pop="work"${S.openPop === "work" ? " open" : ""}><summary><b>T3</b> · ${active ? active + " running" : "No active run"} · ${parts.length - 1} children</summary><div class="pop"><p class="hint">Run status tracks agent activity, not whether the goal is met. Writing a next step does not start or schedule it. Set owners on a topic in its details.</p>${parts.join("")}</div></details>`;
}
function renderOverview() {
  const s = sess(),
    o = $("#overview");
  if (!s || S.view === "now") {
    o.innerHTML = "";
    return;
  }
  const tr = tree(s),
    live = (t: Topic) => t.stance !== "rejected";
  const ends = s.topics.filter(
    (t) =>
      live(t) &&
      t.state === "open" &&
      !tr.kids.get(t.id)!.some((k) => live(k) && k.state === "open"),
  );
  const props = s.topics.filter((t) => t.stance === "proposed");
  const terms = s.topics.filter((t) => t.kind === "term" && live(t));
  const parked = s.topics.filter((t) => t.state === "parked" && live(t));
  const openSet = S.openPop || "";
  const item = (t: Topic, extra = "") =>
    `<button class="it" data-act="select" data-id="${esc(t.id)}"><span class="q">${esc(t.question)}</span>${extra}</button>`;
  const pop = (
    key: string,
    label: string,
    list: unknown[],
    body: string,
  ) => `<details data-pop="${key}"${openSet === key ? " open" : ""}><summary><b>${list.length}</b> ${label}</summary>
    <div class="pop">${list.length ? body : `<div class="none">Nothing here.</div>`}</div></details>`;
  let planHtml = "";
  if (tr.plan) {
    const ph = phasesOf(tr),
      done = ph.filter((p) => p.state === "resolved").length;
    const row = (
      t: Topic,
      label: string,
    ) => `<button class="it plan-it" data-act="select" data-id="${esc(t.id)}">
      <span class="pl"><span class="node-kind">${esc(label)}${s.brief?.phase === t.id ? " · CURRENT" : ""}</span><span class="pill ${t.state}">${t.state}</span>${stanceTag(t, tr, true)}</span>
      <span class="q">${esc(t.question)}</span>${t.next && t.state === "open" ? `<span class="n">${esc(t.next)}</span>` : ""}</button>`;
    planHtml = `<details data-pop="plan" class="plan-pop"${openSet === "plan" ? " open" : ""}><summary title="The plan and its phases (L)"><b>Plan</b> · ${ph.length ? `${done}/${ph.length} phases done` : "no phases"}</summary>
      <div class="pop">${row(tr.plan, "Plan")}${ph.length ? `<div class="phases">${ph.map((p) => row(p, tr.phase.get(p.id)!.label)).join("")}</div>` : '<div class="none">No “Phase 1…” branches under the plan yet.</div>'}</div></details>`;
  }
  let foldHtml = "";
  if (tr.large && S.view === "map") {
    const { pos } = layout(tr),
      anyShut = [...pos.keys()].some((id: string) =>
        folded(tr.by.get(id)!, tr),
      );
    foldHtml = anyShut
      ? `<button class="ov-btn" data-act="expand-all" title="Open every branch">Expand all</button>`
      : `<button class="ov-btn" data-act="outline" title="Collapse to first-level branches, keeping the selection and plan open">Outline</button>`;
  }
  o.innerHTML =
    `<button class="ov-btn" data-act="review-loose" aria-pressed="${!!S.review && S.view === "moves"}">Review loose ends</button>` +
    planHtml +
    workstream(s) +
    pop(
      "ends",
      "open branch ends",
      ends,
      ends
        .map((t) =>
          item(t, t.next ? `<span class="n">${esc(t.next)}</span>` : ""),
        )
        .join(""),
    ) +
    pop(
      "props",
      "proposals",
      props,
      props
        .map(
          (t) =>
            item(
              t,
              t.summary
                ? `<span class="muted" style="font-size:12px">${esc(t.summary)}</span>`
                : "",
            ) +
            `<div class="acts"><button class="btn sm" data-act="stance" data-v="confirmed" data-id="${esc(t.id)}">Confirm</button><button class="btn sm ghost" data-act="stance" data-v="rejected" data-id="${esc(t.id)}">Reject</button></div>`,
        )
        .join(""),
    ) +
    pop(
      "terms",
      "terms",
      terms,
      terms
        .map((t) =>
          item(
            t,
            t.summary
              ? `<span class="muted" style="font-size:12px">${esc(t.summary)}</span>`
              : "",
          ),
        )
        .join(""),
    ) +
    pop("parked", "parked", parked, parked.map((t) => item(t)).join("")) +
    pop(
      "hist",
      "recent",
      s.history,
      s.history
        .slice()
        .reverse()
        .map((h) => {
          const t = tr.by.get(h.topic);
          return `<button class="it" data-act="select" data-id="${esc(h.topic)}"><span class="muted" style="font-size:11px">${WHO(h.who)} · ${esc(fmt(h.at))}${t ? " · " + esc(t.question.slice(0, 50)) : ""}</span><span class="q" style="font-size:13px">${esc(h.text)}</span></button>`;
        })
        .join("") +
        (s.threadId
          ? `<div class="acts"><button class="btn sm" data-act="drawer" data-v="history">Earlier history…</button></div>`
          : ""),
    ) +
    foldHtml;
}
export { renderLost, renderOverview };
