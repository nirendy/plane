import { S, $ } from "../shared.js";
import { nodes } from "./map.js";
function focusSel() {
  const el =
    S.view !== "map"
      ? $('[data-k="mv:' + CSS.escape(S.tid || "") + '"]')
      : nodes.get(S.tid ?? "")?.querySelector<HTMLElement>(".node-body");
  el?.focus({ preventScroll: S.view !== "moves" });
}
function showHelp() {
  const h = $("#help");
  h.innerHTML = `<div class="box" role="dialog" aria-label="Keyboard shortcuts"><b>Keyboard</b><dl>
    <dt><span class="kbd">↑ ↓</span></dt><dd>Previous / next topic</dd><dt><span class="kbd">← →</span></dt><dd>Parent / first branch (folds)</dd>
    <dt><span class="kbd">Enter</span> <span class="kbd">A</span></dt><dd>Ask about the selected topic</dd><dt><span class="kbd">F</span></dt><dd>Continue here (set focus)</dd>
    <dt><span class="kbd">N</span></dt><dd>Add a branch</dd><dt><span class="kbd">E</span></dt><dd>Correct / edit</dd>
    <dt><span class="kbd">C</span> <span class="kbd">X</span></dt><dd>Confirm / reject</dd><dt><span class="kbd">P</span> <span class="kbd">R</span></dt><dd>Park (no condition) / resolve</dd>
    <dt><span class="kbd">Space</span></dt><dd>Fold branch</dd><dt><span class="kbd">Z</span></dt><dd>Undo</dd><dt><span class="kbd">G</span></dt><dd>Go to current focus</dd><dt><span class="kbd">L</span></dt><dd>Go to the plan and its phases</dd><dt><span class="kbd">M</span></dt><dd>Switch Next moves / Map</dd><dt><span class="kbd">I</span></dt><dd>I’m lost: catch me up</dd><dt><span class="kbd">S</span></dt><dd>Steer the agent about the selected topic</dd>
    <dt><span class="kbd">Esc</span></dt><dd>Leave a field / close</dd></dl>
    <p style="text-align:right;margin:12px 0 0"><button class="btn sm" data-close>Close</button></p></div>`;
  h.hidden = false;
  $("[data-close]", h).focus();
  h.onclick = (e) => {
    if (
      e.target === h ||
      (e.target instanceof window.Element && e.target.closest("[data-close]"))
    )
      h.hidden = true;
  };
}
export { showHelp, focusSel };
