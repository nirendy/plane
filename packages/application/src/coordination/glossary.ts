import type { Session } from "@plane/domain/session";
import { priorGroups } from "@plane/domain/topics";
import { activeStep, type Work } from "./work";

const names = (group: string) =>
  group
    .split(" / ")
    .reverse()
    .map((name) => name.trim().toLowerCase().replace(/\s+/g, "-"))
    .filter(Boolean);

export function glossaryOf(s: Session, work?: Work) {
  const groups = priorGroups(s);
  const changes = new Set(groups.map((row) => row.until));
  const group = (at: string) =>
    names(groups.find((row) => at < row.until)?.group ?? s.group);
  const step = activeStep(s);
  const starts = new Set(
    (s.steps ?? []).flatMap((item) => item.visits.map((v) => v.at)),
  );
  for (const at of changes) starts.add(at);
  const timeline = [...starts].sort();
  const previous = new Map<string, string[]>();
  const links = work?.repositories ?? work?.links ?? [];
  const scopes = (at: string, end?: string) => {
    const current = at ? step(at) : null;
    if (changes.has(at)) previous.clear();
    const here = links.filter(
      (link) => link.at >= at && (!end || link.at < end),
    );
    const repos = new Set(here.flatMap((link) => names(link.project)));
    const selected = repos.size === 1 ? [...repos] : [];
    if (current && repos.size) previous.set(current, selected);
    return [
      ...new Set([
        ...(current ? (previous.get(current) ?? []) : selected),
        ...group(at),
      ]),
    ];
  };
  return {
    project: scopes("", timeline[0]),
    visits: timeline.map((since, i) => ({
      since,
      scopes: scopes(since, timeline[i + 1]),
    })),
  };
}

export function consulted(
  reads: { at: string; book: string }[],
  turns: string[],
  session?: Session,
) {
  const visits = session ? glossaryOf(session).visits.map((v) => v.since) : [];
  const starts = [
    ...turns.filter((at) => !visits.length || at < visits[0]),
    ...visits,
  ];
  const byTime = starts.map((since) => ({ since, books: new Set<string>() }));
  for (const { at, book } of reads) {
    const visit = byTime.findLast((v) => v.since <= at);
    visit?.books.add(book);
  }
  return byTime.map(({ since, books }) => ({ since, books: [...books] }));
}
