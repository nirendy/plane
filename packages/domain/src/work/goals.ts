import type {
  Goal,
  Route,
  Requirement,
  MapResult,
  Session,
  Topic,
  FlowAction,
} from "../session";

function text(v: string, required = false) {
  if (typeof v !== "string" || (required && !v.trim()))
    throw Error("Enter a non-empty label or answer.");
  return v.trim();
}
function goal(g: Goal): Goal {
  if (!Array.isArray(g.checks)) throw Error("Expected goal checks.");
  return {
    destination: text(g.destination, true),
    boundary: text(g.boundary),
    checks: g.checks.map((c) => ({
      label: text(c.label, true),
      evidence: text(c.evidence),
    })),
  };
}
function coverage(s: Session, entries: Requirement[]): Requirement[] {
  if (!Array.isArray(entries)) throw Error("Expected a checklist.");
  const seen = new Set<string>();
  return entries.map((c) => {
    if (c.topic !== null && !s.topics.some((t) => t.id === c.topic))
      throw Error("Coverage points to an unknown topic.");
    const row = {
      label: text(c.label, true),
      source: text(c.source),
      topic: c.topic,
    };
    const check = s.requirements?.find(
      (r) => r.label === row.label && r.source === row.source,
    )?.check;
    const key = JSON.stringify([row.label, row.source]);
    if (seen.has(key)) throw Error("Duplicate coverage item.");
    seen.add(key);
    return check ? { ...row, check } : row;
  });
}
function route(r: Route): Route {
  if (
    !["in", "unclear", "outside"].includes(r.scope) ||
    !["user", "agent", "none"].includes(r.owner)
  )
    throw Error("Unknown scope or owner.");
  return {
    scope: r.scope,
    owner: r.owner,
    revisit: text(r.revisit),
    reason: text(r.reason),
  };
}
export function inherited(s: Session, t: Topic): Route {
  if (Object.hasOwn(s.routes ?? {}, t.id)) return s.routes![t.id];
  let parent = t.parent;
  while (parent) {
    if (Object.hasOwn(s.routes ?? {}, parent))
      return {
        scope: s.routes![parent].scope,
        owner: "none",
        reason: "",
        revisit: "",
      };
    parent = s.topics.find((t) => t.id === parent)?.parent ?? null;
  }
  return { scope: "in", owner: "none", reason: "", revisit: "" };
}
export function withFlow(s: Session, a: FlowAction, at: string): Session {
  const next = { ...s, revision: s.revision + 1 };
  const record = (topic: string, msg: string) => [
    ...s.history,
    { at: at, who: "user" as const, topic, text: msg },
  ];
  if (a.type === "agreeMeasures") {
    if (s.agreedAt || !s.goal?.checks.length)
      throw Error("Save a draft with at least one check first.");
    if (s.goal.checks.some((c) => c.evidence))
      throw Error("Clear previous evidence before agreeing to a new baseline.");
    return {
      ...next,
      agreedAt: at,
      requirements: s.requirements ?? [],
      history: record("root", "Agreed on the goal, checks and coverage list."),
    };
  }
  if (a.type === "reviseMeasures") {
    if (!s.agreedAt || !s.goal) throw Error("No agreed measures to revise.");
    const snapshot = {
      goal: s.goal,
      requirements: s.requirements ?? [],
      agreedAt: s.agreedAt,
      endedAt: at,
    };
    return {
      ...next,
      agreedAt: undefined,
      measureHistory: [...(s.measureHistory ?? []), snapshot],
      goal: {
        ...s.goal,
        checks: s.goal.checks.map((c) => ({ ...c, evidence: "" })),
      },
      history: record(
        "root",
        "Archived the previous measures. New draft needs agreement.",
      ),
    };
  }
  if (a.type === "goal") {
    const g = goal(a.goal);
    if (!s.agreedAt && g.checks.some((c) => c.evidence))
      throw Error("Agree on measures before recording evidence.");
    const definition = (g: Goal) =>
      JSON.stringify([g.destination, g.boundary, g.checks.map((c) => c.label)]);
    if (s.agreedAt && definition(s.goal!) !== definition(g))
      throw Error("Revise measures before changing the goal or checks.");
    return {
      ...next,
      goal: g,
      history: record(
        "root",
        `Goal: ${g.destination}. ${g.checks.filter((c) => c.evidence).length}/${g.checks.length} checks with evidence.`,
      ),
    };
  }
  if (a.type === "coverage") {
    const rows = coverage(s, a.requirements);
    const baseline = (rs: Requirement[]) =>
      JSON.stringify(rs.map((r) => [r.label, r.source]));
    if (s.agreedAt && baseline(s.requirements ?? []) !== baseline(rows))
      throw Error("Revise measures before changing the coverage list.");
    return {
      ...next,
      requirements: rows,
      history: record(
        "root",
        `Source checklist: ${rows.filter((r) => r.topic).length} of ${rows.length} linked.`,
      ),
    };
  }
  const t = s.topics.find((t) => t.id === a.id);
  if (!t) throw Error("Unknown topic");
  if (a.type === "route") {
    const r = route(a.route);
    return {
      ...next,
      routes: { ...s.routes, [t.id]: r },
      history: record(
        t.id,
        `Scope: ${r.scope}. Owner: ${r.owner}. ${r.reason}`,
      ),
    };
  }
  const r = {
    ...inherited(s, t),
    attention: undefined,
    revisit: a.type === "later" ? text(a.revisit) : "",
  };
  const state =
    a.type === "later" ? "parked" : a.type === "resume" ? "open" : "resolved";
  const message =
    a.type === "answer"
      ? `Answer: ${text(a.text, true)}`
      : a.type === "later"
        ? `Revisit: ${r.revisit || "later"}`
        : "Resumed here";
  return {
    ...next,
    focus:
      a.type === "resume"
        ? t.id
        : a.type === "later" && s.focus === t.id
          ? (t.parent ?? s.focus)
          : s.focus,
    routes: { ...s.routes, [t.id]: r },
    topics: s.topics.map((v): Topic => (v === t ? { ...v, state } : v)),
    history: record(t.id, message),
  };
}

