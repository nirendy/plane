import type { Session, Topic, Signal } from "@plane/protocol";
import type { Tree } from "../navigation.js";
import { renderTurns } from "../input/turns.js";
import {
  S,
  getContext,
  esc,
  fmt,
  sess,
  $,
  lastAnswer,
  draft,
  threadInfo,
  mergedHistory,
  histList,
  moreHistory,
  WHO,
  threadChip,
} from "../shared.js";
import { ctl, tree, ownersOf } from "../navigation.js";
import { childCheckpoint } from "../handoff.js";
function wantAnswer(s: Session) {
  const c = S.ctx[s.id];
  if (
    !s.threadId ||
    s.history.some((h) => h.who === "agent") ||
    c?.rev === s.revision ||
    c?.loading
  )
    return;
  S.ctx[s.id] = { ...c, loading: true };
  getContext(s).then(
    (j) => {
      S.ctx[s.id] = { rev: s.revision, answer: String(j.answer || "") };
      renderAgent();
    },
    () => {
      S.ctx[s.id] = { rev: s.revision, answer: "" };
    },
  );
}
const SIG = {
  sending: ["sending", "Sending…", "Not in the agent’s queue yet."],
  queued: [
    "queued",
    "Queued",
    "Waiting for the agent. Queued is not acknowledged.",
  ],
  failed: [
    "failed",
    "Not delivered",
    "Check the T3 thread before you send again. Nothing retries on its own.",
  ],
  acknowledged: ["acked", "Acknowledged", ""],
};
function signalRow(s: Session, g: Signal, tr: Tree | null) {
  const [cls, label, sub] = SIG[g.status] || ["", g.status, ""],
    t = tr?.by.get(g.topic);
  return `<div class="sig ${cls}"><span class="sig-k">${g.kind === "pause" ? "Pause" : g.kind === "change" ? "Saved change" : "Steer"} · ${esc(label)}${g.status === "sending" ? ' <span class="dot"></span>' : ""}</span>
    ${g.recipient ? threadChip(g.recipient, s) : ""}${g.kind !== "pause" ? `<span class="sig-t">“${esc(g.text.length > 140 ? g.text.slice(0, 139) + "…" : g.text)}”</span>` : ""}
    <span class="sig-m">${t && t !== tr?.root ? `on <button class="lnk" data-act="select" data-id="${esc(t.id)}">${esc(t.question.slice(0, 48))}</button> · ` : ""}${esc(fmt(g.at))}</span>
    ${g.note ? `<span class="sig-n">${esc(g.note)}</span>` : sub ? `<span class="sig-n muted">${sub}</span>` : ""}</div>`;
}
function renderAgent() {
  const s = sess(),
    box = $("#agent");
  if (!s || !s.threadId) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  wantAnswer(s);
  const c = ctl(s),
    tr = s.topics.length ? tree(s) : null,
    ans = lastAnswer(s);
  const t = tr && (tr.by.get(S.tid ?? "") || tr.root),
    k = "stz:" + s.id,
    txt = draft(k);
  const at = ans?.topic && tr?.by.get(ans.topic);
  const base = S.base[s.id],
    fresh = base !== undefined ? s.revision - base : 0;
  const state =
    c.mode === "paused"
      ? ["paused", "Paused"]
      : c.mode === "pausing"
        ? ["pausing", "Pausing at next checkpoint"]
        : s.busy
          ? ["busy", "Awaiting reply"]
          : threadInfo(s.threadId, s).status === "running"
            ? ["busy", "T3 running"]
            : ["idle", "Open"];
  const sigs = c.signals
      .slice()
      .sort((a, b) => String(a.at).localeCompare(String(b.at))),
    last = sigs[sigs.length - 1];
  const waiting = sigs.filter(
    (x) => x.status === "queued" || x.status === "sending",
  ).length;
  const ansOpen = !!S.ansOpen[s.id];
  const answer = ans
    ? `<div class="ag-ans${ansOpen ? " open" : ""}"><span class="ag-k">Latest answer${ans.at ? " · " + esc(fmt(ans.at)) : ""}${at && at !== tr?.root ? ` · <button class="lnk" data-act="select" data-id="${esc(at.id)}">${esc(at.question.slice(0, 48))}</button>` : ""}</span>
      <p class="ag-text">${esc(ans.text)}</p>${ans.text.length > 220 || ans.text.split("\n").length > 3 ? `<button class="btn ghost sm" data-act="ans-more" aria-expanded="${ansOpen}">${ansOpen ? "Less" : "Show all"}</button>` : ""}</div>`
    : `<div class="ag-ans"><span class="ag-k">Latest answer</span><p class="ag-text muted">${S.ctx[s.id]?.loading ? "Loading…" : "No answer from the agent yet."}</p></div>`;
  let control = "";
  if (c.mode === "paused") {
    const cp = c.checkpoint;
    control = `<div class="ag-cp"><div class="ag-k">Paused at a checkpoint${cp?.at ? " · " + esc(fmt(cp.at)) : ""}</div>
      ${cp ? `<dl>${cp.done ? `<dt>Done</dt><dd>${esc(cp.done)}</dd>` : ""}${cp.gaps ? `<dt>Gaps</dt><dd>${esc(cp.gaps)}</dd>` : ""}${cp.next ? `<dt>Next</dt><dd>${esc(cp.next)}</dd>` : ""}<dt>Children</dt><dd>${esc(childCheckpoint(cp))}</dd></dl>` : '<p class="hint">No checkpoint recorded.</p>'}
      <div class="row"><button class="btn primary sm" data-act="resume-session" ${S.pending ? "disabled" : ""}>Resume</button><span class="hint">Reopens steering, asks and replies. Nothing runs until you ask.</span></div></div>`;
  } else if (c.mode === "pausing") {
    control = `<p class="ag-note"><span class="dot"></span>Pause requested. The agent stops at its next safe checkpoint and reports done, gaps and next. Nothing is killed. Your drafts stay here.</p>`;
  } else {
    control = `<form class="ag-steer" data-form="steer">
      <textarea class="field" rows="1" data-k="${esc(k)}" aria-label="Steer the agent" placeholder="Steer the agent${s.busy ? " while it works" : ""}… e.g. keep it to the API, skip the refactor">${esc(txt)}</textarea>
      <button class="btn primary sm" type="submit" ${S.steering[s.id] ? "disabled" : ""} title="Sends a course correction to the linked thread (⌘↵). It is queued until the agent acknowledges it.">${S.steering[s.id] ? "Sending…" : "Steer"}</button>
      <button class="btn sm" type="button" data-act="pause" title="Asks the agent to stop at a safe checkpoint. It does not kill the run.">Pause safely</button></form>
      <p class="ag-about">${t && t !== tr?.root ? `About: <b>${esc(t.question.length > 70 ? t.question.slice(0, 69) + "…" : t.question)}</b> · select a topic to change` : "About the whole session · select a topic to narrow it"}${s.busy ? " · steering works while the agent is busy" : ""}</p>`;
  }
  const sigHtml = last
    ? `<div class="ag-sigs">${signalRow(s, last, tr)}${
        sigs.length > 1
          ? `<details class="ag-older"><summary>${sigs.length - 1} earlier signal${sigs.length === 2 ? "" : "s"}${waiting > (last.status === "queued" || last.status === "sending" ? 1 : 0) ? " · some still waiting" : ""}</summary>${sigs
              .slice(0, -1)
              .reverse()
              .map((g) => signalRow(s, g, tr))
              .join("")}</details>`
          : ""
      }</div>`
    : "";
  const tab = (v: string, label: string) =>
    `<button class="btn ghost sm${S.drawer === v ? " on" : ""}" data-act="drawer" data-v="${v}" aria-expanded="${S.drawer === v}">${label}</button>`;
  let drawer = renderTurns(s, renderAgent);
  if (S.drawer === "history") {
    const list = mergedHistory(s);
    drawer = `<div class="ag-drawer"><div class="gp-head"><b>History</b><span class="hint">Recent entries first. Older entries load 20 at a time.</span></div>${list.length ? histList(list, tr) : '<p class="hint">Nothing yet.</p>'}${moreHistory(s)}</div>`;
  } else if (S.drawer === "changes") {
    const ch = S.chg[s.id],
      def = base !== undefined ? base : Math.max(0, s.revision - 5);
    drawer = `<div class="ag-drawer"><form class="ag-since" data-form="since"><label>Changes since revision <input class="field" type="number" min="0" max="${s.revision}" step="1" data-k="since:${esc(s.id)}" value="${esc(draft("since:" + s.id, String(ch?.since ?? def)))}"></label>
      <button class="btn sm" type="submit">Show</button>${base !== undefined ? `<button class="btn ghost sm" type="button" data-act="since-visit">Since my last visit (r${base})</button>` : ""}<span class="hint">Now at r${s.revision}.</span></form>
      ${ch?.reset ? '<p class="hint">Earlier revisions predate change tracking. Open History for older context.</p>' : ""}
      ${
        ch?.loaded
          ? ch.items.length
            ? `<ul class="chg">${ch.items
                .map(
                  (
                    x,
                  ) => `<li><span class="w">r${esc(x.revision)} · ${WHO(x.who)} · ${esc(fmt(x.at))}</span><span>${esc(x.text)}</span>
        ${(x.topics || []).length ? `<span class="chg-t">${x.topics.map((id: string) => (tr?.by.get(id) ? `<button class="lnk" data-act="select" data-id="${esc(id)}">${esc(tr.by.get(id)!.question.slice(0, 40))}</button>` : `<span class="muted">${esc(id)}</span>`)).join(" · ")}</span>` : ""}</li>`,
                )
                .join("")}</ul>`
            : `<p class="hint">No changes after r${esc(ch.since)}.</p>`
          : ch?.loading
            ? '<p class="hint">Loading…</p>'
            : ""
      }
      ${ch?.more ? `<button class="btn sm" data-act="chg-more" ${ch.loading ? "disabled" : ""}>Load more</button>` : ""}
      ${fresh > 0 ? `<button class="btn ghost sm" data-act="seen">Mark r${s.revision} as seen</button>` : ""}</div>`;
  } else if (S.drawer === "handoff") {
    const h = S.handoff[s.id];
    drawer = `<div class="ag-drawer"><div class="gp-head"><b>Handoff for another agent</b><span class="hint">Compact: state, checkpoint, open signals, owners and the latest answer. No transcript.</span></div>
      ${
        h?.loading
          ? '<p class="hint">Preparing…</p>'
          : h?.error
            ? `<p class="hint">${esc(h.error)}</p>`
            : h?.text
              ? `<textarea class="field ho" readonly rows="8" aria-label="Handoff text">${esc(h.text)}</textarea>
      <div class="row"><button class="btn primary sm" data-act="handoff-copy">Copy again</button><button class="btn sm" data-act="handoff">Refresh</button><span class="hint">Revision ${esc(h.revision)}${h.revision !== s.revision ? ` · map is now at r${s.revision}` : ""}</span></div>`
              : ""
      }</div>`;
  }
  const keep = box.querySelector(".ag-drawer")?.scrollTop || 0;
  box.innerHTML = `<div class="ag-top"><span class="ag-state ${state[0]}">${state[0] === "busy" || state[0] === "pausing" ? '<span class="dot"></span>' : ""}${state[1]}</span>${answer}</div>
    ${s.followUp ? `<div class="ag-note"><b>${esc(s.followUp.note)}</b> · ${esc(s.followUp.task)} <button class="btn ghost sm" data-act="cancel-follow">${s.followUp.status === "ready" ? "Cancel queue" : "Clear queue (does not interrupt)"}</button></div>` : ""}
    ${s.pendingWork?.length ? `<details class="ag-older"><summary>${s.pendingWork.length} more scheduled · next: ${esc(s.pendingWork[0].task)}</summary><ol>${s.pendingWork.map((j) => `<li>${esc(j.task)}</li>`).join("")}</ol></details>` : ""}
    ${s.interruptedWork?.length ? `<details class="ag-older"><summary>${s.interruptedWork.length} set aside · not scheduled</summary><ol>${s.interruptedWork.map((j) => `<li>${esc(j.task)}</li>`).join("")}</ol></details>` : ""}
    ${s.workReview?.length ? `<details class="ag-older"><summary>Last work review · ${s.workReview.filter((x) => x.state === "verified").length} verified · ${s.workReview.filter((x) => x.state !== "verified").length} waiting or blocked</summary>${s.workReview.map((x) => `<p><button class="lnk" data-act="select" data-id="${esc(x.topic)}">${esc(tr?.by.get(x.topic)?.question || x.topic)}</button> · ${esc(x.state)} — ${esc(x.reason)}</p>`).join("")}</details>` : ""}
    ${control}${sigHtml}
    <div class="ag-tabs">${tab("history", "History")}${tab("turns", "T3 turns")}${tab("changes", fresh > 0 ? `Changes <b class="badge">${fresh}</b>` : "Changes")}<button class="btn ghost sm${S.drawer === "handoff" ? " on" : ""}" data-act="handoff" title="Copy a compact handoff with the revision and the agent read command">Copy handoff</button></div>
    ${drawer}`;
  const d = box.querySelector(".ag-drawer");
  if (d) d.scrollTop = keep;
}
function ownerBox(s: Session, t: Topic, tr: Tree) {
  if (!s.threadId) return "";
  const o = ownersOf(s, t.id, tr),
    base = "own:" + s.id + ":" + t.id,
    ed = S.ownEdit === base;
  const from = o.set
    ? ""
    : o.from
      ? `Inherited from “${esc(tr.by.get(o.from)?.question.slice(0, 50) || o.from)}”.`
      : "Default: the session’s main thread.";
  const rows = [
    s.threadId,
    ...(S.data.activity || [])
      .map((w) => w.id)
      .filter((id: string) => id !== s.threadId),
  ];
  for (const id of o.threads) if (!rows.includes(id)) rows.push(id);
  return `<div class="sec owners"><h3>Owned by</h3><div class="own-list">${o.threads.map((id: string) => threadChip(id, s)).join("") || '<span class="muted">No thread</span>'}</div>
    ${from ? `<p class="hint">${from}</p>` : ""}
    ${
      ed
        ? `<form data-form="owners" class="own-form">${rows
            .map((id: string) => {
              const w = threadInfo(id, s);
              return `<label><input type="checkbox" name="owner" value="${esc(id)}" ${o.threads.includes(id) ? "checked" : ""}> ${esc(w.title)}${w.main ? ' <span class="muted">· main</span>' : ""}${w.status ? ` <span class="muted">· ${esc(w.status)}</span>` : ""}</label>`;
            })
            .join("")}
      <div class="acts"><button class="btn primary sm" type="submit">Save owners</button>${o.set ? '<button class="btn sm" type="button" data-act="owners-inherit" title="Remove the explicit owners here; the nearest parent’s owners apply">Inherit</button>' : ""}<button class="btn ghost sm" type="button" data-act="owners-edit">Cancel</button></div>
      <p class="hint">Branches under this topic inherit these owners unless they set their own. Nothing is sent.</p></form>`
        : `<button class="btn sm" data-act="owners-edit">Change owners</button>`
    }</div>`;
}
export { renderAgent, ownerBox };
