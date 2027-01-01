import { patchYaml } from "./patch-yaml";

type Ruling = "accept" | "reject";
type Reason = {
  kind: "reason";
  record: string;
  statement?: string;
  priority?: number;
  confidence?: number;
  ruling?: Ruling;
};
type Term = {
  kind: "term";
  term: string;
  definition?: string;
  avoid?: string[];
  ruling?: Ruling | "remove";
};
type Request = { kind: "request"; term: string; definition?: string };
export type Edit = { source: string; revision: string } & (
  | Reason
  | Term
  | Request
);

type Fields = Record<string, unknown>;
class Invalid extends Error {}

function check(
  ok: unknown,
  message = "This record cannot be edited safely.",
): asserts ok {
  if (!ok) throw new Invalid(message);
}

function text(value: unknown, max: number): asserts value is string {
  check(
    typeof value === "string" &&
      value.length &&
      value.length <= max &&
      value.trim() === value &&
      !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value),
    "Use nonempty text within the length limit, without control characters.",
  );
}

export const termKey = (word: string) =>
  word.toLowerCase().replace(/[^a-z0-9]/g, "");

const normalized = (s: string) =>
  s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const record = (v: unknown): v is Fields =>
  typeof v === "object" && !!v && !Array.isArray(v);

function validate(action: Edit) {
  check(record(action) && Object.getPrototypeOf(action) === Object.prototype);
  const { kind, source, revision } = action;
  check(kind === "reason" || kind === "term" || kind === "request");
  const keys = [
    "source",
    "revision",
    "kind",
    ...(kind === "reason"
      ? ["record", "statement", "priority", "confidence", "ruling"]
      : kind === "term"
        ? ["term", "definition", "avoid", "ruling"]
        : ["term", "definition"]),
  ];
  for (const key of Reflect.ownKeys(action)) {
    const property = Object.getOwnPropertyDescriptor(action, key);
    check(
      typeof key === "string" &&
        keys.includes(key) &&
        property?.enumerable &&
        property.value !== undefined,
      "Invalid edit fields.",
    );
  }
  text(source, 1024);
  check(
    /^[\w-]+(?:\/[\w-]+)*\.(?:yaml|md)$/.test(source) &&
      typeof revision === "string" &&
      /^sha256:[a-f\d]{64}$/.test(revision),
  );
  if (kind !== "request" && action.ruling !== undefined) {
    check(
      action.ruling === "accept" ||
        action.ruling === "reject" ||
        (kind === "term" && action.ruling === "remove"),
    );
    check(
      Object.keys(action).length === 5,
      "Save changes separately before you confirm this ruling.",
    );
  }
  if (kind === "reason") {
    text(action.record, 1280);
    check(action.record.startsWith(source + "#"));
    if (action.statement !== undefined) text(action.statement, 4000);
    for (const value of [action.priority, action.confidence])
      if (value !== undefined)
        check(
          Number.isInteger(value) && value >= 1 && value <= 5,
          "Choose a whole number from 1 to 5.",
        );
  } else {
    check(/(?:^|\/)glossary(?:\/[\w-]+)?\.yaml$/.test(source));
    text(action.term, 160);
    if (action.definition !== undefined) text(action.definition, 4000);
    if (kind === "term" && action.avoid !== undefined) {
      const words = action.avoid;
      check(
        Array.isArray(words) &&
          Object.getPrototypeOf(words) === Array.prototype &&
          words.length <= 40 &&
          Reflect.ownKeys(words).length === words.length + 1,
        "Use at most 40 avoided words.",
      );
      const names = new Set([normalized(action.term)]);
      for (const word of words) {
        text(word, 160);
        check(
          !names.has(normalized(word)),
          "Avoided words must be distinct from each other and the term.",
        );
        names.add(normalized(word));
      }
    }
  }
}

function rule(
  row: Fields,
  ruling: Ruling,
  at: string,
  thread: string | undefined,
  decision: boolean,
) {
  check(
    row.status === "proposed" &&
      !["ruled", "accepted_at", "accepted"].some((k) => k in row),
    "Only an unresolved proposal can be accepted or rejected.",
  );
  check(
    typeof thread === "string" &&
      /^t3-thread:\/\/v2\/[\w-]{1,64}\/[a-z0-9][\w:.%-]{0,511}$/i.test(thread),
    "A verified conversation is required for this ruling.",
  );
  const accept = ruling === "accept";
  return {
    status: accept ? "accepted" : "dismissed",
    ruled: {
      outcome: accept ? "accept" : "dismiss",
      by: "Principal",
      at,
      thread,
      said: ruling,
    },
    ...(accept && decision ? { accepted_at: at.slice(0, 10) } : {}),
  };
}

