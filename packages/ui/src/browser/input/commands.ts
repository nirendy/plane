import { dispatch } from "../feedback.js";
import type { Commands } from "../app.js";
import { citeTurn, pageTurns } from "./turns.js";
import { sess, S, $, draft, hkey, isOpen } from "../shared.js";
import { tree, ancestors } from "../navigation.js";
import { fkey, folded, reveal, scrollToNode } from "../views/map.js";
import { showHelp } from "../views/help.js";
import { renderInsp } from "../views/inspector.js";
import { renderMoves } from "../views/moves.js";
import {
  routeEnds,
  pathKey,
  expandedStops,
  rules,
  exportPath,
  pathPlan,
} from "../path.js";
import { isTicket, guide, PROMPTS } from "../views/tickets.js";
import { renderAgent } from "../views/agent.js";
export function bindCommands({
  select,
  writeHash,
  render,
  reconcile,
  act,
  cur,
  editPatch,
  clearEditDrafts,
  toast,
  keepDrafts,
  copyText,
  setView,
  editGoal,
  editCover,
  sendCoverage,
  sendRoute,
  loadHistory,
  loadChanges,
  markSeen,
  makeHandoff,
}: Pick<
  Commands,
  | "select"
  | "writeHash"
  | "render"
  | "reconcile"
  | "act"
  | "cur"
  | "editPatch"
  | "clearEditDrafts"
  | "toast"
  | "keepDrafts"
  | "copyText"
  | "setView"
  | "editGoal"
  | "editCover"
  | "sendCoverage"
  | "sendRoute"
  | "loadHistory"
  | "loadChanges"
  | "markSeen"
  | "makeHandoff"
>) {
  document.addEventListener("click", (e) => {
    if (!(e.target instanceof window.Element)) return;
    if (!e.target.closest("#overview details"))
      for (const o of document.querySelectorAll<HTMLDetailsElement>(
        "#overview details[open]",
      ))
        o.open = false;
    const b = e.target.closest<HTMLElement>("[data-act]");
    if (!b) return;
    const id = b.dataset.id ?? "",
      v = b.dataset.v ?? "",
      s = sess();
    switch (b.dataset.act) {
      case "open-recent":
        S.view = "map";
        S.review = false;
        select(id, { center: true });
        break;
      case "select":
        if (b.closest("#overview")) {
          b.closest("details")!.open = false;
          S.openPop = "";
        }
        select(id);
        if (matchMedia("(max-width:820px)").matches && b.closest("#map"))
          document.body.classList.remove("sheet");
        break;
      case "fold": {
        if (!s) break;
        const tr = tree(s),
          t = tr.by.get(id);
        if (!t) break;
        S.fold.set(fkey(id), !folded(t, tr));
        if (folded(t, tr) && ancestors(S.tid ?? tr.root.id, tr).includes(id)) {
          S.tid = id;
          writeHash();
        }
        render();
        break;
      }
      case "session":
        if (id !== S.sid) {
          S.sid = id;
          S.view = "auto";
          S.review = false;
          S.tid = null;
          S.editing = false;
          S.panel = null;
          S.want = true;
          S.drawer = "";
          S.ownEdit = null;
          reconcile();
        }
        document.body.classList.remove("nav");
        render();
        break;
      case "expand-all": {
        if (!s) break;
        const tr = tree(s);
        for (const t of s.topics)
          if (tr.kids.get(t.id)!.length && t !== tr.root)
            S.fold.set(fkey(t.id), false);
        render();
        break;
      }
      case "outline": {
        for (const k of S.fold.keys())
          if (k.startsWith(S.sid + ":")) S.fold.delete(k);
        if (!s) break;
        const tr = tree(s);
        if (S.tid) reveal(S.tid, tr, false);
        render();
        if (S.tid) scrollToNode(S.tid, { smooth: true });
        break;
      }
      case "new-toggle":
        S.creating = !S.creating;
        render();
        if (S.creating) $('[data-k="new:title"]')?.focus();
        break;
      case "from-thread":
        dispatch(
          act({
            type: "create",
            title: b.dataset.title || "T3 thread",
            group: "",
            threadId: id,
          }).then(() => document.body.classList.remove("nav")),
        );
        break;
      case "nav":
        document.body.classList.toggle("nav");
        break;
      case "sheet":
        document.body.classList.toggle("sheet");
        break;
      case "undo":
        dispatch(act({ type: "undo" }));
        break;
      case "help":
        showHelp();
        break;
      case "focus":
        if (S.tid && cur()) dispatch(act({ type: "focus", id: S.tid }));
        break;
      case "stance":
        if (v === "confirmed" || v === "rejected" || v === "proposed")
          dispatch(
            act({ type: "edit", id: id || S.tid || "", patch: { stance: v } }),
          );
        break;
      case "state":
        if (v === "open" || v === "resolved" || v === "parked")
          editPatch({ state: v });
        break;
      case "ask-next": {
        const t = cur();
        if (!t?.next || !s) break;
        S.drafts["ask:" + s.id + ":" + t.id] =
          `What would this step involve? ${t.next}`;
        renderInsp();
        const ta = $<HTMLTextAreaElement>("#insp .composer textarea");
        if (ta) {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
        break;
      }
      case "chip": {
        const ta = $<HTMLTextAreaElement>("#insp .composer textarea");
        if (!ta) break;
        ta.value =
          v +
          ta.value.replace(
            /^(Clarify this: |Go deeper on this: |Challenge this framing: )/,
            "",
          );
        S.drafts[ta.dataset.k!] = ta.value;
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
        break;
      }
      case "edit-reset":
        clearEditDrafts();
        renderInsp();
        break;
      case "decision": {
        const dest = S.data.sessions.find((x) => x.id === id);
        if (!dest?.brief?.request) break;
        S.sid = id;
        S.tid = dest.brief.nextTicket ?? null;
        S.view = "moves";
        S.review = false;
        S.drawer = "";
        S.editing = false;
        S.panel = null;
        S.lost = false;
        document.body.classList.remove("nav", "sheet");
        reconcile();
        render();
        $("#moves").scrollTop = 0;
        const opt = $<HTMLDetailsElement>("#moves [data-deferred]");
        if (opt) opt.open = true;
        break;
      }
      case "review-loose":
        S.review = true;
        S.reviewId = null;
        S.view = "moves";
        writeHash();
        render();
        $("#moves").scrollTop = 0;
        break;
      case "review-item":
        S.reviewId = id;
        renderMoves();
        $('#moves [aria-expanded="true"]')?.scrollIntoView?.({
          block: "nearest",
        });
        break;
      case "review-action": {
        if (!s) break;
        const t = s.topics.find((x) => x.id === id);
        if (!t || t.state === "resolved" || t.stance === "rejected") break;
        if (v === "done") {
          dispatch(act({ type: "edit", id, patch: { state: "resolved" } }));
          break;
        }
        S.reviewId = id;
        select(id);
        document.body.classList.add("sheet");
        if (v === "inspect") break;
        if (v === "later") {
          S.panel = { key: s.id + ":" + id, which: "later" };
          renderInsp();
          $("#lat")?.focus();
          break;
        }
        const k = "ask:" + s.id + ":" + id;
        if (draft(k).trim()) {
          toast("Existing draft kept.");
        } else {
          S.drafts[k] =
            (v === "delegate"
              ? "Propose a delegation brief with scope, expected evidence and a stopping point. Do not launch work or create an issue: "
              : "What is still unclear here? Recommend a next step and ask only what needs my judgment: ") +
            t.question;
          keepDrafts();
        }
        renderInsp();
        $("#insp .composer textarea")?.focus();
        break;
      }
      case "walk":
        if (s && s.topics.some((t) => t.id === id)) {
          routeEnds.set(s.id, id);
          S.view = "path";
          S.review = false;
          select(id);
          document.body.classList.remove("sheet");
        }
        break;
      case "forks": {
        if (!s) break;
        const key = pathKey(s, id);
        if (expandedStops.has(key)) expandedStops.delete(key);
        else expandedStops.add(key);
        renderMoves();
        break;
      }
      case "reset-path":
        if (!s) break;
        for (const t of s.topics) rules.delete(pathKey(s, t.id));
        S.previewSid = s.id;
        render();
        break;
      case "export-path":
        if (s && S.view === "path") exportPath(s);
        break;
      case "copy-path":
        if (!s) break;
        dispatch(
          copyText(pathPlan(s, tree(s)).text).then((ok) =>
            toast(
              ok
                ? "Context draft copied. Nothing sent."
                : "Select the draft to copy it.",
              !ok,
            ),
          ),
        );
        break;
      case "view":
        setView(v);
        break;
      case "lost":
        S.lost = !S.lost;
        S.lostStep = 1;
        render();
        if (S.lost) $('#lost [data-act="lost-more"]')?.focus();
        break;
      case "lost-more":
        S.lostStep++;
        render();
        (
          $('#lost [data-act="lost-more"]') || $('#lost [data-act="lost-jump"]')
        )?.focus();
        break;
      case "lost-all":
        S.lostStep = 3;
        render();
        $('#lost [data-act="lost-jump"]')?.focus();
        break;
      case "lost-jump": {
        S.lost = false;
        const tk = s && s.topics.find((x) => x.id === id);
        if (tk && isTicket(s, tk) && S.view !== "moves") {
          S.view = "moves";
          writeHash();
        }
        select(id, { center: true });
        if (s && guide(s, tree(s))?.ids.includes(id)) {
          document.body.classList.remove("sheet");
          $("#moves .guided")?.scrollIntoView?.({ block: "start" });
          break;
        }
        document.body.classList.add("sheet");
        const ta =
          (S.view === "moves"
            ? $('#moves [data-tk="' + CSS.escape(id) + '"] textarea')
            : null) || $("#insp .ticket textarea");
        ta?.scrollIntoView?.({ block: "nearest" });
        break;
      }
      case "opt": {
        const dec = s?.decisions?.[id],
          o = dec?.options?.[+v];
        if (!s || !o) break;
        const k = "rep:" + s.id + ":" + id,
          cur0 = draft(k).trim(),
          line = "I choose: " + o.label + ".";
        const prior = (dec.options || []).some(
          (x) => cur0 === "I choose: " + x.label + ".",
        );
        S.drafts[k] = !cur0 || prior ? line : cur0 + "\n" + line;
        render();
        const ta = b.closest(".ticket")?.querySelector("textarea") || null;
        const el =
          ta &&
          document.querySelector<HTMLTextAreaElement>(
            '[data-k="' + CSS.escape(ta.dataset.k!) + '"]',
          );
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
        toast("Drafted. Edit it, then press Reply to send.");
        break;
      }
      case "agree":
        if (s)
          dispatch(
            act({ type: "agreeMeasures" }).then((r) => {
              if (r) toast("Measures agreed. You can now record evidence.");
            }),
          );
        break;
      case "revise":
        S.revConfirm = true;
        render();
        break;
      case "revise-cancel":
        S.revConfirm = false;
        render();
        break;
      case "revise-go":
        S.revConfirm = false;
        if (s)
          dispatch(
            act({ type: "reviseMeasures" }).then((r) => {
              if (r) {
                delete S.gd[s.id];
                delete S.cd[s.id];
                render();
                toast(
                  "Previous measures archived. Edit the draft, then agree again.",
                );
              }
            }),
          );
        break;
      case "more":
        S.more[S.sid + ":" + v] = true;
        renderMoves();
        break;
      case "goal-pane":
      case "goal-close":
        if (b.dataset.act === "goal-pane" && !S.goalOpen) {
          S.goalOpen = true;
          render();
          break;
        }
        if (s && (S.gd[s.id] || S.cd[s.id])) {
          toast("Save or discard the open edit first.");
          break;
        }
        S.goalOpen = false;
        render();
        break;
      case "goal-edit":
        if (s) editGoal(s);
        break;
      case "gd-add":
        if (s && S.gd[s.id]) {
          S.gd[s.id].checks.push({ label: "", evidence: "" });
          render();
          $(`[data-k="gd:c:${S.gd[s.id].checks.length - 1}:label"]`)?.focus();
        }
        break;
      case "gd-del":
        if (s && S.gd[s.id]) {
          S.gd[s.id].checks.splice(+v, 1);
          render();
        }
        break;
      case "gd-cancel":
        if (s) {
          delete S.gd[s.id];
          render();
        }
        break;
      case "cd-edit":
        if (s) editCover(s);
        break;
      case "cd-add":
        if (s && S.cd[s.id]) {
          S.cd[s.id].reqs.push({ label: "", source: "", topic: null });
          render();
          $(`[data-k="cd:${S.cd[s.id].reqs.length - 1}:label"]`)?.focus();
        }
        break;
      case "cd-del":
        if (s && S.cd[s.id]) {
          S.cd[s.id].reqs.splice(+v, 1);
          render();
        }
        break;
      case "cd-cancel":
        if (s) {
          delete S.cd[s.id];
          render();
        }
        break;
      case "unlink":
        if (s) {
          if (S.cd[s.id]) {
            toast("Save or discard the open coverage edit first.", true);
            break;
          }
          const reqs = (s.requirements || []).map((r, j) =>
            j === +v ? { ...r, topic: null } : r,
          );
          dispatch(
            sendCoverage(reqs, "Unlinked. That requirement is a gap again."),
          );
        }
        break;
      case "panel": {
        const base = S.sid + ":" + S.tid;
        S.panel =
          S.panel?.key === base && S.panel.which === v
            ? null
            : { key: base, which: v };
        renderInsp();
        $(v === "answer" ? "#ans" : "#lat")?.focus();
        break;
      }
      case "panel-close":
        S.panel = null;
        renderInsp();
        break;
      case "prefill": {
        const t = cur(),
          p = t && (PROMPTS[t.kind] || []).find((x) => x[0] === v);
        if (!p || !s?.threadId) break;
        const k = "ask:" + s.id + ":" + t.id;
        S.drafts[k] = p[1](t);
        document.body.classList.add("sheet");
        renderInsp();
        const ta = $<HTMLTextAreaElement>("#insp .composer textarea");
        if (ta) {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
        toast("Drafted. Edit it, then press Ask to send.");
        break;
      }
      case "resume":
        if (cur() && S.tid)
          dispatch(
            act({ type: "resume", id: S.tid }).then((r) => {
              if (r) toast("Topic reopened.");
            }),
          );
        break;
      case "return": {
        const s2 = sess(),
          t = cur();
        if (!s2 || !t) break;
        const pid = tree(s2).par.get(t.id);
        if (!pid) break;
        select(pid);
        dispatch(act({ type: "focus", id: pid }));
        break;
      }
      case "route": {
        const t = cur();
        if (t && b.dataset.f) dispatch(sendRoute(t, { [b.dataset.f]: v }));
        break;
      }
      case "turns-older":
      case "turns-live":
        pageTurns(b.dataset.act === "turns-older", renderAgent);
        break;
      case "cite-turn":
        if (s) dispatch(citeTurn(s, id, v, act));
        break;
      case "drawer":
        if (b.closest("#overview")) {
          b.closest("details")!.open = false;
          S.openPop = "";
        }
        S.drawer = S.drawer === v && !b.closest("#overview") ? "" : v;
        render();
        if (S.drawer === "history" && s && !S.hist[hkey(s)]?.started)
          dispatch(loadHistory(s));
        if (
          S.drawer === "changes" &&
          s &&
          !S.chg[s.id] &&
          S.base[s.id] !== undefined &&
          S.base[s.id] < s.revision
        )
          dispatch(loadChanges(s, S.base[s.id]));
        break;
      case "hist-more":
        if (s) dispatch(loadHistory(s, v || ""));
        break;
      case "chg-more":
        if (s) dispatch(loadChanges(s, S.chg[s.id]?.since ?? 0, true));
        break;
      case "since-visit":
        if (s && S.base[s.id] !== undefined) {
          delete S.drafts["since:" + s.id];
          dispatch(loadChanges(s, S.base[s.id]));
        }
        break;
      case "seen":
        if (s) {
          S.base[s.id] = s.revision;
          markSeen();
          render();
        }
        break;
      case "handoff":
        if (s) dispatch(makeHandoff(s));
        break;
      case "handoff-copy": {
        const h = s && S.handoff[s.id];
        if (s && h?.text && h.revision !== s.revision) dispatch(makeHandoff(s));
        else if (h?.text)
          dispatch(
            copyText(h.text).then((ok) =>
              toast(
                ok ? "Handoff copied." : "Copy failed. Select the text.",
                !ok,
              ),
            ),
          );
        break;
      }
      case "cancel-follow":
        if (s?.followUp) dispatch(act({ type: "cancelFollowUp" }));
        break;
      case "ans-more":
        if (s) {
          S.ansOpen[s.id] = !S.ansOpen[s.id];
          renderAgent();
        }
        break;
      case "pause": {
        if (!s || !isOpen(s)) break;
        if (!s) break;
        const tr = tree(s);
        dispatch(
          act({
            type: "pause",
            id: (tr.by.get(S.tid ?? "") || tr.root).id,
          }).then((r) => {
            if (r)
              toast("Pause requested. The agent stops at its next checkpoint.");
          }),
        );
        break;
      }
      case "resume-session":
        if (s)
          dispatch(
            act({ type: "resumeSession" }).then((r) => {
              if (r) toast("Reopened. Nothing runs until you ask or steer.");
            }),
          );
        break;
      case "owners-edit": {
        const key = "own:" + S.sid + ":" + S.tid;
        S.ownEdit = S.ownEdit === key ? null : key;
        renderInsp();
        break;
      }
      case "owners-inherit": {
        const t = cur();
        if (t)
          dispatch(
            act({ type: "owners", id: t.id, threads: [] }).then((r) => {
              if (r) {
                S.ownEdit = null;
                render();
                toast("Now inherits owners from its parent.");
              }
            }),
          );
        break;
      }
    }
  });
}
