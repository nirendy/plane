import type { Session, DecisionCard } from "../session";
import { requestIds } from "./goals";

export function reconcileInbox(s: Session, previous?: Session) {
  if (!s.brief) return s;
  const old = previous?.brief,
    d = s.delivery;
  const received =
    d?.status === "received" && previous?.delivery?.status !== "received";
  const answered = new Set(
    received ? [d.id, ...(d.related ?? []).map((x) => x.id)] : [],
  );
  const cards: DecisionCard[] = [];
  const incoming =
    s.brief.request && s.brief.nextTicket
      ? { request: s.brief.request, nextTicket: s.brief.nextTicket }
      : undefined;
  const prior =
    old?.request && old.nextTicket
      ? [{ nextTicket: old.nextTicket, request: old.request }]
      : [];
  const pending = [...prior, ...(s.decisionQueue ?? [])];
  const rank = (x: DecisionCard) =>
    x.request.timing === "blocker"
      ? 0
      : x.request.timing === "preference"
        ? 2
        : 1;
  for (const card of pending) {
    if (
      [card.nextTicket, ...card.request.together].every((id) =>
        answered.has(id),
      )
    )
      continue;
    try {
      requestIds({ ...s, brief: { ...s.brief, ...card } });
    } catch {
      continue;
    }
    if (!cards.some((x) => x.nextTicket === card.nextTicket)) cards.push(card);
  }
  let valid =
    !!incoming &&
    !(
      JSON.stringify(incoming.request) === JSON.stringify(old?.request) &&
      [incoming.nextTicket, ...incoming.request.together].every((id) =>
        answered.has(id),
      )
    );
  if (incoming)
    try {
      requestIds(s);
    } catch {
      valid = false;
    }
  if (incoming && valid) {
    const i = cards.findIndex((x) => x.nextTicket === incoming.nextTicket);
    if (i >= 0) cards[i] = incoming;
    else cards.push(incoming);
  }
  if (!pending.length && !incoming) return s;
  cards.sort((a, b) => rank(a) - rank(b));
  const { request: _request, nextTicket: _nextTicket, ...status } = s.brief;
  return { ...s, brief: { ...status, ...cards.shift() }, decisionQueue: cards };
}
