import type { Session } from "@plane/protocol";
import { guide, deferred } from "./tickets.js";
import { tree } from "../navigation.js";
import { esc, S, draft, $ } from "../shared.js";
function inbox(sessions: Session[]) {
  const urgent: { card: string; count: number; block: boolean }[] = [],
    later: typeof urgent = [];
  for (const s of sessions) {
    if (!s.brief?.request) continue;
    const g = guide(s, tree(s));
    if (!g) continue;
    const rest = s.decisionQueue || [],
      count = 1 + rest.filter((c) => !deferred(s, c.request)).length;
    const card = `<button class="sess inbox-card" data-act="decision" data-id="${esc(s.id)}"><span class="mv-ctx">${esc(s.title)} · ${s.busy ? "Waiting for agent" : g.timing === "blocker" ? "Blocked" : deferred(s, g) ? "Optional" : "Decision"}</span><strong>${esc(g.question)}</strong><span class="hint">${esc(g.why)}</span>${rest.length ? `<span>+ ${rest.length} queued</span>` : ""}</button>`;
    (deferred(s, g) ? later : urgent).push({
      card,
      count,
      block: g.timing === "blocker",
    });
  }
  urgent.sort((a, b) => Number(b.block) - Number(a.block));
  return `<section class="decision-inbox" aria-label="Decision inbox"><b>Needs you · ${urgent.reduce((n, x) => n + x.count, 0)}</b>${urgent.length ? urgent.map((x) => x.card).join("") : '<p class="hint">No requests waiting.</p>'}${later.length ? `<details><summary>Optional requests</summary>${later.map((x) => x.card).join("")}</details>` : ""}</section>`;
}
function renderSide() {
  const ss = S.data.sessions || [],
    f = S.filter.toLowerCase();
  const groups = new Map<string, Session[]>();
  for (const s of ss) {
    if (f && !(s.title + " " + s.group).toLowerCase().includes(f)) continue;
    const g = s.group || "Ungrouped";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(s);
  }
  const linked = new Set(ss.map((s: Session) => s.threadId).filter(Boolean));
  const free = (S.data.threads || []).filter((t) => !linked.has(t.id));
  const allGroups = [
    ...new Set(ss.map((s: Session) => s.group).filter(Boolean)),
  ];
  const thr = draft("new:thread", "");
  $("#side").innerHTML = `
    <div class="brand"><b>Plane<span class="conn${S.live ? " on" : ""}"></span></b>
      <span><button class="btn sm" data-act="new-toggle" aria-expanded="${S.creating}">${S.creating ? "Close" : "New"}</button>
      <button class="btn ghost sm only-mobile" data-act="nav" aria-label="Close sessions">✕</button></span></div>
    ${inbox(ss)}
    ${S.data.warning ? `<div class="warn">${esc(S.data.warning)}</div>` : ""}
    ${
      S.creating
        ? `<form class="newform" data-form="create">
      <label class="lbl" for="nt">Title</label><input id="nt" class="field" data-k="new:title" value="${esc(draft("new:title"))}" placeholder="What are we figuring out?" required>
      <label class="lbl" for="ng">Group</label><input id="ng" class="field" data-k="new:group" list="groups" value="${esc(draft("new:group"))}" placeholder="Optional">
      <datalist id="groups">${allGroups.map((g) => `<option value="${esc(g)}">`).join("")}</datalist>
      <label class="lbl" for="nth">Source</label><select id="nth" class="field" data-k="new:thread">
        <option value="">Local draft</option>
        ${(S.data.threads || []).map((t) => `<option value="${esc(t.id)}"${t.id === thr ? " selected" : ""}>T3 · ${esc(t.title)}</option>`).join("")}
      </select>
      <div class="row"><button class="btn primary" type="submit">Create</button></div></form>`
        : ""
    }
    <input class="field" type="search" data-k="filter" placeholder="Filter sessions" value="${esc(S.filter)}" aria-label="Filter sessions">
    <nav>${
      groups.size
        ? [...groups]
            .map(
              ([g, list]) =>
                `<div class="group"><h4>${esc(g)}</h4>${list
                  .map((s: Session) => {
                    const open = s.topics.filter(
                      (t) => t.state === "open" && t.stance !== "rejected",
                    ).length;
                    return `<button class="sess${s.id === S.sid ? " on" : ""}" data-act="session" data-id="${esc(s.id)}" data-k="sess:${esc(s.id)}">
        <span class="t">${esc(s.title)}</span><span class="m">${s.threadId ? "T3 thread" : "Local draft"} · ${open} open${s.control?.mode && s.control.mode !== "open" ? " · " + esc(s.control.mode) : ""}${s.busy ? " · thinking…" : ""}</span></button>`;
                  })
                  .join("")}</div>`,
            )
            .join("")
        : `<p class="muted" style="margin:8px 4px">${S.loaded ? "No sessions yet." : "Loading…"}</p>`
    }</nav>
    ${free.length ? `<div class="threads"><div class="group"><h4>Start from a T3 thread</h4></div>${free.map((t) => `<button data-act="from-thread" data-id="${esc(t.id)}" data-title="${esc(t.title)}" title="Map this thread">＋ ${esc(t.title)}</button>`).join("")}</div>` : ""}
  `;
}
export { renderSide };
