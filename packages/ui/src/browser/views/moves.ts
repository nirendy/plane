import type { Session, Topic } from "@plane/protocol";
import { tree, routeOf, answered, moves, BUCKETS } from "../navigation.js";
import { S, esc, isOpen, sess, $, fmt, SHUT, plural } from "../shared.js";
import { renderPath } from "../path.js";
import { typeLabel } from "./map.js";
import {
  guide,
  reviewed,
  deferred,
  guidedCard,
  isTicket,
  ticketCard,
} from "./tickets.js";
const MORE = 6;
function renderLoose(s: Session, m: HTMLElement) {
  const tr = tree(s),
    suggestions = new Map<string, string[]>(),
    held = new Map((s.interruptedWork || []).map((x) => [x.topic, x]));
  const jobs = [s.followUp, ...(s.pendingWork || [])].filter((x) => x != null);
  const open = s.topics.filter(
    (t) => t.state !== "resolved" && t.stance !== "rejected",
  );
  function suggest(t: Topic) {
    const r = routeOf(s, t.id, tr),
      report = s.workReview?.find((x) => x.topic === t.id);
    if (jobs.some((x) => x.topic === t.id))
      return [
        "Tracked work",
        "Check its current status before changing course.",
      ];
    if (t.state === "parked" || r.scope === "outside")
      return [
        "Keep for later",
        r.revisit || r.reason || "Set a condition for revisiting this.",
      ];
    if (held.has(t.id)) return ["Reconsider", held.get(t.id)!.task];
    if (report)
      return [
        report.state === "verified" ? "Check before closing" : "Waiting",
        report.reason,
      ];
    if (answered(s, t.id))
      return [
        "Check before closing",
        "An answer was recorded. It is not approval.",
      ];
    if (r.scope === "unclear" || r.owner === "user")
      return ["Clarify", r.reason || "Check which judgment is still missing."];
    if (
      tr.kids
        .get(t.id)!
        .some((x) => x.state === "open" && x.stance !== "rejected")
    )
      return [
        "Review branches",
        "Check child questions before closing the parent.",
      ];
    if (!t.next) return ["Clarify", "No next step recorded."];
    if (r.owner === "agent" || t.kind === "action")
      return ["Consider delegation", t.next];
    return ["Reconsider", t.next];
  }
  for (const t of open) suggestions.set(t.id, suggest(t));
  const groups = [
    "Clarify",
    "Reconsider",
    "Consider delegation",
    "Check before closing",
    "Waiting",
    "Review branches",
    "Tracked work",
    "Keep for later",
  ];
  const ordered = groups.flatMap((k) =>
    open.filter((t) => suggestions.get(t.id)![0] === k),
  );
  S.mvOrder = ordered.map((t) => t.id);
  const show =
    S.reviewId && S.mvOrder.includes(S.reviewId) ? S.reviewId : ordered[0]?.id;
  const rows = ordered.map((t) => {
    const [label, why] = suggestions.get(t.id)!,
      id = esc(t.id),
      active = t.id === show,
      parent = t.parent && tr.by.get(t.parent);
    const action = (v: string, name: string, disabled = false) =>
      `<button class="btn sm" data-act="review-action" data-id="${id}" data-v="${v}" ${disabled ? "disabled" : ""}>${name}</button>`;
    const locked = !!s.busy || !isOpen(s) || !!S.pending,
      tracked = jobs.some((x) => x.topic === t.id);
    return `<div class="loose-row" data-review="${id}"><button class="mv${active ? " sel" : ""}" data-act="review-item" data-id="${id}" data-k="mv:${id}" aria-expanded="${active}"><span class="mv-ctx">${esc(label)}${parent ? " · " + esc(parent.question.slice(0, 58)) : ""}</span><span class="mv-q">${esc(t.question)}</span></button>${active ? `<div class="ticket"><p>${esc(why)}</p><div class="acts">${action("inspect", "Inspect")}${action("clarify", "Draft clarification", locked || !s.threadId)}${action("delegate", "Draft delegation", locked || !s.threadId || tracked || routeOf(s, t.id, tr).scope !== "in" || t.state === "parked")}${t === tr.root ? "" : action("later", t.state === "parked" ? "Edit revisit" : "Backlog…", locked || tracked)}${action("done", "Mark done", locked || tracked)}</div></div>` : ""}</div>`;
  });
  m.innerHTML = `<div class="mv-wrap"><div class="row"><b>Review loose ends · ${open.length}</b><button class="btn sm" data-act="view" data-v="moves">Back to next moves</button></div><p class="hint">Suggestions only. Includes open parents and parked topics. Backlog stays local. Mark done resolves only this topic, without approval.</p>${rows.join("") || "<p>No loose ends.</p>"}</div>`;
}
import { renderNow } from "./now.js";
function renderMoves() {
  const s = sess(),
    m = $("#moves");
  if (!s || S.view === "map" || !s.topics.length) {
    m.hidden = true;
    m.innerHTML = "";
    S.mvOrder = [];
    return;
  }
  m.hidden = false;
  if (S.view === "now") return renderNow(s, m);
  if (S.view === "path") return renderPath(s, m);
  if (S.review) return renderLoose(s, m);
  const tr = tree(s),
    mv = moves(s, tr),
    order = [];
  const ctx = (t: Topic) => {
    const pid = tr.par.get(t.id),
      p = pid && pid !== tr.root.id ? tr.by.get(pid) : null;
    return `${esc(typeLabel(t, tr))}${p ? ` · under “${esc(p.question.length > 60 ? p.question.slice(0, 59) + "…" : p.question)}”` : ""}`;
  };
  const item = (t: Topic, b: string) => {
    const r = routeOf(s, t.id, tr);
    order.push(t.id);
    const tags = [
      t.importance === "high" ? '<span class="pill high">important</span>' : "",
      t.stance === "proposed"
        ? '<span class="pill proposed">proposed</span>'
        : "",
      t.state === "parked" && b !== "later"
        ? '<span class="pill parked">parked</span>'
        : "",
      t.id === s.focus ? '<span class="pill open">in focus</span>' : "",
    ].join("");
    const when =
      b === "later" || (b === "outside" && t.state === "parked")
        ? r.revisit
          ? `<span class="mv-when">Revisit: ${esc(r.revisit)}</span>`
          : `<span class="mv-when none">No revisit condition yet</span>`
        : "";
    return `<button class="mv${t.id === S.tid ? " sel" : ""}" data-act="select" data-id="${esc(t.id)}" data-k="mv:${esc(t.id)}" aria-pressed="${t.id === S.tid}">
      <span class="mv-ctx">${ctx(t)}${tags}</span>
      <span class="mv-q">${esc(t.question)}</span>
      ${t.next ? `<span class="mv-next">${esc(t.next)}</span>` : `<span class="mv-next none">No next step recorded</span>`}
      ${when}${r.reason ? `<span class="mv-why">Why: ${esc(r.reason)}</span>` : ""}</button>`;
  };
  const g = guide(s, tr),
    quiet =
      !!g ||
      reviewed(s) ||
      !!s.delivery?.guided ||
      s.involvement === "blockers";
  const f = quiet ? null : tr.by.get(s.focus);
  let html = g
    ? deferred(s, g)
      ? `<details class="mv-grp" data-deferred><summary>For later · optional input</summary>${guidedCard(s, tr, g)}</details>`
      : guidedCard(s, tr, g)
    : s.delivery?.guided
      ? `<div class="ticket"><b>${s.delivery.status === "received" ? "Agent reply" : s.busy ? "Waiting for the agent" : "Saved locally · check T3"}</b><p>${esc(s.delivery.response || s.brief?.status)}</p></div>`
      : "";
  const recent =
    !g &&
    reviewed(s) &&
    s.delivery &&
    !s.delivery.guided &&
    isTicket(s, tr.by.get(s.delivery.id))
      ? tr.by.get(s.delivery.id)
      : null;
  if (recent)
    html += `<section class="ticket"><div class="h">Last reply</div><p>${esc(s.delivery?.response)}</p><details><summary>Follow up</summary>${ticketCard(s, recent, tr, "moves")}</details></section>`;
  if (s.trials?.length)
    html += `<details class="mv-grp"><summary>Effort history · ${s.trials.length}</summary>${s.trials
      .slice()
      .reverse()
      .map(
        (t) =>
          `<p>${esc(fmt(t.at))} · ${esc(t.question)} · ${t.success ? "Succeeded" : "Needed help"} · effort ${t.effort}/5</p>`,
      )
      .join("")}</details>`;
  if (f && isTicket(s, f) && !answered(s, f.id)) {
    order.push(f.id);
    html += `<section class="mv-focus"><div class="h">In focus · needs you${s.busy ? " · agent thinking" : ""}</div>${ticketCard(s, f, tr, "moves")}</section>`;
  } else if (f) {
    order.push(f.id);
    html += `<section class="mv-focus"><div class="h">In focus${s.busy ? " · agent thinking" : ""}</div>
      <button class="mv${f.id === S.tid ? " sel" : ""}" data-act="select" data-id="${esc(f.id)}" data-k="mv:${esc(f.id)}" aria-pressed="${f.id === S.tid}">
      <span class="mv-ctx">${ctx(f)}${f.state !== "open" ? ` <span class="pill ${f.state}">${f.state}</span>` : ""}</span>
      <span class="mv-q">${esc(f.question)}</span>${f.next ? `<span class="mv-next">${esc(f.next)}</span>` : ""}</button></section>`;
  }
  let any = false;
  for (const [k, label, sub] of BUCKETS) {
    const list = mv[k].filter(
      (t) => t.id !== f?.id && t.id !== recent?.id && !g?.ids.includes(t.id),
    );
    if (!list.length) continue;
    any = true;
    const open = k in S.grp ? S.grp[k] : !quiet && !SHUT.has(k),
      all = S.more[s.id + ":" + k],
      shown = all ? list : list.slice(0, MORE);
    html += `<details class="mv-grp g-${k}" data-grp="${k}" data-quiet="${quiet}"${open ? " open" : ""}><summary><b>${quiet && k === "you" ? "Other questions · not needed now" : label}</b> <span class="n">${list.length}</span><span class="sub">${quiet ? "" : sub}</span></summary>
      <div class="mv-list">${(open ? shown : []).map((t) => (k === "you" && isTicket(s, t) ? (order.push(t.id), ticketCard(s, t, tr, "moves")) : item(t, k))).join("")}</div>
      ${open && list.length > shown.length ? `<button class="btn ghost sm more" data-act="more" data-v="${k}">Show ${list.length - shown.length} more</button>` : ""}</details>`;
  }
  if (!any)
    html += `<p class="mv-none">No open moves outside the focus. Add a branch, or check the map for resolved work.</p>`;
  const done = s.topics.filter(
    (t) => t !== tr.root && (t.state === "resolved" || t.stance === "rejected"),
  ).length;
  if (done)
    html += `<p class="mv-foot">${plural(done, "resolved or rejected topic")} on the map only. <button class="btn ghost sm" data-act="view" data-v="map">Open map</button></p>`;
  m.innerHTML = `<div class="mv-wrap">${html}</div>`;
  S.mvOrder = order;
}
export { renderMoves };
