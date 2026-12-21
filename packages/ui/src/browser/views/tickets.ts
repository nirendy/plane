import type { Session, Topic } from "@plane/protocol";
import type { Tree } from "../navigation.js";
import {
  moves,
  goalOf,
  evidence,
  cover,
  routeOf,
  receipt,
  answered,
} from "../navigation.js";
import {
  esc,
  draft,
  isOpen,
  PAUSED_TIP,
  plural,
  S,
  KIND_LABEL,
  SCOPES,
  OWNERS,
  SCOPE_LABEL,
} from "../shared.js";
function briefOf(s: Session) {
  const b = s.brief;
  if (!b || !(b.status?.trim() || b.phase || b.next?.trim())) return null;
  return {
    phase: b.phase
      ? s.topics.find((t: Topic) => t.id === b.phase) || null
      : null,
    missing: !!b.phase && !s.topics.some((t: Topic) => t.id === b.phase),
    status: b.status || "",
    next: b.next || "",
  };
}
function isTicket(s: Session, t: Topic | undefined) {
  return (
    !!t &&
    t.state === "open" &&
    t.stance !== "rejected" &&
    s.routes?.[t.id]?.owner === "user" &&
    t.id !== s.topics[0]?.id
  );
}
function tickets(s: Session, tr: Tree) {
  return moves(s, tr).you.filter((t: Topic) => isTicket(s, t));
}
function guide(s: Session, tr: Tree) {
  const r = s.brief?.request;
  if (!r || !s.threadId || !s.brief?.nextTicket) return null;
  const ids = [s.brief.nextTicket, ...r.together];
  return ids.every(
    (id: string) => isTicket(s, tr.by.get(id)) && s.routes?.[id].scope === "in",
  )
    ? { ...r, ids }
    : null;
}
const involvementModes = {
  "hands-on": ["Hands-on", "Ask before meaningful choices."],
  checkpoints: [
    "Checkpoints",
    "Ask at major decisions. Assume reversible details.",
  ],
  blockers: ["Blockers only", "Ask only if there is no safe way forward."],
};
function reviewed(s: Session) {
  return (
    !s.brief?.nextTicket && !!s.brief?.next && s.delivery?.status === "received"
  );
}
function deferred(
  s: Session,
  g: NonNullable<Session["brief"]>["request"] | null,
) {
  if (!g || g.timing === "blocker") return false;
  const mode = s.involvement || "checkpoints";
  return (
    mode === "blockers" || (mode === "checkpoints" && g.timing === "preference")
  );
}
function guidedCard(
  s: Session,
  tr: Tree,
  g: NonNullable<ReturnType<typeof guide>>,
) {
  const base = "trial:" + s.id + ":" + g.question;
  const choices = (key: string, label: string, values: string[][]) =>
    `<label>${label}<select required class="field" data-k="${esc(base + key)}" name="${key}"><option value="">Choose…</option>${values.map(([n, v]) => `<option value="${n}" ${draft(base + key) === n ? "selected" : ""}>${v}</option>`).join("")}</select></label>`;
  return `<section class="ticket guided"><div class="h">${g.timing === "blocker" ? "Blocked here" : "One reply"} · ${g.ids.length} ${g.ids.length === 1 ? "topic" : "topics"}</div><h3>${esc(g.question)}</h3><p>${esc(g.why)}</p>
    ${s.decisionQueue?.length ? `<details><summary>Up next · ${s.decisionQueue.length}</summary><ol>${s.decisionQueue.map((c) => `<li>${esc(c.request.question)} · ${deferred(s, c.request) ? "optional" : c.request.timing === "blocker" ? "blocked" : "decision"}</li>`).join("")}</ol></details>` : ""}
    <form class="tk-form" data-form="guided">${
      g.effort
        ? choices("success", "Without rereading?", [
            ["yes", "Yes"],
            ["no", "No"],
          ]) +
          choices("effort", "Mental effort", [
            ["1", "1 · effortless"],
            ["2", "2 · easy"],
            ["3", "3 · moderate"],
            ["4", "4 · hard"],
            ["5", "5 · very difficult"],
          ])
        : ""
    }
    <textarea class="field" rows="2" aria-label="Combined reply" placeholder="${g.effort ? "Optional: what slowed you down?" : "Your answer"}" data-k="${esc(base + "note")}" name="note">${esc(draft(base + "note"))}</textarea>
    <details><summary>What this answers</summary>${g.ids.map((id: string) => `<p>${esc(tr.by.get(id)!.question)}</p>`).join("")}Only this response is sent, not other drafts.</details>
    <button class="btn primary" ${s.busy || !isOpen(s) ? `disabled title="${isOpen(s) ? "Wait for the current answer." : PAUSED_TIP}"` : ""}>Reply to agent</button></form></section>`;
}
function measureLine(s: Session) {
  const g = goalOf(s),
    ev = evidence(s),
    cv = cover(s);
  if (!g || !ev.total)
    return {
      cls: " un",
      html: g
        ? "Measures <b>draft</b> · no checks yet"
        : "Measures <b>not set</b>",
    };
  if (!s.agreedAt)
    return {
      cls: " draft",
      html: `Measures <b>draft, not agreed</b> · ${plural(ev.total, "check")}`,
    };
  return {
    cls: "",
    html: `<b>${ev.met} of ${ev.total}</b> ${ev.total === 1 ? "check has" : "checks have"} evidence${cv.total ? ` · <b>${cv.linked} of ${cv.total}</b> linked${cv.gaps ? ` <span class="gap">(${plural(cv.gaps, "gap")})</span>` : ""}` : ""}`,
  };
}
const ANSWER: Partial<Record<string, string[]>> = {
  question: [
    "Answer here",
    "Your answer",
    "Save answer",
    "Records your answer on this map and resolves the question. Open linked sessions notify the agent.",
  ],
  term: [
    "Define here",
    "What this term means here",
    "Save definition",
    "Records the definition on this map and resolves the term. Open linked sessions notify the agent.",
  ],
  action: [
    "Record result",
    "What you checked and what you saw",
    "Save result",
    "Records the result on this map and resolves the action. Open linked sessions notify the agent.",
  ],
};
const PROMPTS: Record<string, [string, (topic: Topic) => string][]> = {
  question: [],
  idea: [
    [
      "Compare",
      (t: Topic) =>
        `Compare this idea with our current approach. What would change, and what would we lose? Idea: ${t.question}`,
    ],
    [
      "Test",
      (t: Topic) =>
        `What is the smallest test that would show whether this idea works? Idea: ${t.question}`,
    ],
  ],
  term: [
    [
      "Explain",
      (t: Topic) =>
        `Explain this term as we use it in this conversation, with one example: ${t.question}`,
    ],
  ],
  action: [
    [
      "Verify",
      (t: Topic) =>
        `How do we verify this is done? Name the evidence to look for. Action: ${t.question}`,
    ],
  ],
};
const opt = (list: string[], v: string) =>
  list
    .map(
      (x) => `<option value="${x}"${x === v ? " selected" : ""}>${x}</option>`,
    )
    .join("");
