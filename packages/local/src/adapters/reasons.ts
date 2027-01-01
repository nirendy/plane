import { contentRevision } from "./revision";
import { posix } from "node:path";
import {
  reasoning,
  type Chapter,
  type Statement,
} from "@plane/application/reasons";
import { visible, type Records } from "./records";
import { secret } from "./sources";

type Fields = Record<string, unknown>;
type File = { path: string; content: string };
const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (s): s is string => typeof s === "string",
  );
const clean = (s: unknown) =>
  typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "";
const label = (s: string) =>
  s.replace(/\b\w/g, (c) => c.toUpperCase()).replaceAll("-", " ");

function statement(
  source: string,
  id: string,
  data: Fields,
  heading: string,
  base?: URL,
): Statement | undefined {
  const decision = source.endsWith(".md");
  const status = clean(data.status);
  const kind = decision ? "Decision" : label(id.split(":")[0]);
  const title = decision
    ? clean(data.title || heading).replace(/^\d+[:.]\s*/, "")
    : label(id.slice(kind.length + 1));
  const summary = clean(decision ? data.summary : data.text);
  if (!status || !title || !/^(Decision|Vision|Principle|Premise)$/.test(kind))
    return;
  const tenets = data.tenets as Fields | undefined;
  const refs = Object.entries({
    Serves: tenets?.serves,
    "In tension with": tenets?.tensions,
    "Derived from": data.derives_from,
    "Builds on": data.upstream,
    "Superseded by": data.superseded_by,
    Supersedes: data.supersedes,
  }).flatMap(([label, value]) => strings(value).map((ref) => ({ label, ref })));
  const review = clean(decision ? data.review_trigger : data.review_when);
  return {
    id,
    refs,
    record: {
      kind,
      title,
      status,
      summary: summary || title,
      review: review || undefined,
      source,
      url: base ? new URL(source.replace(/\.md$/, ""), base).href : undefined,
    },
  };
}

