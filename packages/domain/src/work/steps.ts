import type { Session, Step } from "../session";

export function withSteps(s: Session, found: Step[]): Session {
  const steps = found.reduce(placed, s.steps ?? []);
  const topics = new Set(s.topics.map((t) => t.id));
  return {
    ...s,
    revision: s.revision + 1,
    steps: steps.map((step) => ({
      ...step,
      topics: step.topics.filter((id) => topics.has(id)),
    })),
  };
}

function placed(steps: Step[], step: Step): Step[] {
  const old = steps.find(({ id }) => id === step.id);
  const others = steps.map((other) => ({
    ...other,
    topics: other.topics.filter((id) => !step.topics.includes(id)),
  }));
  const next = {
    ...step,
    from: step.role === "side" ? startOf(steps, step) : null,
    topics: [...new Set([...(old?.topics ?? []), ...step.topics])],
    visits: inOrder([...(old?.visits ?? []), ...step.visits]),
  };
  return old
    ? others.map((other) => (other.id === step.id ? next : other))
    : [...others, next];
}

function startOf(steps: Step[], step: Step) {
  const main = steps.filter((s) => s.role === "main" && s.id !== step.id);
  const named = main.find(({ id }) => id === step.from);
  return (named ?? main.at(-1))?.id ?? null;
}

const inOrder = (visits: Step["visits"]) =>
  [...new Map(visits.map((v) => [v.at, v])).values()].sort((a, b) =>
    a.at.localeCompare(b.at),
  );
