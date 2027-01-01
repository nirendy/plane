type Reason = {
  kind: string;
  title: string;
  status: string;
  summary: string;
  source: string;
  revision?: string;
  priority?: number;
  confidence?: number;
  url?: string;
  review?: string;
};

export type Statement = {
  id: string;
  record: Reason;
  refs: { label: string; ref: string }[];
};

export type Chapter = {
  imports: Map<string, string>;
  reexports: string[];
  statements: Statement[];
};

function unique(matches: Iterable<string>) {
  const ids = new Set(matches);
  return ids.size === 1 ? [...ids][0] : undefined;
}

export function reasoning(
  owners: Map<string, string>,
  chapters: Map<string, Chapter>,
  numbers: Map<string, string>,
) {
  const entries = [...chapters].flatMap(([file, page]) =>
    page.statements.map((statement) => ({ file, ...statement })),
  );
  const keys = new Map(
    entries.map((entry) => [entry, `${entry.record.source}#${entry.id}`]),
  );
  const inFile = Map.groupBy(entries, (entry) => entry.file);
  function resolve(
    file: string,
    ref: string,
    seen = new Set<string>(),
  ): string | undefined {
    const page = chapters.get(file);
    if (!page || seen.has(file)) return;
    const path = new Set(seen).add(file);
    const split = ref.indexOf("#");
    if (split !== -1) {
      const target = page.imports.get(ref.slice(0, split));
      return target ? resolve(target, ref.slice(split + 1), path) : undefined;
    }
    const local = inFile.get(file)?.filter((entry) => entry.id === ref);
    if (local?.length)
      return local.length === 1 ? keys.get(local[0]) : undefined;
    return unique(
      page.reexports.flatMap((alias) => {
        const target = page.imports.get(alias);
        return target ? (resolve(target, ref, path) ?? []) : [];
      }),
    );
  }
  const records = Object.fromEntries(
    entries.map((entry) => {
      const links = entry.refs.flatMap(({ label, ref }) => {
        const target = resolve(entry.file, ref);
        return target && target !== keys.get(entry) ? [{ label, target }] : [];
      });
      return [keys.get(entry)!, { ...entry.record, links }];
    }),
  );
  const books = new Map<string, Record<string, string>>();
  const ties = new Map<string, Record<string, string[]>>();
  for (const [scope, file] of owners) {
    const candidates = new Map<string, Map<string, string>>();
    function alias(name: string, id: string) {
      const key = name.toLowerCase();
      const matches = candidates.get(key) ?? new Map<string, string>();
      matches.set(id, name);
      candidates.set(key, matches);
    }
    const visited = new Set<string>();
    function include(target: string, prefix: string) {
      if (visited.has(target)) return;
      visited.add(target);
      const page = chapters.get(target);
      if (!page) return;
      for (const entry of inFile.get(target) ?? []) {
        const { title, kind } = entry.record;
        const key = keys.get(entry)!;
        const number = numbers.get(entry.record.source);
        if (kind === "Decision") {
          if (target !== file || scope === "$shared") continue;
          if (number && entry.id.startsWith(number + "-")) {
            alias(`Decision ${number}`, key);
            alias(`ADR ${number}`, key);
          }
        } else {
          alias(prefix + entry.id, key);
        }
        if (title.includes(" ") && !/^(Decision|ADR) \d+$/i.test(title))
          alias(title, key);
      }
      for (const [aliasName, next] of page.imports) {
        if (next === owners.get("$shared") && scope !== "$shared") continue;
        include(
          next,
          page.reexports.includes(aliasName)
            ? prefix
            : `${prefix}${aliasName}#`,
        );
      }
    }
    include(file, scope === "$shared" ? "base#" : "");
    const multiple = Object.fromEntries(
      [...candidates.values()]
        .filter((matches) => matches.size > 1)
        .map((matches) => [[...matches.values()][0], [...matches.keys()]]),
    );
    if (Object.keys(multiple).length) ties.set(scope, multiple);
    const book = Object.fromEntries(
      [...candidates.values()].flatMap((matches) => {
        const id = unique(matches.keys());
        return id ? [[matches.get(id)!, id]] : [];
      }),
    );
    if (Object.keys(book).length) books.set(scope, book);
  }
  return {
    records,
    books: Object.fromEntries(books),
    matches: Object.fromEntries(ties),
  };
}
