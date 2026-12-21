import type {
  Action,
  Session as StoredSession,
  Topic,
  Signal,
  Control,
  MapResult,
  Checkpoint,
  Disposition,
  WorkItem,
} from "@plane/domain/session";
export type {
  Action,
  Topic,
  Signal,
  Goal,
  Requirement,
  Route,
} from "@plane/domain/session";
export type Session = StoredSession & { recentTopics?: string[] };
export type Activity = {
  id: string;
  title: string;
  parent: string | null;
  status: string;
  link?: string;
  kind?: string;
};
export type State = {
  sessions: Session[];
  threads: { id: string; title: string }[];
  warning: string;
  activity?: Activity[] | null;
};
export type Change = { sessionId?: string; revision?: number; action: Action };
export type Publish = {
  threadId: string;
  revision: number;
  target: string;
  result: MapResult;
  followUp?: WorkItem;
  finishToken?: string;
  queue?: WorkItem[];
  workReview?: Disposition[];
  receiptHistory?: number[];
  recoveredReply?: string;
  ack?: string[];
  checkpoint?: Checkpoint;
};
export type Transcript = {
  turns: { id: string; role: "user" | "assistant"; at: string; text: string }[];
  before: string | null;
};
export type Context = Pick<
  Session,
  | "revision"
  | "busy"
  | "error"
  | "followUp"
  | "pendingWork"
  | "interruptedWork"
  | "workReview"
  | "involvement"
