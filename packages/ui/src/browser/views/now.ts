import type { Session } from "@plane/protocol";
import { S, esc } from "../shared.js";
import { tree } from "../navigation.js";
export function renderNow(session: Session, panel: HTMLElement) {
  const tr = tree(session);
  const changed = [
    ...new Set([
      ...(session.recentTopics ?? []),
      ...session.history
        .slice()
        .reverse()
        .map((event) => event.topic),
    ]),
  ]
    .map((id: string) => tr.by.get(id))
    .filter((t) => t !== undefined)
    .filter((t) => t !== tr.root);
  const repositories = new Set();
  const rows = (changed.length ? changed : tr.kids.get(tr.root.id)!).slice(
    0,
    4,
  );
  S.mvOrder = rows.map((t) => t.id);
  panel.innerHTML = `<div class="mv-wrap"><div class="row"><b>${changed.length ? "Recently changed" : "Main branches"}</b><button class="btn sm" data-act="view" data-v="map">Full map · ${session.topics.length}</button></div>${
    rows
      .map((t) => {
        const parent = t.parent && tr.by.get(t.parent);
        const origin = t.source.match(
          /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?=\s|$)/,
        )?.[0];
        const repo = origin && !repositories.has(origin) ? origin : null;
        if (repo) repositories.add(repo);
        return `<div><button class="mv" data-act="open-recent" data-id="${esc(t.id)}" data-k="mv:${esc(t.id)}"><span class="mv-ctx">${parent && parent !== tr?.root ? esc(parent.question) + " · " : ""}${esc(t.state)}</span><span class="mv-q">${esc(t.question)}</span><span>${esc((t.next || t.summary).slice(0, 160))}</span></button>${repo ? `<a class="lnk" href="${esc(repo)}" target="_blank" rel="noopener noreferrer">${esc(repo.slice(19))} ↗</a>` : ""}</div>`;
      })
      .join("") || "<p>No branches yet. Add one from the map.</p>"
  }</div>`;
}