export async function reasonBooks(
  glossary: NonNullable<Records["glossary"]>,
  hidden: string[],
  names: Set<string>,
  sb: (...args: string[]) => Promise<string>,
) {
  const { root, reasons, aliases = {} } = glossary;
  if (!reasons) return;
  const { shared, url } = reasons;
  const base = url ? new URL(url.replace(/\/?$/, "/")) : undefined;
  if (
    base &&
    (base.protocol !== "https:" ||
      base.username ||
      base.password ||
      base.search ||
      base.hash)
  )
    return;
  const safe = (path: string) =>
    /^[\w-]+(?:\/[\w-]+)*\.(md|yaml)$/.test(path) && visible(hidden, path);
  const owners = new Map<string, string>();
  for (const name of names) {
    const id = Object.hasOwn(aliases, name) ? aliases[name] : name;
    if (/^[\w-]+$/.test(id) && visible(hidden, [name, id]))
      owners.set(name, `${root}/${id}/tenets.yaml`);
  }
  if (!safe(shared) || !shared.endsWith(".yaml")) return;
  owners.set("$shared", shared);
  const chapters = new Map<string, Chapter>();
  for (const file of owners.values())
    chapters.set(file, { imports: new Map(), statements: [], reexports: [] });
  const listed: { entries: { path: string }[] } = JSON.parse(
    await sb(
      "ls",
      root,
      "-r",
      "--glob",
      `${root}/*/decisions/**/*.md`,
      "--glob",
      `${root}/*/tenets.yaml`,
      "--json",
    ),
  );
  const files = new Set(listed.entries.map((e) => e.path));
  const numbers = new Map<string, string>();
  const grouped = Map.groupBy([...files], (path) => {
    const number = /\/(\d+)-[^/]+\.md$/.exec(path)?.[1];
    return number && !path.endsWith(".spec.md")
      ? `${path.split("/decisions/")[0]}/${number}`
      : undefined;
  });

  const todo = [
    shared,
    ...[...files]
      .filter(safe)
      .filter(
        (path) =>
          chapters.has(path) ||
          (/\/\d+-[\w-]+\.md$/.test(path) &&
            chapters.has(path.split("/decisions/")[0] + "/tenets.yaml")),
      ),
  ];
  const seen = new Set<string>();
  function parse({ path, content }: File) {
    const header =
      path.endsWith(".md") && /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
    if (path.endsWith(".md") && !header) return;
    const data = Bun.YAML.parse(header ? header[1] : content) as Fields;
    const file = header ? path.split("/decisions/")[0] + "/tenets.yaml" : path;
    const page = chapters.get(file)!;
    const revision = contentRevision(content);
    const add = (id: string, fields: Fields, heading = "") => {
      const value = statement(path, id, fields, heading, base);
      if (
        value &&
        visible(hidden, [id, value.record]) &&
        !secret.test(JSON.stringify([id, value.record]))
      )
        page.statements.push({
          ...value,
          record: {
            ...value.record,
            revision,
            priority:
              typeof fields.priority === "number" ? fields.priority : undefined,
            confidence:
              typeof fields.confidence === "number"
                ? fields.confidence
                : undefined,
          },
        });
    };
    if (header) {
      add(
        clean(data.node_id) || posix.basename(path, ".md"),
        data,
        /^# (.+)/m.exec(content)?.[1],
      );
      return;
    }
    for (const [id, row] of Object.entries(
      (data.tenets ?? {}) as Record<string, Fields>,
    )) {
      if (/^(premise|vision|principle):[\w-]+$/.test(id) && row) add(id, row);
    }
    page.reexports = strings(data.reexports);
    for (const [alias, ref] of Object.entries(data.imports ?? {})) {
      if (
        typeof ref !== "string" ||
        !/^[-\w]+$/.test(alias) ||
        secret.test(alias) ||
        !visible(hidden, alias)
      )
        continue;
      const next = posix.join(posix.dirname(path), ref);
      if (
        !safe(next) ||
        !(
          (next.startsWith(root + "/") && next.endsWith("/tenets.yaml")) ||
          (posix.dirname(next) === posix.dirname(shared) &&
            next.endsWith(".yaml"))
        )
      )
        continue;
      page.imports.set(alias, next);
      if (!chapters.has(next)) {
        chapters.set(next, {
          imports: new Map(),
          statements: [],
          reexports: [],
        });
        todo.push(next);
      }
    }
  }
  let failures = 0;
  async function read(paths: string[]): Promise<File[]> {
    try {
      const result = JSON.parse(
        await sb("read", ...paths, "--json"),
      ) as File & { files?: File[] };
      return result.files ?? [result];
    } catch (error) {
      if (++failures > 12) throw error;
      if (paths.length === 1) return [];
      const split = Math.floor(paths.length / 2);
      return [
        ...(await read(paths.slice(0, split))),
        ...(await read(paths.slice(split))),
      ];
    }
  }
  while (todo.length) {
    if (seen.size + todo.length > 512) return;
    const batch = todo.splice(0, 20).filter((path) => !seen.has(path));
    if (!batch.length) continue;
    for (const path of batch) seen.add(path);
    for (const file of await read(batch)) {
      if (!batch.includes(file.path)) continue;
      try {
        parse(file);
      } catch {
        console.error(`Invalid reasoning record: ${file.path}`);
      }
    }
  }
  const loaded = new Map(
    [...chapters.values()].flatMap((page) =>
      page.statements.map((s) => [s.record.source, s.id] as const),
    ),
  );
  for (const [key, paths] of grouped) {
    if (!key) continue;
    const number = posix.basename(key);
    if (paths.every((path) => loaded.get(path)?.startsWith(number + "-")))
      for (const path of paths) numbers.set(path, number);
  }
  const result = reasoning(owners, chapters, numbers);
  for (const book of [
    ...Object.values(result.books),
    ...Object.values(result.matches),
  ]) {
    for (const name of Object.keys(book))
      if (!visible(hidden, name)) delete book[name];
  }
  if (secret.test(JSON.stringify(result)) || !visible(hidden, result)) return;
  return result;
}