> & {
  goal: string;
  phase: string;
  status: string;
  next?: string;
  focus: string;
  topic?: Topic;
  mode: Control["mode"];
  checkpoint?: Control["checkpoint"];
  signals: Signal[];
  owners: Control["owners"];
  boundary?: string;
  blocker?: string;
  separateDecision?: string;
  answer?: string;
  answerTopic?: string;
  history?: Session["history"];
  before?: number | null;
  changes?: {
    revision: number;
    topics: string[];
    at: string;
    text: string;
    who: string;
  }[];
  more?: boolean;
  reset?: boolean;
};
function object(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected an object.");
}
function strings(value: unknown, ...fields: string[]) {
  object(value);
  for (const key of fields)
    if (typeof value[key] !== "string") throw Error(`Expected ${key}.`);
}
function revision(value: unknown) {
  if (!Number.isSafeInteger(value)) throw Error("Expected revision.");
}
function list(value: unknown, check: (item: unknown) => void) {
  if (!Array.isArray(value)) throw Error("Expected a list.");
  value.forEach(check);
}
function text(value: unknown) {
  if (typeof value !== "string") throw Error("Expected text.");
}
function message(item: unknown) {
  strings(item, "id", "text");
}
function goal(value: unknown) {
  object(value);
  strings(value, "destination", "boundary");
  list(value.checks, (x) => strings(x, "label", "evidence"));
}
function requirement(x: unknown) {
  object(x);
  strings(x, "label", "source");
  if (x.topic !== null) text(x.topic);
}
function choice(value: unknown, ...allowed: string[]) {
  if (typeof value !== "string" || !allowed.includes(value))
    throw Error(`Expected ${allowed.join(" or ")}.`);
}
function route(x: unknown) {
  object(x);
  choice(x.scope, "in", "outside", "unclear");
  choice(x.owner, "agent", "user", "none");
  strings(x, "scope", "owner", "revisit", "reason");
}
function fields(x: Record<string, unknown>) {
  if (x.kind !== undefined)
    choice(x.kind, "action", "term", "idea", "question");
  if (x.state !== undefined) choice(x.state, "open", "resolved", "parked");
  if (x.stance !== undefined)
    choice(x.stance, "confirmed", "proposed", "rejected");
  if (x.importance !== undefined) choice(x.importance, "high", "low", "normal");
  for (const [key, value] of Object.entries(x))
    if (key !== "parent" || value !== null) text(value);
}
function topic(x: unknown) {
  object(x);
  strings(
    x,
    "id",
    "question",
    "summary",
    "kind",
    "state",
    "stance",
    "next",
    "source",
    "importance",
  );
  if (x.parent !== null) text(x.parent);
  fields(x);
}
function validateChange(input: unknown): asserts input is Change {
  object(input);
  const a = input.action;
  object(a);
  if (a.type !== "create") {
    strings(input, "sessionId");
    revision(input.revision);
  }
  switch (a.type) {
    case "create":
      strings(a, "title", "group");
      if (a.threadId != null) text(a.threadId);
      break;
    case "group":
      strings(a, "group");
      break;
    case "edit":
      strings(a, "id");
      object(a.patch);
      fields(a.patch);
      break;
    case "ask":
    case "steer":
    case "answer":
      message(a);
      break;
    case "reply":
      message(a);
      if (a.related !== undefined) list(a.related, message);
      break;
    case "focus":
    case "pause":
    case "resume":
      strings(a, "id");
      break;
    case "later":
      strings(a, "id", "revisit");
      break;
    case "add":
      strings(a, "parent", "question");
      break;
    case "owners":
      strings(a, "id");
      list(a.threads, text);
      break;
    case "involvement":
      choice(a.value, "hands-on", "checkpoints", "blockers");
      break;
    case "guided":
      strings(a, "text");
      if (
        (a.success !== undefined && typeof a.success !== "boolean") ||
        (a.effort !== undefined && typeof a.effort !== "number")
      )
        throw Error("Invalid trial.");
      break;
    case "goal":
      goal(a.goal);
      break;
    case "coverage":
      list(a.requirements, requirement);
      break;
    case "route":
      strings(a, "id");
      route(a.route);
      break;
    case "cancelFollowUp":
    case "undo":
    case "resumeSession":
    case "agreeMeasures":
    case "reviseMeasures":
      break;
    default:
      throw Error("Unsupported user action");
  }
}
export function changeRequest(input: unknown) {
  validateChange(input);
  return input;
}
function validatePublish(input: unknown): asserts input is Publish {
  object(input);
  strings(input, "threadId", "target");
  revision(input.revision);
  const r = input.result;
  object(r);
  strings(r, "answer");
  list(r.topics, topic);
  if (r.goal !== undefined) goal(r.goal);
  if (r.requirements !== undefined) list(r.requirements, requirement);
  if (r.routes !== undefined)
    list(r.routes, (x) => {
      strings(x, "id");
      route(x);
    });
  if (r.brief !== undefined) {
    object(r.brief);
    strings(r.brief, "phase", "status", "next");
    if (r.brief.nextTicket !== undefined) text(r.brief.nextTicket);
    const q = r.brief.request;
    if (q !== undefined) {
      object(q);
      strings(q, "question", "why");
      if (q.timing !== undefined)
        choice(q.timing, "preference", "checkpoint", "blocker");
      if (q.effort !== undefined && typeof q.effort !== "boolean")
        throw Error("Expected effort flag.");
      list(q.together, text);
      if (q.independentTopics !== undefined) list(q.independentTopics, text);
    }
  }
  if (r.decisions !== undefined)
    list(r.decisions, (x) => {
      object(x);
      strings(x, "id");
      list(x.options, (o) => strings(o, "label", "tradeoff"));
      if (!Number.isInteger(x.recommended))
        throw Error("Invalid recommendation.");
    });
  if (input.ack !== undefined) list(input.ack, text);
  if (input.checkpoint !== undefined)
    strings(input.checkpoint, "done", "gaps", "next");
  const work = (x: unknown) => strings(x, "topic", "task");
  if (input.followUp !== undefined) work(input.followUp);
  if (input.queue !== undefined) list(input.queue, work);
  if (input.workReview !== undefined)
    list(input.workReview, (x) => {
      object(x);
      strings(x, "topic", "state", "reason");
      choice(x.state, "verified", "waiting", "blocked");
    });
  if (input.receiptHistory !== undefined) list(input.receiptHistory, revision);
  for (const key of ["finishToken", "recoveredReply"])
    if (input[key] !== undefined) text(input[key]);
}
export function publishRequest(input: unknown) {
  validatePublish(input);
  return input;
}

export function savedRevision(value: unknown) {
  object(value);
  revision(value.revision);
  if (typeof value.revision !== "number" || !Array.isArray(value.topics))
    throw Error("Invalid published session.");
  return {
    revision: value.revision,
    topics: value.topics.length,
    followUp: Boolean(value.followUp),
  };
}
export function continuationBrief(value: unknown) {
  object(value);
  if (value.stop || !value.task) return null;
  const {
    threadId,
    topic,
    task,
    revision: version,
    phase,
    boundary,
    review,
    queued,
  } = value;
  revision(version);
  if (
    typeof threadId !== "string" ||
    typeof topic !== "string" ||
    typeof task !== "string" ||
    typeof version !== "number"
  )
    throw Error("Invalid continuation.");
  if (phase !== undefined) text(phase);
  if (boundary !== undefined) text(boundary);
  if (review !== undefined) list(review, text);
  if (queued !== undefined) revision(queued);
  return {
    threadId,
    revision: version,
    topic,
    task,
    phase,
    boundary,
    review,
    queued,
  };
}
export function responseError(value: unknown) {
  object(value);
  if (typeof value.error !== "string") throw Error("Invalid error response.");
  return value.error;
}
