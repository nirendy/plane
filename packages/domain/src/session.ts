import type { DecisionHistory } from "./work/decision-history";

export type Topic = {
  id: string;
  parent: string | null;
  question: string;
  summary: string;
  kind: "question" | "idea" | "term" | "action";
  state: "open" | "parked" | "resolved";
  stance: "proposed" | "confirmed" | "rejected";
  next: string;
  source: string;
  importance: "normal" | "high" | "low";
};
export type TradeoffLevel = "low" | "medium" | "high";
export type Attention = {
  level: "now" | "later" | "agent";
  priority: Topic["importance"];
  raised?: string;
  reply?: string;
  judgment?: { level: "essential" | "helpful" | "low"; reason: string };
  blocked: string;
  delay: string;
  recommendation: string;
  fallback: string;
  alternative: string;
  tradeoffs: {
    axis: string;
    tenet?: string;
    recommended: string;
    alternative: string;
    levels?: { recommended: TradeoffLevel; alternative: TradeoffLevel };
  }[];
  tenets: {
    id: string;
    stance: "supports" | "conflicts";
    reason: string;
    source: string;
    statement?: string;
  }[];
  answers?: string[];
  links?: { label: string; url: string }[];
  gap?: string;
};
export type Route = {
  attention?: Attention;
  scope: "in" | "unclear" | "outside";
  owner: "user" | "agent" | "none";
  revisit: string;
  reason: string;
  asked?: string;
};
export type Goal = {
  destination: string;
  boundary: string;
  checks: { label: string; evidence: string }[];
};
export const checkStates = ["works", "partly", "missing", "dropped"] as const;
export type Requirement = {
  label: string;
  source: string;
  topic: string | null;
  check?: { state: (typeof checkStates)[number]; note: string };
};
export type Step = {
  id: string;
  label: string;
  note: string;
  role: "main" | "side" | "other";
  from: string | null;
  state: "done" | "open";
  visits: { message: number; at: string }[];
  topics: string[];
};
export type FlowAction =
  | { type: "agreeMeasures" }
  | { type: "reviseMeasures" }
  | { type: "goal"; goal: Goal }
  | { type: "coverage"; requirements: Requirement[] }
  | { type: "route"; id: string; route: Route }
  | { type: "later"; id: string; revisit: string }
  | { type: "resume"; id: string }
  | { type: "answer"; id: string; text: string };
type Involvement = "hands-on" | "checkpoints" | "blockers";
type RequestCard = {
  independentTopics?: string[];
  timing?: "preference" | "checkpoint" | "blocker";
  question: string;
  why: string;
  together: string[];
  effort?: boolean;
};
export type DecisionCard = { nextTicket: string; request: RequestCard };
type Brief = {
  request?: RequestCard;
  nextTicket?: string;
  phase: string;
  status: string;
  next: string;
};
type Decision = {
  id: string;
  options: { label: string; tradeoff: string }[];
  recommended: number;
};
export type Session = {
  followUp?: FollowUp;
  pendingWork?: WorkItem[];
  interruptedWork?: WorkItem[];
  workReview?: Disposition[];
  decisionQueue?: DecisionCard[];
  decisionHistory?: DecisionHistory[];
  answeredTickets?: string[];
  control?: Control;
  involvement?: Involvement;
  trials?: {
    at: string;
    question: string;
    success: boolean;
    effort: number;
    topics: string[];
  }[];
  brief?: Brief;
  decisions?: Record<string, Decision>;
  delivery?: {
    recipient?: string;
    id: string;
    text: string;
    status: "sending" | "received" | "failed";
    guided?: boolean;
    manual?: boolean;
    response?: string;
    related?: { id: string; text: string }[];
  };
  agreedAt?: string;
  measureHistory?: {
    goal: Goal;
    requirements: Requirement[];
    agreedAt: string;
    endedAt: string;
  }[];

  goal?: Goal;
  requirements?: Requirement[];
  routes?: Record<string, Route>;
  steps?: Step[];

  id: string;
  title: string;
  group: string;
  priorGroups?: { until: string; group: string }[];
  threadId: string | null;
  revision: number;
  focus: string;
  topics: Topic[];
  history: { at: string; who: "user" | "agent"; topic: string; text: string }[];
  busy: boolean;
  error: string;
};
export type Action =
  | { type: "cancelFollowUp" }
  | { type: "steer"; id: string; text: string }
  | { type: "pause"; id: string }
  | { type: "resumeSession" }
  | { type: "owners"; id: string; threads: string[] }
  | { type: "involvement"; value: Involvement }
  | FlowAction
  | { type: "guided"; text: string; success?: boolean; effort?: number }
  | {
      type: "reply";
      id: string;
      text: string;
      related?: { id: string; text: string }[];
    }
  | { type: "create"; title: string; group: string; threadId?: string }
  | { type: "group"; group: string }
  | { type: "focus"; id: string }
  | { type: "edit"; id: string; patch: Partial<Omit<Topic, "id">> }
  | { type: "ask"; id: string; text: string }
  | { type: "add"; parent: string; question: string }
  | { type: "undo" };

export type MapResult = {
  brief?: Brief;
  decisions?: Decision[];

  answer: string;
  topics: Topic[];

  goal?: Goal;
  requirements?: Requirement[];
  routes?: Array<Route & { id: string }>;
};

export type Signal = {
  id: string;
  topic: string;
  text: string;
  at: string;
  kind: "steer" | "pause" | "change";
  answerIndex?: number;
  recipient?: string;
  status: "sending" | "queued" | "failed" | "acknowledged";
  note?: string;
};
export type Checkpoint = { done: string; gaps: string; next: string };
export type Control = {
  mode: "open" | "pausing" | "paused";
  signals: Signal[];
  checkpoint?: Checkpoint & {
    at: string;
    children?:
      | { id: string; parent: string | null; title: string; status: string }[]
      | null;
  };
  owners: Record<string, string[]>;
};

export type FollowUp = {
  token: string;
  topic: string;
  task: string;
  status: "ready" | "sending" | "sent" | "held";
  note: string;
};

export type WorkItem = Pick<FollowUp, "topic" | "task">;
export type Disposition = {
  topic: string;
  state: "verified" | "waiting" | "blocked";
  reason: string;
};