function reason(
  root: Fields,
  edit: Reason & { source: string },
  at: string,
  thread?: string,
) {
  const { source, ruling, statement, priority, confidence } = edit;
  const id = edit.record.slice(source.length + 1);
  const decision = source.endsWith(".md");
  const path = decision ? [] : ["tenets", id];
  const row = decision ? root : record(root.tenets) && root.tenets[id];
  check(record(row));
  if (decision) {
    check(
      /^[\w-]+$/.test(id) &&
        id === (root.node_id ?? source.split("/").at(-1)?.slice(0, -3)),
    );
    check(row.summary == null || typeof row.summary === "string");
  } else {
    check(
      /^(premise|vision|principle):[\w-]+$/.test(id) &&
        row.role === id.split(":")[0],
    );
    check(typeof row.text === "string" && row.text.trim());
  }
  const statuses = ["proposed", "accepted", "dismissed", "retired"];
  if (decision) statuses.push("superseded", "deprecated");
  check(typeof row.status === "string" && statuses.includes(row.status));
  if (ruling)
    return {
      path,
      fields: rule(row, ruling, at, thread, decision),
    };
  const fields: Fields = {};
  if (statement !== undefined)
    fields[decision ? "summary" : "text"] = statement;
  if (priority !== undefined) fields.priority = priority;
  if (confidence !== undefined) fields.confidence = confidence;
  for (const key of ["priority", "confidence"])
    if (key in fields) check(row[key] == null || Number.isInteger(row[key]));
  return { path, fields };
}

function glossary(
  root: Fields,
  edit: Term | Request,
  at: string,
  thread?: string,
) {
  const { term, definition } = edit;
  const terms = root.terms;
  const pending = root.requests === undefined ? [] : root.requests;
  check(Array.isArray(terms) && Array.isArray(pending));
  const keys = new Set<string>();
  for (const entry of [...terms, ...pending]) {
    check(record(entry) && typeof entry.term === "string" && entry.term.trim());
    for (const list of [entry.avoid, entry.aliases, entry.related])
      check(
        list === undefined ||
          (Array.isArray(list) &&
            list.every((v: unknown) => typeof v === "string" && v.trim())),
      );
    for (const label of [entry.term, ...((entry.aliases ?? []) as string[])]) {
      const key = termKey(label);
      check(!keys.has(key), "This glossary has duplicate names or aliases.");
      keys.add(key);
    }
  }
  for (const row of terms) {
    check(
      typeof row.definition === "string" &&
        row.definition.trim() &&
        (row.status === undefined ||
          row.status === "accepted" ||
          row.status === "proposed"),
    );
  }
  if (edit.kind === "request") {
    const key = termKey(term);
    check(
      key && !keys.has(key),
      "Choose a distinct term with letters or numbers.",
    );
    const item = { term, status: "proposed", proposed_at: at };
    return definition
      ? { append: "terms", item: { ...item, definition } }
      : { append: "requests", item };
  }
  const index = terms.findIndex((entry) => entry.term.trim() === term);
  check(index !== -1, "Cannot identify this glossary entry.");
  const row = terms[index];
  const path = ["terms", index];
  if (edit.ruling === "remove") return { remove: "terms", index };
  if (edit.ruling) {
    const fields = rule(row, edit.ruling, at, thread, false);
    return edit.ruling === "reject"
      ? { remove: "terms", index }
      : { path, fields };
  }
  const fields: Fields = {};
  if (definition !== undefined) fields.definition = definition;
  if (
    edit.avoid !== undefined &&
    (row.avoid !== undefined || edit.avoid.length)
  )
    fields.avoid = edit.avoid;
  return { path, fields };
}

export function revise(
  content: string,
  action: Edit,
  at: string,
  thread?: string,
): string {
  try {
    validate(action);
    check(
      typeof content === "string" &&
        typeof at === "string" &&
        new Date(at).toISOString() ===
          at.replace(/(\d\d:\d\d:\d\d)Z$/, "$1.000Z"),
    );
    const header = action.source.endsWith(".md")
      ? /^(---\r?\n)([\s\S]*?\r?\n)(?=---\r?\n)/.exec(content)
      : undefined;
    check(header !== null);
    const updated = patchYaml(header ? header[2] : content, (root) =>
      action.kind === "reason"
        ? reason(root, action, at, thread)
        : glossary(root, action, at, thread),
    );
    const result = header
      ? header[1] + updated + content.slice(header[0].length)
      : updated;
    check(result !== content, "There are no changes to save.");
    return result;
  } catch (error) {
    throw new Error(
      error instanceof Invalid
        ? error.message
        : "This record cannot be edited safely.",
    );
  }
}
