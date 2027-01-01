import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import type { reasoning } from "@plane/application/reasons";
import type { glossaryOf } from "@plane/application/glossary";
import type { Records } from "./records";
import type { Edit } from "./revise";
import { dataFolder } from "./sqlite";

export type Review =
  | Edit
  | { kind: "history"; source: string; revision: string };

type Term = {
  source: string;
  revision: string;
  term: string;
  definition: string;
  avoid?: string[];
  status?: string;
};
type Books = Record<string, Term[]>;
type Glossary = {
  global: string;
  books: Books;
  reasons?: ReturnType<typeof reasoning>;
};

function publication<T>(name: string): T | undefined {
  const file = `${dataFolder()}/${name}.json`;
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
}

function related(
  reasons: NonNullable<Glossary["reasons"]>,
  scopes: Set<string>,
) {
  const ids = new Set<string>();
  for (const scope of [...scopes, "$shared"]) {
    for (const id of Object.values(reasons.books[scope] ?? {})) ids.add(id);
    for (const matches of Object.values(reasons.matches[scope] ?? {}))
      for (const id of matches) ids.add(id);
  }
  for (const id of ids)
    for (const link of reasons.records[id]?.links ?? []) ids.add(link.target);
  return ids;
}

function allowed(
  path: string,
  config: NonNullable<Records["glossary"]>,
  reason: boolean,
) {
  if (!/^[\w-]+(?:\/[\w-]+)*\.(?:yaml|md)$/.test(path)) return false;
  if (
    reason &&
    config.reasons &&
    posix.dirname(path) === posix.dirname(config.reasons.shared) &&
    path.endsWith(".yaml")
  )
    return true;
  if (!path.startsWith(config.root + "/")) return false;
  const name = path.slice(config.root.length + 1);
  return reason
    ? /^[\w-]+\/(?:tenets\.yaml|decisions\/(?:[\w-]+\/)*\d+-[\w-]+\.md)$/.test(
        name,
      )
    : /^[\w-]+\/(?:[\w-]+\/)*(?:glossary|glossary\/[\w-]+)\.yaml$/.test(name);
}

export function published(
  thread: string,
  action: Review,
  config: NonNullable<Records["glossary"]>,
) {
  const { source, revision } = action;
  if (
    typeof source !== "string" ||
    typeof revision !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(revision)
  )
    return;
  const library = publication<Glossary>("glossary");
  if (!library || library.global !== config.global) return;
  const key = encodeURIComponent(thread);
  const path = publication<{ glossary?: ReturnType<typeof glossaryOf> }>(
    `paths/${key}`,
  )?.glossary;
  const scopes = new Set([
    ...(path?.project ?? []),
    ...(path?.visits.flatMap((v) => v.scopes) ?? []),
  ]);
  if (
    (action.kind === "reason" || action.kind === "history") &&
    library.reasons &&
    allowed(source, config, true)
  ) {
    for (const id of related(library.reasons, scopes)) {
      const row = library.reasons.records[id];
      if (
        row?.source === source &&
        row.revision === revision &&
        (action.kind === "history" || id === action.record)
      )
        return { previous: row };
    }
  }
  if (action.kind === "reason" || !allowed(source, config, false)) return;
  const terms = [...scopes, library.global].flatMap(
    (s) => library.books[s] ?? [],
  );
  if (config.discover) {
    const extra = publication<{ books: Books; expiresAt: number }>(
      `glossary-reads/${key}`,
    );
    if (
      extra &&
      Number.isFinite(extra.expiresAt) &&
      extra.expiresAt > Date.now()
    )
      terms.push(...Object.values(extra.books).flat());
  }
  const term = terms.find(
    (t) =>
      t.source === source &&
      t.revision === revision &&
      (action.kind !== "term" || t.term === action.term),
  );
  if (term) return { previous: term };
  return;
}
