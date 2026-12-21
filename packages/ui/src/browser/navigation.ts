import type { Session, Route, Topic } from "@plane/protocol";
const LARGE = 16;
const PLAN_RE = /^\s*plan\s*:/i;
const PHASE_RE =
  /^\s*phase\s+(\d+|[ivx]+|one|two|three|four|five|six|seven|eight|nine)\b/i;
const WORDNUM: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};
const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10 };
function phaseNum(w: string) {
  w = w.toLowerCase();
  if (/^\d+$/.test(w)) return +w;
  if (w in WORDNUM) return WORDNUM[w];
  let n = 0;
  for (let i = 0; i < w.length; i++) {
    const a = ROMAN[w[i]],
      b = ROMAN[w[i + 1]] || 0;
    n += a < b ? -a : a;
  }
  return n;
}
function receipt(s: Session, id: string) {
  const d = s.delivery;
  if (d?.id === id) return d;
  const item = d?.related?.find((x) => x.id === id);
  return item && d ? { ...d, ...item } : null;
}
function tree(s: Session) {
  const ts = s.topics,
    root = ts[0],
    by = new Map(ts.map((t: Topic) => [t.id, t]));
  const par = new Map<string, string>(),
    kids = new Map<string, Topic[]>(ts.map((t: Topic) => [t.id, []]));
  for (const t of ts.slice(1))
    par.set(
      t.id,
      t.parent && by.has(t.parent) && t.parent !== t.id ? t.parent : root.id,
    );

  for (const t of ts.slice(1)) kids.get(par.get(t.id)!)!.push(t);
  const seen = new Set(),
    st = [root.id];
  while (st.length) {
    const id = st.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const k of kids.get(id)!) st.push(k.id);
  }
  for (const t of ts.slice(1))
    if (!seen.has(t.id)) {
      const old = kids.get(par.get(t.id)!)!;
      old.splice(old.indexOf(t), 1);
      par.set(t.id, root.id);
      kids.get(root.id)!.push(t);
    }

  const plans = ts.filter(
    (t: Topic) => PLAN_RE.test(t.question) && t.stance !== "rejected",
  );
  const plan: Topic | null =
    plans.find((t: Topic) => t.kind === "action") || plans[0] || null;
  const phase = new Map<string, { n: number; label: string }>();
  if (plan)
    for (const k of kids.get(plan.id)!) {
      const m = k.question.match(PHASE_RE);
      if (m) {
        const n = phaseNum(m[1]);
        phase.set(k.id, { n, label: "Phase " + (n || m[1]) });
      }
    }
  const planPath = new Set();
  for (let x: string | undefined = plan?.id; x; x = par.get(x)) planPath.add(x);
  return {
    root,
    by,
    par,
    kids,
    plan,
    phase,
    planPath,
    large: ts.length >= LARGE,
  };
}
export type Tree = ReturnType<typeof tree>;
function ancestors(id: string, tr: Tree) {
  const out: string[] = [];
  let x = tr.par.get(id);
  while (x) {
    out.unshift(x);
    x = tr.par.get(x);
  }
  return out;
}
function phasesOf(tr: Tree) {
  if (!tr.plan) return [];
  return tr.kids
    .get(tr.plan.id)!
    .filter((k) => tr.phase.has(k.id))
    .sort(
      (a, b) => (tr.phase.get(a.id)!.n || 0) - (tr.phase.get(b.id)!.n || 0),
    );
}
function routeOf(s: Session, id: string, tr: Tree): Route & { set: boolean } {
  const rs = s.routes || {},
    own = rs[id];
  if (own)
    return {
      scope: own.scope || "in",
      owner: own.owner || "none",
      reason: own.reason || "",
      revisit: own.revisit || "",
      set: true,
    };
  let scope: Route["scope"] = "in";
  for (let x = tr.par.get(id); x; x = tr.par.get(x))
    if (rs[x]) {
      scope = rs[x].scope || "in";
      break;
    }
  return { scope, owner: "none", reason: "", revisit: "", set: false };
}
const goalOf = (s: Session) => {
  const g = s.goal;
  return g && (g.destination?.trim() || g.boundary?.trim() || g.checks?.length)
    ? g
    : null;
};