export function requestIds(s: Session) {
  const b = s.brief,
    r = b?.request;
  if (
    !b?.nextTicket ||
    !r ||
    !Array.isArray(r.together) ||
    r.together.length > 3
  )
    throw Error("Missing or invalid in-scope guided request.");
  const ids = [b.nextTicket, ...r.together];
  if (
    new Set(ids).size !== ids.length ||
    !ids.every((id) => {
      const t = s.topics.find((x) => x.id === id),
        route = s.routes?.[id];
      return (
        t &&
        t !== s.topics[0] &&
        t.state === "open" &&
        t.stance !== "rejected" &&
        route?.owner === "user" &&
        route.scope === "in"
      );
    })
  )
    throw Error("Group only distinct open in-scope user tickets.");
  return ids;
}

export function withSuggestions(s: Session, result: MapResult): Session {
  if (result.goal && !s.goal && !s.agreedAt) {
    const g = goal(result.goal);
    if (g.checks.some((c) => c.evidence))
      throw Error("Only the user may record goal evidence.");
    s = { ...s, goal: g };
  }
  if (result.requirements && !s.requirements && !s.agreedAt)
    s = { ...s, requirements: coverage(s, result.requirements) };
  if (result.routes) {
    if (!Array.isArray(result.routes)) throw Error("Invalid routes.");
    const routes = { ...s.routes };
    for (const r of result.routes) {
      if (!s.topics.some((t) => t.id === r.id))
        throw Error("Unknown route topic.");
      if (!Object.hasOwn(routes, r.id)) routes[r.id] = route(r);
    }
    s = { ...s, routes };
  }
  if (result.brief) {
    const r = result.brief.request;
    if (
      r?.timing !== undefined &&
      !["preference", "checkpoint", "blocker"].includes(r.timing)
    )
      throw Error("Invalid request timing.");
    const independent = r?.independentTopics;
    if (
      independent !== undefined &&
      (r?.timing !== "blocker" ||
        !Array.isArray(independent) ||
        independent.some(
          (id) =>
            !s.topics.some(
              (t) =>
                t.id === id && t.state === "open" && t.stance !== "rejected",
            ) ||
            s.routes?.[id]?.owner !== "agent" ||
            s.routes[id].scope !== "in",
        ))
    )
      throw Error(
        "Only known in-scope agent topics may be independent of a conversation blocker.",
      );
    const phase = text(result.brief.phase);
    const nextTicket = text(result.brief.nextTicket ?? "");
    if (nextTicket && !s.topics.some((t) => t.id === nextTicket))
      throw Error("Unknown next ticket.");
    if (phase && !s.topics.some((t) => t.id === phase))
      throw Error("Unknown current phase.");
    s = {
      ...s,
      brief: {
        ...(nextTicket ? { nextTicket } : {}),
        ...(r
          ? {
              request: {
                ...(independent
                  ? { independentTopics: [...new Set(independent)] }
                  : {}),
                timing: r.timing ?? "checkpoint",
                question: text(r.question, true),
                why: text(r.why, true),
                together: r.together,
                effort: r.effort === true,
              },
            }
          : {}),
        phase,
        status: text(result.brief.status, true),
        next: text(result.brief.next),
      },
    };
  }
  if (result.brief?.request) requestIds(s);
  if (result.decisions) {
    const decisions = { ...s.decisions };
    for (const d of result.decisions) {
      if (
        !s.topics.some((t) => t.id === d.id) ||
        !Array.isArray(d.options) ||
        d.options.length < 2 ||
        d.options.length > 3 ||
        !Number.isInteger(d.recommended) ||
        !d.options[d.recommended]
      )
        throw Error("Invalid ticket options.");
      const options = d.options.map((o) => ({
        label: text(o.label, true),
        tradeoff: text(o.tradeoff, true),
      }));
      decisions[d.id] = { id: d.id, options, recommended: d.recommended };
    }
    s = { ...s, decisions };
  }
  return s;
}
