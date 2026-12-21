import type { Commands } from "../app.js";
import type { Session, Transcript } from "@plane/protocol";
import { S, esc, fmt, sess } from "../shared.js";
type Feed = {
  session: string;
  turns: Transcript["turns"];
  beforePage?: string | null;
  before?: string | null;
  loading?: boolean;
  error?: boolean;
  changed?: boolean;
  timer?: ReturnType<typeof setTimeout>;
};
let feed: Feed | undefined;
export function renderTurns(session: Session, refresh: () => void) {
  if (S.drawer !== "turns" || !session?.threadId) {
    feed = undefined;
    return "";
  }
  if (feed?.session !== session.id) {
    feed = { session: session.id, turns: [] };
    void load(feed, refresh);
  }
  const topic = session.topics.find((t) => t.id === S.tid);
  const label = topic
    ? `Attach a reference to ${esc(topic.question)}`
    : "Select a topic to attach a reference";
  return `<div class="ag-drawer"><div class="hint">${feed.beforePage ? "Earlier messages" : "Live · recent completed turns"} · ${label}. Only the message ID, role and date enter the map. Attaching counts as a user edit.</div>${feed.error ? "<p>Could not read this thread. Check T3.</p>" : ""}${feed.beforePage ? '<button class="btn sm" data-act="turns-live">Back to live</button>' : ""}<ul class="hist">${feed.turns.map(({ id, role, text, at }) => `<li><span class="w">${role === "user" ? "You" : "Agent"} · ${esc(fmt(at))}</span>${esc(text)} ${topic ? `<button class="btn sm" data-act="cite-turn" data-id="${esc(topic.id)}" data-v="${esc(id)}" ${topic.source.includes(reference(id)) || session.busy ? "disabled" : ""}>Attach reference</button>` : ""}</li>`).join("")}</ul>${feed.loading ? "Loading…" : feed.before ? '<button class="btn sm" data-act="turns-older">Older turns</button>' : feed.turns.length ? "" : "No turns yet."}</div>`;
}
function reference(id: string) {
  return `[T3 ${id}]`;
}
export function citeTurn(
  session: Session,
  topicId: string,
  id: string,
  act: Commands["act"],
) {
  const turn = feed?.turns.find((x) => x.id === id);
  const topic = session?.topics.find((t) => t.id === topicId);
  if (
    !turn ||
    !topic ||
    feed?.session !== session.id ||
    topic.source.includes(reference(id))
  )
    return;
  const source = [topic.source, `${reference(id)} ${turn.role} · ${turn.at}`]
    .filter(Boolean)
    .join("\n");
  return act({ type: "edit", id: topicId, patch: { source } }, session.id);
}
export function pageTurns(older: boolean, refresh: () => void) {
  if (!feed || feed.loading) return;
  void load(feed, refresh, older ? feed.before : null);
}
async function load(
  current: Feed,
  refresh: () => void,
  before: string | null = null,
) {
  if (
    current !== feed ||
    S.drawer !== "turns" ||
    sess()?.id !== current.session ||
    current.loading
  )
    return;
  current.loading = true;
  clearTimeout(current.timer);
  try {
    const params = new URLSearchParams({ session: current.session });
    if (before) params.set("before", before);
    const r = await fetch("/api/turns?" + params, { cache: "no-store" });
    if (!r.ok) throw Error();
    const page = await r.json();
    const changed =
      current.error ||
      current.beforePage !== before ||
      JSON.stringify(page.turns) !== JSON.stringify(current.turns) ||
      current.before !== page.before;
    Object.assign(current, page, { error: false, beforePage: before, changed });
  } catch {
    current.changed = !current.error;
    current.error = true;
  } finally {
    current.loading = false;
    if (
      current === feed &&
      S.drawer === "turns" &&
      sess()?.id === current.session
    ) {
      if (current.changed) refresh();
      if (!current.beforePage)
        current.timer = setTimeout(() => load(current, refresh), 5000);
    }
  }
}
