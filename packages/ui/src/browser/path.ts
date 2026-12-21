import type { Session, Topic } from "@plane/protocol";
import type { Tree } from "./navigation.js";
import { esc, threadInfo, S, plural } from "./shared.js";
import { planContext } from "./context-draft.js";
import { tree, ownersOf } from "./navigation.js";
const routeEnds = new Map<string, string>(),
  rules = new Map<string, string>(),
  expandedStops = new Set();
const pathKey = (s: Session, id: string) => JSON.stringify([s.id, id]);
function rule(s: Session, id: string) {
  return rules.get(pathKey(s, id)) || "auto";
}
function destination(s: Session, tr: Tree) {
  const id = routeEnds.get(s.id);
  return id && tr.by.has(id) ? id : tr.by.has(s.focus) ? s.focus : tr.root.id;
}
function policyControl(s: Session, t: Topic, tr: Tree) {
  if (t === tr.root)
    return '<span class="pill open">Anchor · always kept</span>';
  return `<select class="route-policy" data-policy="${esc(t.id)}" aria-label="Context for ${esc(t.question)}">${[
    ["auto", "Auto"],
    ["keep", "Keep branch"],
    ["brief", "Summarize"],
    ["omit", "Leave out"],
  ]
    .map(
      ([id, label]) =>
        `<option value="${id}" ${rule(s, t.id) === id ? "selected" : ""}>${label}</option>`,
    )
    .join("")}</select>`;
}
function pathPlan(s: Session, tr: Tree) {
  return planContext(s, tr, { destination, rule, threadInfo });
}
function exportPath(s: Session) {
  const plan = pathPlan(s, tree(s));
  const snapshot = {
    schema: "plane.path.v1",
    planeSessionId: s.id,
    revision: s.revision,
    threadId: s.threadId ?? null,
    route: plan.ids,
    focus: s.focus,
    topics: Array.from(plan.modes, ([id, mode]) => ({ id, mode })),
    text: plan.text,
  };
  const blob = new Blob([JSON.stringify(snapshot, null, 2) + "\n"], {
    type: "application/json",
  });
  const link = document.createElement("a");
  const url = window.URL.createObjectURL(blob);
  try {
    link.href = url;
    link.download = `plane-path-r${s.revision}.json`;
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  }
}
function renderPath(s: Session, m: HTMLElement) {
  const tr = tree(s),
    plan = pathPlan(s, tr),
    { ids, end, modes } = plan;
  const walk = (id: string, label: string) =>
    `<button class="btn sm" data-act="walk" data-id="${esc(id)}">${esc(label)}</button>`;
  const stop = (t: Topic, side: boolean) => {
    const id = t.id,
      owner = ownersOf(s, id, tr),
      other = owner.threads.filter((x) => x !== s.threadId);
    const tags = [
      id === s.focus ? "Agent focus" : "",
      id === s.brief?.phase ? "Current phase" : "",
      t.state !== "open" ? t.state : "",
      ...other.map((x) => threadInfo(x, s).title),
    ].filter(Boolean);
    return `<div class="trail-stop${side ? " spur" : ""}${id === end ? " endpoint" : ""}" data-stop="${esc(id)}"><div class="trail-row"><button class="trail-title" data-act="select" data-id="${esc(id)}" data-k="mv:${esc(id)}" aria-pressed="${id === S.tid}">${esc(t.question)}</button>${side ? walk(id, "Explore →") : id !== end ? walk(id, "Return here") : ""}</div>
      <div class="trail-row meta">${tags.map((x) => `<span class="pill">${esc(x)}</span>`).join("")}<span>${modes.get(id) === "keep" ? "Kept" : modes.get(id) === "brief" ? "Brief" : "Left out"}</span>${side ? policyControl(s, t, tr) : ""}</div>
      ${id === end && t.next ? `<p class="hint">${esc(t.next)}</p>` : ""}</div>`;
  };
  S.mvOrder = [];
  const rows = ids
    .map((id, i) => {
      const sides = tr.kids.get(id)!.filter((t) => t.id !== ids[i + 1]);
      const key = pathKey(s, id),
        expanded = expandedStops.has(key) || id === end;
      S.mvOrder.push(id);
      if (expanded) S.mvOrder.push(...sides.map((t) => t.id));
      return `<li>${stop(tr.by.get(id)!, false)}${sides.length ? `<div class="trail-fork">${id === end ? `<span class="node-kind">${sides.length} directions</span>` : `<button class="lnk" data-act="forks" data-id="${esc(id)}" aria-expanded="${expanded}">${expanded ? "Hide" : "Show"} ${plural(sides.length, "side path")}</button>`}${expanded ? sides.map((t) => stop(t, true)).join("") : ""}</div>` : ""}</li>`;
    })
    .join("");
  m.innerHTML = `<div class="mv-wrap trail"><div class="trail-row"><b>Path · ${ids.length} stops</b>${end !== s.focus ? walk(s.focus, "Back to agent focus") : ""}<button class="btn sm" data-act="view" data-v="map">Show on map</button></div>
    <p class="hint">Explore changes the route, not the agent’s focus. Select a title to inspect it.</p>
    <details class="trail-preview" ${S.previewSid === s.id ? "open" : ""}><summary>Context preview · ${plan.kept.length} kept · ${plan.brief.length} brief · ${plan.omitted.length} left out</summary>
    <p class="hint">A draft from saved topics, not a transcript edit. Route, focus and scheduled tasks stay. Brief uses the saved topic summary or next step, not a new AI summary. Changes last in this tab only.</p>
    <textarea class="field" readonly rows="8" aria-label="Proposed context">${esc(plan.text)}</textarea>
    <div class="trail-row"><button class="btn sm" data-act="copy-path">Copy draft</button><button class="btn sm" data-act="export-path" title="Download this preview as a read-only reference. No messages or context changes.">Export JSON</button><button class="btn ghost sm" data-act="reset-path">Reset choices</button></div>
    ${plan.omitted.length ? `<details><summary>Review exclusions</summary>${plan.omitted.map((t) => `<div class="trail-row"><button class="lnk" data-act="select" data-id="${esc(t.id)}">${esc(t.question)}</button>${policyControl(s, t, tr)}</div>`).join("")}</details>` : ""}</details>
    <ol class="trail-road">${rows}</ol></div>`;
}
export {
  routeEnds,
  rule,
  renderPath,
  policyControl,
  pathKey,
  rules,
  expandedStops,
  exportPath,
  pathPlan,
};
