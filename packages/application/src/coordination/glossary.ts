import type { Session } from "@plane/domain/session";
import { activeStep, type Work } from "./work";

const projectMark = "[project] ";
const names = (group: string) =>
  group
    .split(" / ")
    .reverse()
    .map((name) => name.trim().toLowerCase().replace(/\s+/g, "-"))
    .filter(Boolean);

export function glossaryOf(s: Session, work?: Work) {
  const assignments = s.history.filter(
    (entry) => entry.who === "agent" && entry.text.startsWith(projectMark),
  );
  const assigned = (at: string) =>
    assignments.findLast((entry) => entry.at <= at) ?? assignments[0];
  const group = (at: string) =>
    names(assigned(at)?.text.slice(projectMark.length) ?? s.group);
  const step = activeStep(s);
  const starts = new Set(
    (s.steps ?? []).flatMap((item) => item.visits.map((v) => v.at)),
  );
  for (const change of assignments.slice(1)) starts.add(change.at);
  const timeline = [...starts].sort();
  const previous = new Map<string, string[]>();
  const links = work?.repositories ?? work?.links ?? [];
  const scopes = (at: string, end?: string) => {
    const current = at ? step(at) : null;
    if (assignments.slice(1).some((change) => change.at === at))
      previous.clear();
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
