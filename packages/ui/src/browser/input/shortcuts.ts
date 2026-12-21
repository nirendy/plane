import { dispatch } from "../feedback.js";
import type { Commands } from "../app.js";
import { $, sess, S } from "../shared.js";
import { focusSel, showHelp } from "../views/help.js";
import { tree } from "../navigation.js";
import { layout, folded, fkey } from "../views/map.js";
import { routeEnds } from "../path.js";
import { renderInsp } from "../views/inspector.js";
export function bindShortcuts({
  act,
  cur,
  select,
  render,
  setView,
  goPlan,
  editPatch,
}: Pick<
  Commands,
  "act" | "cur" | "select" | "render" | "setView" | "goPlan" | "editPatch"
>) {
  document.addEventListener("keydown", (e) => {
    const tg =
      e.target instanceof window.HTMLElement ? e.target : document.body;
    const typing =
      tg instanceof window.HTMLInputElement ||
      tg instanceof window.HTMLTextAreaElement ||
      tg instanceof window.HTMLSelectElement;
    if (!$("#help").hidden) {
      if (e.key === "Escape") $("#help").hidden = true;
      return;
    }
    if (typing) {
      if (e.key === "Escape") {
        tg.blur();
        document.body.classList.remove("sheet");
        focusSel();
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && tg.form) {
        e.preventDefault();
        tg.form.requestSubmit();
      }
      return;
    }
    if (
      (e.key === "Enter" || e.key === " ") &&
      tg.closest?.("button,summary,a") &&
      !tg.classList.contains("node-body") &&
      !tg.classList.contains("mv")
    )
      return;
    if (e.metaKey || e.ctrlKey || e.altKey) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "z" &&
        !e.shiftKey &&
        sess()
      ) {
        e.preventDefault();
        dispatch(act({ type: "undo" }));
      }
      return;
    }
    const s = sess(),
      t = cur();
    if (!s || !t) {
      if (e.key === "?") showHelp();
      return;
    }
    const tr = tree(s),
      list = S.view !== "map",
      order = list ? S.mvOrder : layout(tr).order,
      i = order.indexOf(t.id);
    const go = (
      id: string | undefined,
      o: Parameters<typeof select>[1] = { open: false },
    ) => {
      if (id) {
        select(id, o);
        focusSel();
      }
    };
    const k = e.key;
    const done = () => e.preventDefault();
    if (k === "i") {
      done();
      S.lost = !S.lost;
      S.lostStep = 1;
      render();
      return;
    }
    if (k === "m") {
      done();
      setView(list ? "map" : "moves");
      focusSel();
      return;
    }
    if (S.view === "path" && (k === "ArrowLeft" || k === "ArrowRight")) {
      done();
      const step =
        k === "ArrowLeft" ? tr.par.get(t.id) : tr.kids.get(t.id)![0]?.id;
      if (step) {
        routeEnds.set(s.id, step);
        go(step);
      }
      return;
    }
    if (list && (k === "ArrowLeft" || k === "ArrowRight" || k === " ")) return;
    if (k === "ArrowDown") {
      done();
      go(i < 0 ? order[0] : order[i + 1]);
    } else if (k === "ArrowUp") {
      done();
      go(order[i - 1]);
    } else if (k === "ArrowLeft") {
      done();
      if (tr.kids.get(t.id)!.length && !folded(t, tr) && t !== tr.root) {
        S.fold.set(fkey(t.id), true);
        render();
      } else go(tr.par.get(t.id));
    } else if (k === "ArrowRight") {
      done();
      if (folded(t, tr)) {
        S.fold.set(fkey(t.id), false);
        render();
      } else go(tr.kids.get(t.id)![0]?.id);
    } else if (k === " ") {
      done();
      if (t !== tr.root && tr.kids.get(t.id)!.length) {
        S.fold.set(fkey(t.id), !folded(t, tr));
        render();
      }
    } else if (k === "Enter" || k === "a" || k === "/") {
      done();
      document.body.classList.add("sheet");
      (
        $("#insp .composer textarea:not([disabled])") || $('[data-k^="add:"]')
      )?.focus();
    } else if (k === "s") {
      const el = $("#agent .ag-steer textarea");
      if (el) {
        done();
        el.focus();
      }
    } else if (k === "n") {
      done();
      document.body.classList.add("sheet");
      $('[data-k^="add:"]')?.focus();
    } else if (k === "e") {
      done();
      document.body.classList.add("sheet");
      S.editing = true;
      renderInsp();
      $("#eq")?.focus();
    } else if (k === "f") dispatch(act({ type: "focus", id: t.id }));
    else if (k === "g") go(s.focus, { center: true });
    else if (k === "l") {
      const p = tr.plan;
      if (p) go(p.id, { center: true });
      else goPlan();
    } else if (k === "c")
      dispatch(act({ type: "edit", id: t.id, patch: { stance: "confirmed" } }));
    else if (k === "x" && t !== tr.root)
      dispatch(act({ type: "edit", id: t.id, patch: { stance: "rejected" } }));
    else if (k === "p")
      editPatch({ state: t.state === "parked" ? "open" : "parked" });
    else if (k === "r")
      editPatch({ state: t.state === "resolved" ? "open" : "resolved" });
    else if (k === "z") dispatch(act({ type: "undo" }));
    else if (k === "?") showHelp();
    else if (k === "Escape") {
      document.body.classList.remove("sheet", "nav");
      if (S.lost) {
        S.lost = false;
        render();
      }
    }
  });
}