function evidence(s: Session) {
  const cs = s.goal?.checks || [];
  return {
    met: cs.filter((c) => String(c.evidence || "").trim()).length,
    total: cs.length,
  };
}

function cover(s: Session) {
  const rs = s.requirements || [],
    ids = new Set(s.topics.map((t: Topic) => t.id));
  const linked = rs.filter((r) => r.topic && ids.has(r.topic)).length;
  return { linked, total: rs.length, gaps: rs.length - linked };
}
const BUCKETS = [
  [
    "you",
    "Needs you",
    "Decisions waiting on you. Choices only draft a reply; you send it.",
  ],
  ["agent", "Agent work", "Assignment alone does not schedule work."],
  [
    "answered",
    "Answered · still open",
    "No new reply needed. Answers are not approvals.",
  ],
  ["ready", "Ready next", "In scope and open, with no owner yet."],
  ["unclear", "Unclear scope", "Decide whether these belong to this goal."],
  ["later", "Later", "Parked, with the condition for coming back."],
  [
    "outside",
    "Outside this goal",
    "Kept, not rejected. Promising ideas first.",
  ],
];
function answered(s: Session, id: string) {
  if (s.brief?.nextTicket === id || s.brief?.request?.together?.includes(id))
    return false;
  const latest = receipt(s, id);
  return latest
    ? latest.status === "received"
    : !!s.answeredTickets?.includes(id);
}
function bucketOf(s: Session, t: Topic, tr: Tree) {
  if (t === tr.root || t.stance === "rejected" || t.state === "resolved")
    return null;
  const r = routeOf(s, t.id, tr);
  if (r.scope === "outside") return "outside";
  if (t.state === "parked") return "later";
  if (r.scope === "unclear") return "unclear";
  if (r.owner === "user" && answered(s, t.id)) return "answered";
  return r.owner === "user" ? "you" : r.owner === "agent" ? "agent" : "ready";
}
function moves(s: Session, tr: Tree) {
  const out: Record<string, Topic[]> = Object.fromEntries(
    BUCKETS.map((b) => [b[0], []]),
  );
  const order = layoutOrderAll(tr),
    rank = new Map(order.map((id, i) => [id, i]));
  const imp = { high: 0, normal: 1, low: 2 };
  for (const t of s.topics) {
    const b = bucketOf(s, t, tr);
    if (b) out[b].push(t);
  }
  for (const [k, list] of Object.entries(out))
    list.sort(
      (a, b) =>
        (k === "you"
          ? Number(b.id === s.brief?.nextTicket) -
            Number(a.id === s.brief?.nextTicket)
          : 0) ||
        (k === "outside"
          ? (a.kind === "idea" ? 0 : 1) - (b.kind === "idea" ? 0 : 1)
          : 0) ||
        Number(b.id === s.focus) - Number(a.id === s.focus) ||
        imp[a.importance] - imp[b.importance] ||
        rank.get(a.id)! - rank.get(b.id)!,
    );
  return out;
}

function layoutOrderAll(tr: Tree) {
  const out: string[] = [];
  const w = (t: Topic) => {
    out.push(t.id);
    for (const k of tr.kids.get(t.id)!) w(k);
  };
  w(tr.root);
  return out;
}
const ctl = (s: Session) => ({
  mode: s.control?.mode || "open",
  signals: s.control?.signals || [],
  checkpoint: s.control?.checkpoint || null,
  owners: s.control?.owners || {},
});
function ownersOf(s: Session, id: string, tr: Tree) {
  const o = ctl(s).owners;
  for (let x: string | undefined = id; x; x = tr.par.get(x))
    if (o[x]?.length) return { threads: o[x], from: x, set: x === id };
  return { threads: s.threadId ? [s.threadId] : [], from: null, set: false };
}

export {
  tree,
  receipt,
  ancestors,
  phasesOf,
  routeOf,
  goalOf,
  evidence,
  cover,
  BUCKETS,
  answered,
  moves,
  layoutOrderAll,
  ctl,
  ownersOf,
};
