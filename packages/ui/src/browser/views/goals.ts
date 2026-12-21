import { sess, $, S, esc, fmt } from "../shared.js";
import { evidence, cover } from "../navigation.js";
function renderGoalPane() {
  const s = sess(),
    p = $("#goalpane");
  const gd = s && S.gd[s.id],
    cd = s && S.cd[s.id];
  if (!s || !(S.goalOpen || gd || cd)) {
    p.hidden = true;
    p.innerHTML = "";
    return;
  }
  p.hidden = false;
  const by = new Map(s.topics.map((t) => [t.id, t]));
  const g = s.goal || { destination: "", boundary: "", checks: [] },
    ev = evidence(s),
    cv = cover(s),
    agreed = !!s.agreedAt;
  const goalForm = gd
    ? agreed
      ? `<form class="gp-goal" data-form="goal">
      <p class="hint">Agreed measures. Definitions are frozen: record evidence only. To change a check, use Revise measures.</p>
      <div class="lbl">Goal</div><p class="frozen">${esc(g.destination)}</p>
      ${g.boundary ? `<div class="lbl">Boundary</div><p class="frozen">${esc(g.boundary)}</p>` : ""}
      <div class="lbl">Evidence per check</div>
      ${gd.checks
        .map(
          (
            c,
            i,
          ) => `<div class="gp-row ev"><span class="frozen">${esc(c.label)}</span>
        <input class="field" data-k="gd:c:${i}:evidence" value="${esc(c.evidence)}" placeholder="What shows this is met (empty = not met)" aria-label="Evidence for ${esc(c.label)}"></div>`,
        )
        .join("")}
      <div class="acts gp-save"><button class="btn primary sm" type="submit">Save evidence</button><button type="button" class="btn ghost sm" data-act="gd-cancel">Discard</button></div>
    </form>`
      : `<form class="gp-goal" data-form="goal">
      <label class="lbl" for="gdd">Goal: where this conversation should end up</label>
      <textarea id="gdd" class="field" rows="2" data-k="gd:destination" placeholder="e.g. A decision on X that we can act on">${esc(gd.destination)}</textarea>
      <label class="lbl" for="gdb">Boundary: what is out of this goal</label>
      <textarea id="gdb" class="field" rows="2" data-k="gd:boundary" placeholder="e.g. Not redesigning Y. No spend this month.">${esc(gd.boundary)}</textarea>
      <div class="lbl">Milestone checks</div>
      <p class="hint">Define the checks now. Evidence opens after you agree the measures.</p>
      ${gd.checks
        .map(
          (c, i) => `<div class="gp-row def">
        <input class="field" data-k="gd:c:${i}:label" value="${esc(c.label)}" placeholder="Check" aria-label="Check ${i + 1}">
        <button type="button" class="btn ghost sm" data-act="gd-del" data-v="${i}" aria-label="Remove check ${i + 1}">✕</button></div>`,
        )
        .join("")}
      <button type="button" class="btn sm" data-act="gd-add">Add check</button>
      <div class="acts gp-save"><button class="btn primary sm" type="submit">Save draft</button><button type="button" class="btn ghost sm" data-act="gd-cancel">Discard</button></div>
    </form>`
    : "";
  const checks = gd
    ? ""
    : `<div class="gp-col"><h3>Milestone checks <span class="muted">· ${agreed ? "evidence" : "draft"}</span></h3>
      ${
        g.checks?.length
          ? `<ul class="checks">${g.checks
              .map((c) => {
                const ok = agreed && String(c.evidence || "").trim();
                return `<li class="${ok ? "met" : ""}"><span class="ck" aria-hidden="true">${ok ? "✓" : "○"}</span><span><span class="cl">${esc(c.label)}</span><span class="ce">${ok ? esc(c.evidence) : agreed ? "No evidence yet" : "Evidence opens after agreement"}</span></span></li>`;
              })
              .join("")}</ul>
        ${agreed ? `<p class="hint">${ev.met} of ${ev.total} met.</p>` : ""}`
          : `<p class="hint">No milestone checks. Progress is unmeasured.</p>`
      }
      <button class="btn sm" data-act="goal-edit">${agreed ? "Record evidence" : g.checks?.length ? "Edit draft" : "Set goal and checks"}</button></div>`;
  const topicOpts = (sel: string | null) =>
    `<option value=""${!sel ? " selected" : ""}>Gap: no topic covers this</option>${s.topics.map((t) => `<option value="${esc(t.id)}"${t.id === sel ? " selected" : ""}>${esc(t.question.slice(0, 80))}</option>`).join("")}`;
  const reqs = s.requirements || [];
  const coverage = cd
    ? `<form class="gp-col" data-form="coverage"><h3>Coverage checklist${agreed ? ' <span class="muted">· link topics only</span>' : ""}</h3>
      <p class="hint">${agreed ? "The list is agreed. Link each item to the topic that answers it, or leave it as a gap." : "List what the source asked for, from the request itself. Link each item to the topic that answers it, or leave it as a gap."}</p>
      ${cd.reqs
        .map((r, i) =>
          agreed
            ? `<div class="gp-req"><span class="frozen">${esc(r.label)}${r.source ? ` <span class="muted">· ${esc(r.source)}</span>` : ""}</span>
        <select class="field" data-k="cd:${i}:topic" aria-label="Topic for ${esc(r.label)}">${topicOpts(r.topic)}</select></div>`
            : `<div class="gp-req">
        <input class="field" data-k="cd:${i}:label" value="${esc(r.label)}" placeholder="Requirement" aria-label="Requirement ${i + 1}">
        <input class="field" data-k="cd:${i}:source" value="${esc(r.source)}" placeholder="Source (who asked, where)" aria-label="Source for requirement ${i + 1}">
        <select class="field" data-k="cd:${i}:topic" aria-label="Topic for requirement ${i + 1}">${topicOpts(r.topic)}</select>
        <button type="button" class="btn ghost sm" data-act="cd-del" data-v="${i}" aria-label="Remove requirement ${i + 1}">Remove</button></div>`,
        )
        .join("")}
      ${agreed ? "" : '<button type="button" class="btn sm" data-act="cd-add">Add requirement</button>'}
      <div class="acts gp-save"><button class="btn primary sm" type="submit">${agreed ? "Save links" : "Save coverage"}</button><button type="button" class="btn ghost sm" data-act="cd-cancel">Discard</button></div></form>`
    : `<div class="gp-col"><h3>Coverage checklist <span class="muted">· independent of the map</span></h3>
      ${
        reqs.length
          ? `<ul class="reqs">${reqs
              .map((r) => {
                const t = r.topic && by.get(r.topic);
                return `<li><span class="rl">${esc(r.label)}</span>${r.source ? `<span class="rs">${esc(r.source)}</span>` : ""}
        ${t ? `<button class="rt" data-act="select" data-id="${esc(t.id)}"><span class="pill ${t.state}">${t.state}</span> ${esc(t.question)}</button>` : `<span class="pill gap">${r.topic ? "gap · linked topic missing" : "gap"}</span>`}</li>`;
              })
              .join("")}</ul>
        <p class="hint">${cv.linked} of ${cv.total} linked to a topic. Linked is not the same as answered: check the topic's state.</p>`
          : `<p class="hint">No requirements listed. Coverage is unmeasured. Topic counts on the map are not coverage.</p>`
      }
      <button class="btn sm" data-act="cd-edit">${agreed ? "Link topics" : reqs.length ? "Edit checklist" : "Add requirements"}</button></div>`;

  const dirty = !!(gd || cd),
    hasChecks = !!s.goal?.checks?.length,
    stale = (s.goal?.checks || []).some((c) => String(c.evidence || "").trim());
  const agree = agreed
    ? `<div class="gp-agree on"><span><b>Agreed</b> ${esc(fmt(s.agreedAt!))}. Definitions are frozen; record evidence and link topics.</span>
        ${
          S.revConfirm
            ? `<span class="acts"><span class="hint">Archive these measures and clear all evidence? Draft definitions stay for editing.</span><button class="btn sm primary" data-act="revise-go">Archive and revise</button><button class="btn ghost sm" data-act="revise-cancel">Cancel</button></span>`
            : `<button class="btn sm" data-act="revise" ${dirty ? 'disabled title="Save or discard the open edit first"' : ""}>Revise measures</button>`
        }</div>`
    : `<div class="gp-agree"><span><b>Draft, not agreed.</b> ${!hasChecks ? "Save a goal with at least one check, then agree it." : dirty ? "Save the open draft before agreeing." : stale ? "Old evidence is present. Edit and save the draft to clear it, then agree." : "Agree before crediting any check."}</span>
        <button class="btn sm primary" data-act="agree" ${!hasChecks || dirty || stale ? "disabled" : ""} title="Freezes goal, checks and the coverage list. Evidence and topic links stay editable.">Agree measures</button></div>`;
  const past = s.measureHistory || [];
  const histHtml = past.length
    ? `<details class="gp-hist"><summary>Earlier measures · ${past.length}</summary><ol>${past
        .slice()
        .reverse()
        .map((m) => {
          const cs = m.goal?.checks || [],
            met = cs.filter((c) => String(c.evidence || "").trim()).length,
            rq = m.requirements || [];
          return `<li><div class="hint">${esc(fmt(m.agreedAt))} → ${esc(fmt(m.endedAt))} · ${met} of ${cs.length} checks with evidence · ${rq.filter((r) => r.topic).length} of ${rq.length} linked</div>
        <div><b>${esc(m.goal?.destination || "")}</b></div><ul class="checks">${cs.map((c) => `<li class="${String(c.evidence || "").trim() ? "met" : ""}"><span class="ck">${String(c.evidence || "").trim() ? "✓" : "○"}</span><span><span class="cl">${esc(c.label)}</span>${c.evidence ? `<span class="ce">${esc(c.evidence)}</span>` : ""}</span></li>`).join("")}</ul></li>`;
        })
        .join("")}</ol></details>`
    : "";
  p.innerHTML = `<div class="gp-head"><b>Goal and measures</b><button class="btn ghost sm" data-act="goal-close" aria-label="Close goal panel">Close</button></div>
    ${agree}${goalForm}<div class="gp-cols">${checks}${coverage}</div>${histHtml}`;
}
export { renderGoalPane };
