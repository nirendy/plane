import type { Session } from "@plane/domain/session";
import type { ChatLink } from "./connections";

export type Link = {
  kind: "pr" | "issue";
  project: string;
  label: string;
  ready?: boolean;
  title: string;
  url: string | null;
  state: "open" | "merged" | "closed" | "unknown";
};
export type Use = {
  kind: "workflow" | "skill" | "pattern" | "tenet" | "subagent";
  name: string;
  how: "used" | "read";
  file: string | null;
  url: string | null;
  thread: string | null;
};
type At<T> = T & { at: string };
export type Work = {
  title: string;
  links: At<Link>[];
  repositories?: At<Pick<Link, "project">>[];
  uses: At<Use>[];
  chats: ChatLink[];
};
export function reconcilePulls(chats: { session: Session; work: Work }[]) {
  const key = (url: string) => url.replace(/\/$/, "");
  const evidence = new Map<string, Pick<Link, "state" | "ready">>();
  for (const { work } of chats)
    for (const { kind, url, state, ready } of work.links) {
      if (kind !== "pr" || !url) continue;
      const id = key(url);
      const old = evidence.get(id);
      const states = [old?.state, state];
      evidence.set(id, {
        state: states.includes("merged")
          ? "merged"
          : states.includes("closed")
            ? "closed"
            : states.includes("open")
              ? "open"
              : "unknown",
        ready: old?.ready === false ? false : (ready ?? old?.ready),
      });
    }
  return chats.map(({ session, work }) => ({
    session,
    work: {
      ...work,
      links: work.links.map((link) =>
        link.kind === "pr" && link.url
          ? { ...link, url: key(link.url), ...evidence.get(key(link.url)) }
          : link,
      ),
    },
  }));
}

export function stepsView(s: Session, { links, uses }: Work) {
  const steps = (s.steps ?? []).toSorted(
    (a, b) =>
      (a.visits[0]?.message ?? Infinity) - (b.visits[0]?.message ?? Infinity) ||
      Number(a.role !== "main") - Number(b.role !== "main"),
  );
  const active = activeStep(s);
  const last = active("9") ?? steps.find((x) => x.state === "open")?.id;
  const topics = new Set(steps.flatMap((x) => x.topics));
  const opened = s.topics
    .filter((t) => t.parent && !topics.has(t.id))
    .map((t) => ({
      id: t.id,
      at: s.history.find((h) => h.topic === t.id)?.at ?? "",
    }));
  return steps.map(({ visits, ...step }) => {
    const here = ({ at }: { at: string }) => active(at) === step.id;
    const hereTopics = [
      ...step.topics,
      ...opened.filter(here).map((t) => t.id),
    ];
    const missing = s.requirements?.find(
      (r) =>
        r.topic &&
        hereTopics.includes(r.topic) &&
        s.topics.some((t) => t.id === r.topic && t.state === "open") &&
        (r.check?.state === "partly" || r.check?.state === "missing"),
    );
    return {
      ...step,
      ...(missing && step.state === "done"
        ? { state: "open" as const, note: missing.check!.note }
        : {}),
      now: step.state === "open" && step.id === last,
      since: visits[0]?.at ?? s.history.at(-1)?.at ?? "",
      message: visits[0]?.message ?? null,
      topics: hereTopics,
      links: links.filter(here).map(untimed),
      uses: strongest(uses.filter(here)).map(untimed),
    };
  });
}

function untimed<T extends { at: string }>(item: T) {
  const rest: Omit<T, "at"> & { at?: string } = { ...item };
  delete rest.at;
  return rest;
}

export function activeStep(s: Session) {
  const turns = (s.steps ?? [])
    .flatMap(({ id, role, visits }) =>
      visits.map(({ at }) => ({ id, at, main: role === "main" })),
    )
    .sort(
      (a, b) => a.at.localeCompare(b.at) || Number(a.main) - Number(b.main),
    );
  return (at: string) =>
    (turns.findLast((turn) => turn.at <= at) ?? turns[0])?.id ?? null;
}

function strongest(uses: At<Use>[]) {
  const kept = new Map<string, At<Use>>();
  for (const use of uses) {
    const key = [use.kind, use.name, use.thread].join("\n");
    if (kept.get(key)?.how !== "used") kept.set(key, use);
  }
  return [...kept.values()];
}

export const projectOf = (s: Pick<Session, "group">) => s.group.split(" / ")[0];

export const projectsOf = (s: Session, { links }: Work) =>
  [...new Set([projectOf(s), ...links.map((l) => l.project)])].filter(Boolean);
