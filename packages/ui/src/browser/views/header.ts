import { S, sess, draft, $, esc } from "../shared.js";
import { tree, goalOf } from "../navigation.js";
import {
  briefOf,
  guide,
  deferred,
  reviewed,
  tickets,
  measureLine,
  involvementModes,
} from "./tickets.js";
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
      <span>·</span><span title="${esc(s.threadId || "")}">${s.threadId ? "T3 · " + esc(thread?.title || "linked thread") + ((s.control?.mode ?? "open") === "open" ? " · Saved topic and goal changes notify the agent" : " · Edits stay local while paused") : "Local session · nothing is sent"}</span>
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
    <span class="seg" role="group" aria-label="View"><button data-act="view" data-v="now" aria-pressed="${S.view === "now"}">Now</button><button data-act="view" data-v="path" aria-pressed="${S.view === "path"}">Path</button><button data-act="view" data-v="moves" aria-pressed="${S.view === "moves"}" title="Next moves (M)">Next moves</button><button data-act="view" data-v="map" aria-pressed="${S.view === "map"}" title="Map (M)">Map</button></span>
    <button class="btn sm" data-act="undo" title="Undo last change (Z)">Undo</button>
    <button class="btn ghost sm" data-act="help" aria-label="Keyboard shortcuts">?</button>
  </div>`;
  h.querySelector<HTMLSelectElement>(".involvement")!.value = mode;
}
export { renderHead, renderSideStatus };