function ticketCard(s: Session, t: Topic, tr: Tree, where: string) {
  const r = routeOf(s, t.id, tr),
    dec = s.decisions?.[t.id],
    base = s.id + ":" + t.id,
    k = "rep:" + base;
  const d = receipt(s, t.id),
    linked = !!s.threadId;
  const sending = d?.status === "sending" || !!S.replying[k],
    txt = draft(k);
  const why = r.reason || t.summary;
  const pid = tr.par.get(t.id),
    par = pid && pid !== tr.root.id ? tr.by.get(pid) : null;
  const opts = dec?.options?.length
    ? `<div class="tk-opts" role="group" aria-label="Choices">${dec.options
        .map(
          (
            o,
            i,
          ) => `<button type="button" class="tk-opt${i === dec.recommended ? " rec" : ""}" data-act="opt" data-id="${esc(t.id)}" data-v="${i}" title="Puts this choice in your reply draft. Nothing is sent.">
      <span class="ol">${esc(o.label)}${i === dec.recommended ? ' <span class="pill agreed">recommended</span>' : ""}</span><span class="ot">${esc(o.tradeoff)}</span></button>`,
        )
        .join("")}</div>`
    : "";
  const others = linked
    ? tickets(s, tr)
        .filter((x) => x.id !== t.id)
        .sort(
          (a, b) =>
            Number(b.parent === t.parent) - Number(a.parent === t.parent),
        )
    : [];
  const group = !others.length
    ? ""
    : `<details class="together" ${S.bundles[k]?.size ? "open" : ""}><summary>Answer together · ${others.filter((x) => x.parent === t.parent).length} under the same question</summary>
    <p class="hint">Include only checked questions. Each uses its own draft if present, otherwise your reply above. One message to the responsible agent, or the main session for shared work.</p>
    ${others.map((x) => `<label><input type="checkbox" name="related" value="${esc(x.id)}" ${S.bundles[k]?.has(x.id) ? "checked" : ""}>${x.parent === t.parent ? "<b>Related · </b>" : ""}${esc(x.question)}<small data-preview="${esc(x.id)}">${esc(draft("rep:" + s.id + ":" + x.id).trim() || "Use reply above")}</small></label>`).join("")}</details>`;
  let status = "";
  if (d?.status === "sending")
    status = `<p class="tk-st sending" role="status"><span class="dot"></span>Waiting for T3. If busy, the agent gets this on its next turn.</p>`;
  else if (d?.status === "received")
    status = `<div class="tk-st received" role="status"><b>${d.manual ? "Recovered manually · not resent" : "Agent received your reply"}</b>${d.text ? `<span class="tk-sent">You sent: ${esc(d.text.length > 160 ? d.text.slice(0, 159) + "…" : d.text)}</span>` : ""}
      ${d.response ? `<p class="tk-resp">${esc(d.response)}</p>` : '<p class="hint">No response text.</p>'}<p class="hint">A reply is not approval. This ticket stays open until you resolve it.</p></div>`;
  else if (d?.status === "failed")
    status = `<div class="tk-st failed" role="alert"><b>Delivery not confirmed.</b> ${esc(s.error || "The agent did not respond.")}
      <p class="hint">Your text is kept in the box. Check the T3 thread before you send again. Nothing retries on its own.</p></div>`;
  return `<div class="ticket${t.id === S.tid ? " sel" : ""}${where === "insp" ? " in-insp" : ""}" data-tk="${esc(t.id)}">
    ${
      where === "insp"
        ? answered(s, t.id)
          ? '<div class="h">Answered · optional follow-up</div>'
          : '<div class="h">Needs you</div>'
        : `<button class="tk-q" data-act="select" data-id="${esc(t.id)}" data-k="mv:${esc(t.id)}" aria-pressed="${t.id === S.tid}">
      ${par ? `<span class="mv-ctx">under “${esc(par.question.length > 60 ? par.question.slice(0, 59) + "…" : par.question)}”</span>` : ""}<span class="mv-q">${esc(t.question)}</span></button>`
    }
    ${why ? `<p class="tk-why"><b>Why</b> ${esc(why)}</p>` : ""}
    ${opts}${status}
    <form class="tk-form" data-form="${linked ? "reply" : "local-answer"}" data-id="${esc(t.id)}">
      <textarea class="field" rows="2" data-k="${esc(k)}${where === "insp" ? "#i" : ""}" aria-label="Your reply" placeholder="${linked ? "Your reply. Nothing is sent until you press Reply to agent." : "Your answer. Local session: nothing is sent."}">${esc(txt)}</textarea>
      ${group}
      <div class="row"><span class="note">${txt.trim() ? (linked ? "Draft · kept in this browser until sent" : "Local draft · this browser only") : linked ? "Sends to the responsible T3 session" : "Local session · nothing is sent"}</span><span class="sp"></span>
        ${
          linked
            ? `<button class="btn primary sm" type="submit" ${sending || s.busy || !isOpen(s) ? `disabled title="${sending ? "Already sending. Wait for the agent." : !isOpen(s) ? PAUSED_TIP : "Wait for the current answer. Your draft stays here."}"` : ""}>${sending ? "Sending…" : d?.status === "failed" ? "Send again" : "Reply to agent"}</button>`
            : `<button class="btn sm" type="submit">Save answer here</button>`
        }</div>
    </form></div>`;
}
function movesBox(
  s: Session,
  t: Topic,
  tr: Tree,
  base: string,
  canAsk: boolean,
) {
  const r = routeOf(s, t.id, tr),
    pid = tr.par.get(t.id),
    isRoot = t === tr.root;
  const pan = S.panel?.key === base ? S.panel.which : "";
  const ans = ANSWER[t.kind],
    prompts = PROMPTS[t.kind] || [];
  const btns = [];
  if (ans && t.state !== "resolved" && !isTicket(s, t))
    btns.push(
      `<button class="btn sm${pan === "answer" ? " on" : ""}" data-act="panel" data-v="answer" aria-expanded="${pan === "answer"}">${ans[0]}</button>`,
    );
  for (const [label] of prompts)
    btns.push(
      `<button class="btn sm" data-act="prefill" data-v="${esc(label)}" ${canAsk ? 'title="Drafts a question in the composer. You send it."' : 'disabled title="Drafting for the agent needs a linked T3 thread"'}>${label}</button>`,
    );
  if (t.state === "parked")
    btns.push(
      `<button class="btn sm primary" data-act="resume" title="Reopen and focus here. Open linked sessions notify the agent.">Continue here</button>`,
    );
  else if (t.id !== s.focus)
    btns.push(
      `<button class="btn sm primary" data-act="focus" title="Make this the conversation's focus (F). Nothing is sent.">Continue here</button>`,
    );
  else btns.push(`<button class="btn sm" disabled>In focus</button>`);
  if (!isRoot)
    btns.push(
      `<button class="btn sm${pan === "later" ? " on" : ""}" data-act="panel" data-v="later" aria-expanded="${pan === "later"}">${t.state === "parked" ? "Change revisit" : "Park until…"}</button>`,
    );
  if (pid)
    btns.push(
      `<button class="btn ghost sm" data-act="return" title="Move the focus back to “${esc(tr.by.get(pid)!.question.slice(0, 60))}”">↑ Back to parent</button>`,
    );
  let panel = "";
  if (pan === "answer" && ans)
    panel = `<form class="mv-panel" data-form="answer"><label class="lbl" for="ans">${ans[1]}</label>
    <textarea id="ans" class="field" rows="3" data-k="ans:${esc(base)}">${esc(draft("ans:" + base))}</textarea>
    <p class="hint">${ans[3]}</p><div class="acts"><button class="btn primary sm" type="submit">${ans[2]}</button><button type="button" class="btn ghost sm" data-act="panel-close">Cancel</button></div></form>`;
  else if (pan === "later")
    panel = `<form class="mv-panel" data-form="later"><label class="lbl" for="lat">Come back when</label>
    <input id="lat" class="field" data-k="later:${esc(base)}" value="${esc(draft("later:" + base, r.revisit))}" placeholder="A condition or a date, e.g. after the demo, or 2027-01-15">
    <p class="hint">Parks the topic with this condition. Nothing is scheduled: it shows under Later until you continue it.</p>
    <div class="acts"><button class="btn primary sm" type="submit">Park until this</button>${t.state !== "parked" ? `<button type="button" class="btn ghost sm" data-act="state" data-v="parked">Park without condition</button>` : ""}<button type="button" class="btn ghost sm" data-act="panel-close">Cancel</button></div></form>`;
  const when =
    t.state === "parked"
      ? `<p class="hint">${r.revisit ? `Parked until: <b>${esc(r.revisit)}</b>` : "Parked with no revisit condition."}${r.scope === "outside" ? " Continuing keeps it outside this goal; change the scope below to bring it in." : ""}</p>`
      : "";
  return `<div class="mvbox"><div class="h">Moves for this ${esc((KIND_LABEL[t.kind] || t.kind).toLowerCase())}</div>${when}<div class="acts">${btns.join("")}</div>${panel}</div>`;
}
function routeBox(s: Session, t: Topic, tr: Tree, base: string) {
  const r = routeOf(s, t.id, tr);
  const seg = (f: string, list: string[][], cur: string) =>
    `<span class="seg" role="group" aria-label="${f === "scope" ? "Scope" : "Owner"}">${list.map(([v, l]) => `<button type="button" data-act="route" data-f="${f}" data-v="${v}" aria-pressed="${v === cur}">${l}</button>`).join("")}</span>`;
  return `<div class="sec route"><h3>Route</h3>
    <div class="rrow"><span class="rk">Scope</span>${seg("scope", SCOPES, r.scope)}</div>
    <div class="rrow"><span class="rk">Owner</span>${seg("owner", OWNERS, r.owner)}</div>
    <form data-form="route" class="rform">
      <input class="field" data-k="rr:${esc(base)}" value="${esc(draft("rr:" + base, r.reason))}" placeholder="Reason for this route" aria-label="Reason">
      <input class="field" data-k="rv:${esc(base)}" value="${esc(draft("rv:" + base, r.revisit))}" placeholder="Revisit when (condition or date)" aria-label="Revisit when">
      <button class="btn sm" type="submit">Save</button></form>
    ${r.set ? "" : `<p class="hint">No route set here${r.scope !== "in" ? `; scope ${esc(SCOPE_LABEL[r.scope].toLowerCase())} comes from a parent` : ""}. Assigning an owner sends nothing.</p>`}</div>`;
}
function coverBox(s: Session, t: Topic) {
  const rs = s.requirements || [];
  if (!rs.length) return "";
  const mine = rs
    .map((r, i) => [r, i] as const)
    .filter(([r]) => r.topic === t.id);
  const others = rs
    .map((r, i) => [r, i] as const)
    .filter(([r]) => r.topic !== t.id);
  return `<div class="sec cover"><h3>Coverage</h3>
    ${mine.length ? mine.map(([r, i]) => `<div class="crow"><span>${esc(r.label)}${r.source ? ` <span class="muted">· ${esc(r.source)}</span>` : ""}</span><button class="btn ghost sm" data-act="unlink" data-v="${i}">Unlink</button></div>`).join("") : '<p class="hint">This topic is not linked to a requirement.</p>'}
    ${others.length ? `<select class="field" data-k="link:${esc(s.id)}:${esc(t.id)}" aria-label="Link this topic to a requirement"><option value="">Link to a requirement…</option>${others.map(([r, i]) => `<option value="${i}">${r.topic ? "" : "Gap · "}${esc(r.label.slice(0, 70))}</option>`).join("")}</select>` : ""}</div>`;
}
export {
  briefOf,
  guide,
  deferred,
  reviewed,
  tickets,
  measureLine,
  involvementModes,
  guidedCard,
  isTicket,
  ticketCard,
  movesBox,
  routeBox,
  coverBox,
  opt,
  PROMPTS,
};
