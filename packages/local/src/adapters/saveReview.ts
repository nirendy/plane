import { command, inTemporaryFolder } from "./command";
import { localEnvironment, visibleTurns } from "./controlAccess";
import { published, type Review } from "./publications";
import { records, visible } from "./records";
import { glossaryConflict } from "./glossaryConflict";
import { revise } from "./revise";
import { contentRevision, refreshBooks } from "./revision";
import { secret } from "./sources";
import type { Memory } from "./sqlite";

type Change = { at: string; summary: string; revision: string };
type Ticket = { id: string; before: Record<string, string> };
type Receipt = { state: string; after: Record<string, string> };
type Source = { revision: string; content: string; path: string };
const conflict = {
  ok: false,
  message:
    "This source changed or is no longer available. Refresh before editing.",
};

async function run<T>(args: string[], input = ""): Promise<T> {
  const response = await inTemporaryFolder((dir) =>
    command(args, { dir, timeout: 150_000, input }),
  );
  return JSON.parse(response);
}

export async function saveReview(
  memory: Memory,
  environment: string,
  thread: string,
  turns: string[],
  request: Review & { why?: string },
  authorized: () => boolean,
) {
  const config = records();
  const { glossary, hidden } = config;
  const { why, ...action } = request;
  if (
    !glossary ||
    (why !== undefined && (typeof why !== "string" || why.length > 500)) ||
    !visible(hidden, request) ||
    secret.test(JSON.stringify(request))
  )
    return conflict;
  const match = published(thread, action, turns, glossary);
  if (!match || !visible(hidden, match)) return conflict;
  if (match.referenced)
    return {
      ok: false,
      message:
        "A current record still refers to this proposal. Review those links before dismissing it.",
    };
  const { source, revision } = action;
  const key = `edits ${source}`;
  const history = memory.get<Change[]>(key) ?? [];
  if (action.kind === "history")
    return {
      ok: true,
      message: "Recent changes on this computer",
      history: history.filter(
        (row) => visible(hidden, row) && !secret.test(row.summary),
      ),
    };
  if (
    action.kind === "request" ||
    (action.kind === "term" &&
      ["reject", "remove"].includes(action.ruling ?? ""))
  ) {
    const problem = await glossaryConflict(config, action);
    if (problem) return { ok: false, message: problem };
  }
  const path = `knowledge/${source}`;
  const sb = ["sb", "-s", glossary.space, "--timeout", "60", "fs"];
  const ticket = await run<Ticket>(["vault-commit", "begin", "--", path]);
  if (!ticket.id || ticket.before[path] !== revision) return conflict;
  const file = await run<Source>([...sb, "read", source, "--json"]);
  if (
    file.path !== source ||
    file.revision !== JSON.stringify(revision) ||
    contentRevision(file.content) !== revision
  )
    return conflict;
  const prior = match.previous;
  if (action.kind === "term" && action.avoid !== undefined) {
    const page = Bun.YAML.parse(file.content) as {
      terms: { term: string; avoid?: string[] }[];
    };
    const row = page.terms.find((t) => t.term.trim() === action.term);
    if (
      !row ||
      !("term" in prior) ||
      JSON.stringify(row.avoid ?? []) !== JSON.stringify(prior.avoid ?? [])
    )
      return conflict;
  }
  const at = new Date().toISOString();
  let text: string;
  try {
    text = revise(
      file.content,
      action,
      at,
      `t3-thread://v2/${environment}/${thread}`,
    );
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error ? error.message : "Cannot apply this change.",
    };
  }
  if (text === file.content) return { ok: false, message: "Nothing changed." };
  const current = await visibleTurns(thread);
  const refreshed = published(thread, action, current, glossary);
  if (
    !authorized() ||
    environment !== localEnvironment() ||
    JSON.stringify(records()) !== JSON.stringify(config) ||
    !refreshed ||
    refreshed.referenced
  )
    return conflict;
  const operation =
    action.kind === "request" ? "Request" : (action.ruling ?? "Edit");
  const subject =
    action.kind === "reason"
      ? action.record.slice(source.length + 1)
      : action.term;
  const before =
    action.kind === "request"
      ? ""
      : "term" in prior
        ? {
            definition: prior.definition,
            avoid: prior.avoid,
            status: prior.status,
          }
        : {
            statement: prior.summary,
            priority: prior.priority,
            confidence: prior.confidence,
            status: prior.status,
          };
  const summary = [
    `${operation} ${subject}`,
    why,
    before && `Before: ${JSON.stringify(before)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const pending = {
    ok: false,
    message: `Save not confirmed. Check ticket ${ticket.id} before retrying.`,
  };
  try {
    const saved = await run<Source>(
      [
        ...sb,
        "edit",
        source,
        "--file",
        "-",
        "--revision",
        file.revision,
        "--no-reload",
        "--json",
      ],
      JSON.stringify({ edits: [{ old: file.content, new: text }] }),
    );
    const after = contentRevision(text);
    if (saved.revision !== JSON.stringify(after)) return pending;
    const receipt = await run<Receipt>([
      "vault-commit",
      "submit",
      ticket.id,
      "-m",
      `${operation} ${action.kind} from a review in the conversation`,
      "--after",
      `${path}=${saved.revision}`,
    ]);
    if (
      receipt.state !== "committed" ||
      Object.keys(receipt.after).length !== 1 ||
      receipt.after[path] !== after
    )
      return pending;
    memory.set(key, [
      { at, summary, revision: after },
      ...history.slice(0, 19),
    ]);
    return {
      ok: true,
      message: "Saved to the source. Hints will refresh shortly.",
    };
  } catch {
    return pending;
  } finally {
    refreshBooks();
  }
}
