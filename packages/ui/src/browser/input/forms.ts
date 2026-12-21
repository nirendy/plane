import { dispatch } from "../feedback.js";
import type { Commands } from "../app.js";
import type { Action } from "@plane/protocol";
import { S, $, sess, SHUT, isOpen, PAUSED_TIP, draft } from "../shared.js";
import { renderSide } from "../views/sessions.js";
import { involvementModes, guide, isTicket } from "../views/tickets.js";
import { renderMoves } from "../views/moves.js";
import { tree, routeOf } from "../navigation.js";
import { renderInsp } from "../views/inspector.js";
import { pathKey, rules } from "../path.js";
export function bindForms({
  setStruct,
  keepDrafts,
  KEEP,
  act,
  render,
  toast,
  cur,
  sendCoverage,
  sendRoute,
  loadChanges,
  sendAsk,
  clearEditDrafts,
}: Pick<
  Commands,
  | "setStruct"
  | "keepDrafts"
  | "KEEP"
  | "act"
  | "render"
  | "toast"
  | "cur"
  | "sendCoverage"
  | "sendRoute"
  | "loadChanges"
  | "sendAsk"
  | "clearEditDrafts"
>) {
  document.addEventListener("input", (e) => {
    if (
      !(
        e.target instanceof window.HTMLInputElement ||
        e.target instanceof window.HTMLTextAreaElement ||
        e.target instanceof window.HTMLSelectElement
      )
    )
      return;
    const k = e.target.dataset?.k;
    if (!k) return;
    if (setStruct(k, e.target.value)) return;
    if (k.startsWith("link:")) return;
    if (k.startsWith("rep:")) {
      const dk = k.replace(/#i$/, "");
      S.drafts[dk] = e.target.value;
      for (const el of document.querySelectorAll<
        HTMLInputElement | HTMLTextAreaElement
      >(
        '[data-k="' +
          CSS.escape(dk) +
          '"],[data-k="' +
          CSS.escape(dk + "#i") +
          '"]',
      ))
        if (el !== e.target) el.value = e.target.value;
      for (const el of document.querySelectorAll<HTMLElement>("[data-preview]"))
        if (dk === "rep:" + S.sid + ":" + el.dataset.preview)
          el.textContent = e.target.value.trim() || "Use reply above";
      keepDrafts();
      return;
    }
    if (k === "filter") {
      S.filter = e.target.value;
      renderSide();
      const f = $<HTMLInputElement>('[data-k="filter"]');
      f.focus();
      f.setSelectionRange(f.value.length, f.value.length);
      return;
    }
    S.drafts[k] = e.target.value;
    if (KEEP.test(k)) keepDrafts();
  });
  document.addEventListener("change", (e) => {
    if (
      !(
        e.target instanceof window.HTMLInputElement ||
        e.target instanceof window.HTMLTextAreaElement ||
        e.target instanceof window.HTMLSelectElement
      )
    )
      return;
    if (e.target.matches(".involvement")) {
      const value = e.target.value;
      if (
        value !== "hands-on" &&
        value !== "checkpoints" &&
        value !== "blockers"
      )
        return;
      e.target.disabled = true;
      dispatch(
        act({ type: "involvement", value }).then((r) => {
          render();
          if (r) toast(involvementModes[value][1] + " Permissions unchanged.");
        }),
      );
      return;
    }
    if (
      e.target instanceof window.HTMLInputElement &&
      e.target.form &&
      e.target.name === "related"
    ) {
      const key = "rep:" + S.sid + ":" + e.target.form.dataset.id;
      const selected = (S.bundles[key] ||= new Set());
      if (e.target.checked) selected.add(e.target.value);
      else selected.delete(e.target.value);
      return;
    }
    const k = e.target.dataset?.k;
    if (!k) return;
    if (setStruct(k, e.target.value)) return;
    if (k.startsWith("link:")) {
      const s = sess(),
        t = cur(),
        i = e.target.value;
      if (!s || !t || i === "") return;
      if (S.cd[s.id]) {
        e.target.value = "";
        return toast("Save or discard the open coverage edit first.", true);
      }
      const reqs = (s.requirements || []).map((r, j) =>
        j === +i ? { ...r, topic: t.id } : r,
      );
      dispatch(
        sendCoverage(reqs, "Linked to “" + reqs[+i].label.slice(0, 40) + "”."),
      );
      return;
    }
    if (k.startsWith("group:")) {
      const s = sess();
      const v = e.target.value.trim();
      if (s && v !== s.group)
        dispatch(
          act({ type: "group", group: v }).then((r) => {
            if (r) delete S.drafts[k];
          }),
        );
    } else if (k.startsWith("e:") || k.startsWith("new:"))
      S.drafts[k] = e.target.value;
  });
  document.addEventListener(
    "toggle",
    (e) => {
      const d = e.target;
      if (!(d instanceof window.HTMLDetailsElement)) return;
      if (d.matches?.("#overview details")) {
        if (d.open) {
          S.openPop = d.dataset.pop ?? "";
          for (const o of document.querySelectorAll<HTMLDetailsElement>(
            "#overview details[open]",
          ))
            if (o !== d) o.open = false;
        } else if (S.openPop === d.dataset.pop) S.openPop = "";
      }
      if (d.matches?.(".trail-preview") && d.isConnected)
        S.previewSid = d.open ? S.sid : null;
      if (d.matches?.('#insp details[data-k^="edit:"]')) S.editing = d.open;
      if (d.matches?.("#moves details[data-grp]")) {
        const k = d.dataset.grp;
        if (!k) return;
        if (
          (k in S.grp
            ? S.grp[k]
            : d.dataset.quiet !== "true" && !SHUT.has(k)) !== d.open
        ) {
          S.grp[k] = d.open;
          renderMoves();
        }
      }
    },
    true,
  );
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!(e.target instanceof window.HTMLFormElement)) return;
    const f = e.target.dataset.form,
      s = sess(),
      t = cur();
    if (f === "create") {
      const title = draft("new:title").trim();
      if (!title) return;
      const a: Action = {
        type: "create",
        title,
        group: draft("new:group").trim(),
      };
      const th = draft("new:thread");
      if (th) a.threadId = th;
      dispatch(
        act(a).then((r) => {
          if (r) {
            for (const k of Object.keys(S.drafts))
              if (k.startsWith("new:")) delete S.drafts[k];
            S.creating = false;
            render();
          }
        }),
      );
      return;
    }
    if (!s || !t) return;
    if (f === "guided") {
      const g = guide(s, tree(s));
      if (!g || s.busy) return;
      if (!isOpen(s)) return toast(PAUSED_TIP);
      const form = new window.FormData(e.target);
      const field = (name: string) => {
        const value = form.get(name);
        return typeof value === "string" ? value : "";
      };
      const text = field("note").trim();
      if (g.effort && (!field("success") || !field("effort")))
        return toast("Select both results.");
      if (!g.effort && !text) return toast("Write a reply first.");
      const action: Action = {
        type: "guided",
        text,
        ...(g.effort
          ? {
              success: field("success") === "yes",
              effort: Number(field("effort")),
            }
          : {}),
      };
      e.target.querySelector("button")!.disabled = true;
      dispatch(
        act(action).then((r) => {
          if (r)
            for (const k of ["success", "effort", "note"])
              delete S.drafts["trial:" + s.id + ":" + g.question + k];
          render();
        }),
      );
    } else if (f === "goal") {
      const gd = S.gd[s.id];
      if (!gd) return;
      let goal;
      if (s.agreedAt && s.goal) {
        const g = s.goal;
        goal = {
          destination: g.destination,
          boundary: g.boundary,
          checks: g.checks.map((c, i) => ({
            label: c.label,
            evidence: (gd.checks[i]?.evidence || "").trim(),
          })),
        };
      } else {
        if (!gd.destination.trim()) return toast("Write the goal first.", true);
        goal = {
          destination: gd.destination.trim(),
          boundary: gd.boundary.trim(),
          checks: gd.checks
            .map((c) => ({ label: c.label.trim(), evidence: "" }))
            .filter((c) => c.label),
        };
      }
      dispatch(
        act({ type: "goal", goal }).then((r) => {
          if (r) {
            delete S.gd[s.id];
            render();
            toast(
              s.agreedAt
                ? "Evidence saved."
                : "Draft saved. Agree it before crediting checks.",
            );
          }
        }),
      );
    } else if (f === "coverage") {
      const cd = S.cd[s.id];
      if (!cd) return;
      const reqs = s.agreedAt
        ? (s.requirements || []).map((r, i) => ({
            ...r,
            topic: cd.reqs[i]?.topic || null,
          }))
        : cd.reqs
            .map((r) => ({
              label: r.label.trim(),
              source: r.source.trim(),
              topic: r.topic || null,
            }))
            .filter((r) => r.label || r.source || r.topic);
      if (reqs.some((r) => !r.label))
        return toast("Each requirement needs a label.", true);
      dispatch(
        sendCoverage(reqs, "Coverage saved.").then((r) => {
          if (r) {
            delete S.cd[s.id];
            render();
          }
        }),
      );
    } else if (f === "reply") {
      const id = e.target.dataset.id!,
        tk = s?.topics.find((x) => x.id === id),
        k = "rep:" + s.id + ":" + id,
        text = draft(k).trim();
      if (!text) return toast("Write your reply first.");
      if (!s.threadId)
        return toast("Local session: nothing can be sent.", true);
      if (!isTicket(s, tk))
        return toast(
          "This ticket is no longer open for you. Your draft is kept.",
          true,
        );
      if (
        S.replying[k] ||
        (s.delivery?.id === id && s.delivery.status === "sending")
      )
        return toast("Already sending. Wait for the agent.");
      if (!isOpen(s)) return toast(PAUSED_TIP);
      if (s.busy)
        return toast("Wait for the current answer. Your draft is still here.");
      const related = [
        ...e.target.querySelectorAll<HTMLInputElement>(
          "input[name=related]:checked",
        ),
      ].map(({ value }) => ({
        id: value,
        text: draft("rep:" + s.id + ":" + value).trim() || text,
      }));
      S.replying[k] = true;
      render();
      dispatch(
        act({
          type: "reply",
          id,
          text,
          ...(related.length ? { related } : {}),
        }).then((r) => {
          delete S.replying[k];
          if (r) delete S.bundles[k];
          render();
          if (r) toast("Sending to T3. Drafts stay until the agent replies.");
          else toast("Not sent. Your text is kept.", true);
        }),
      );
    } else if (f === "local-answer") {
      const id = e.target.dataset.id!,
        k = "rep:" + s.id + ":" + id,
        text = draft(k).trim();
      if (!text) return toast("Write the answer first.");
      dispatch(
        act({ type: "answer", id, text }).then((r) => {
          if (r) {
            if (draft(k).trim() === text) delete S.drafts[k];
            render();
            toast("Recorded here only. Nothing was sent.");
          }
        }),
      );
    } else if (f === "answer") {
      const k = "ans:" + s.id + ":" + t.id,
        text = draft(k).trim();
      if (!text) return toast("Write the answer first.");
      dispatch(
        act({ type: "answer", id: t.id, text }).then((r) => {
          if (r) {
            delete S.drafts[k];
            S.panel = null;
            render();
            toast("Answer saved.");
          }
        }),
      );
    } else if (f === "later") {
      const k = "later:" + s.id + ":" + t.id,
        revisit = draft(k, routeOf(s, t.id, tree(s)).revisit).trim();
      if (!revisit)
        return toast("Say when to come back, or park without a condition.");
      dispatch(
        act({ type: "later", id: t.id, revisit }).then((r) => {
          if (r) {
            delete S.drafts[k];
            delete S.drafts["rv:" + s.id + ":" + t.id];
            S.panel = null;
            render();
            toast("Parked until: " + revisit);
          }
        }),
      );
    } else if (f === "route") {
      const base = s.id + ":" + t.id,
        r = routeOf(s, t.id, tree(s));
      const reason = draft("rr:" + base, r.reason).trim(),
        revisit = draft("rv:" + base, r.revisit).trim();
      if (reason === r.reason && revisit === r.revisit && r.set)
        return toast("Nothing changed.");
      dispatch(
        sendRoute(t, { reason, revisit })?.then((x) => {
          if (x) {
            delete S.drafts["rr:" + base];
            delete S.drafts["rv:" + base];
            render();
            toast("Route saved.");
          }
        }),
      );
    } else if (f === "steer") {
      const k = "stz:" + s.id,
        text = draft(k).trim(),
        tr = tree(s),
        id = (tr.by.get(S.tid ?? "") || tr.root).id;
      if (!text) return toast("Write the steer first.");
      if (!isOpen(s)) return toast(PAUSED_TIP);
      if (S.steering[s.id]) return;
      S.steering[s.id] = true;
      render();
      dispatch(
        act({ type: "steer", id, text }).then((r) => {
          delete S.steering[s.id];
          if (r && draft(k).trim() === text) delete S.drafts[k];
          render();
          toast(
            r
              ? "Saved. Check delivery and acknowledgement."
              : "Not sent. Your text is kept.",
            !r,
          );
        }),
      );
    } else if (f === "since") {
      const v = Number(
        draft("since:" + s.id, String(S.chg[s.id]?.since ?? "")),
      );
      if (!Number.isInteger(v) || v < 0)
        return toast("Pick a whole revision number.", true);
      dispatch(loadChanges(s, v));
    } else if (f === "owners") {
      const threads = [
        ...e.target.querySelectorAll<HTMLInputElement>(
          "input[name=owner]:checked",
        ),
      ].map((x) => x.value);
      if (!threads.length)
        return toast("Pick at least one thread, or use Inherit.");
      dispatch(
        act({ type: "owners", id: t.id, threads }).then((r) => {
          if (r) {
            S.ownEdit = null;
            render();
            toast("Owners saved. Nothing was sent.");
          }
        }),
      );
    } else if (f === "ask") sendAsk(draft("ask:" + s.id + ":" + t.id));
    else if (f === "add") {
      const k = "add:" + s.id + ":" + t.id,
        q = draft(k).trim();
      if (!q) return;
      dispatch(
        act({ type: "add", parent: t.id, question: q }).then((r) => {
          if (r && draft(k).trim() === q) {
            delete S.drafts[k];
            renderInsp();
          }
        }),
      );
    } else if (f === "edit") {
      const ek = (fl: string) => "e:" + s.id + ":" + t.id + ":" + fl,
        patch: Record<string, string> = {};
      const tr = tree(s);
      for (const fl of [
        "question",
        "summary",
        "next",
        "kind",
        "importance",
        "state",
        "stance",
      ] as const) {
        const k = ek(fl);
        if (k in S.drafts && S.drafts[k] !== t[fl])
          patch[fl] = fl === "question" ? S.drafts[k].trim() : S.drafts[k];
      }
      const pk = ek("parent");
      if (pk in S.drafts && S.drafts[pk] !== tr.par.get(t.id))
        patch.parent = S.drafts[pk];
      if (patch.question === "")
        return toast("A topic needs a question.", true);
      if (!Object.keys(patch).length) return toast("Nothing changed.");
      dispatch(
        act({ type: "edit", id: t.id, patch }).then((r) => {
          if (r) {
            clearEditDrafts();
            S.editing = false;
            render();
            toast("Corrected.");
          }
        }),
      );
    }
  });
  document.addEventListener("change", (e) => {
    if (
      !(
        e.target instanceof window.HTMLInputElement ||
        e.target instanceof window.HTMLTextAreaElement ||
        e.target instanceof window.HTMLSelectElement
      )
    )
      return;
    const el = e.target,
      id = el.dataset?.policy,
      s = sess();
    if (!id || !s || !["auto", "keep", "brief", "omit"].includes(el.value))
      return;
    const key = pathKey(s, id);
    if (el.value === "auto") rules.delete(key);
    else rules.set(key, el.value);
    if (S.view === "path")
      S.previewSid = $<HTMLDetailsElement>(".trail-preview")?.open
        ? s.id
        : null;
    render();
  });
}
