import { contentRevision } from "./revision";
import { posix } from "node:path";
import { command, inTemporaryFolder } from "./command";
import { reasonBooks } from "./reasons";
import { visible, type Records } from "./records";
import { secret } from "./sources";

type Term = {
  term: string;
  definition: string;
  status?: string;
  avoid?: string[];
  source?: string;
  revision?: string;
  title?: string;
  url?: string;
};
type Page = {
  title?: string;
  terms?: Term[];
  imports?: Record<string, string>;
};
const active = (status?: string) =>
  status === undefined ||
  status === "active" ||
  status === "accepted" ||
  status === "proposed";

export async function glossaryLibrary({ glossary, hidden }: Records) {
  if (
    !glossary ||
    !visible(hidden, glossary.global) ||
    secret.test(glossary.global)
  )
    return;
  const { space, root, global, aliases = {} } = glossary;
  const sb = (...args: string[]) =>
    inTemporaryFolder((dir) =>
      command(["sb", "-s", space, "fs", ...args, "--timeout", "60"], {
        dir,
        timeout: 65_000,
      }),
    );
  const allowed = (path: string) =>
    path.startsWith(root + "/") &&
    visible(hidden, path) &&
    !secret.test(path) &&
    /^[\w-]+\/(?:[\w-]+\/)*(?:glossary|glossary\/[\w-]+)\.yaml$/.test(
      path.slice(root.length + 1),
    );
  const listed: { entries: { path: string }[] } = JSON.parse(
    await sb(
      "ls",
      root,
      "-r",
      "--glob",
      `${root}/**/glossary.yaml`,
      "--glob",
      `${root}/**/glossary/*.yaml`,
      "--json",
    ),
  );
  const files = new Set(
    listed.entries.map((item) => item.path).filter(allowed),
  );
  const base =
    glossary.reasons?.url &&
    URL.parse(glossary.reasons.url.replace(/\/?$/, "/"));
  const cache = new Map<string, { page: Page; revision: string }>();
  async function read(path: string, terms: Term[], seen: Set<string>) {
    if (!files.has(path) || seen.has(path) || seen.size >= 32) return;
    seen.add(path);
    if (!cache.has(path)) {
      try {
        const text = await sb("read", path);
        cache.set(path, {
          page: Bun.YAML.parse(text) as Page,
          revision: contentRevision(text),
        });
      } catch {
        console.error(`Cannot load glossary: ${path}`);
        return;
      }
    }
    const { page, revision } = cache.get(path)!;
    if (Array.isArray(page?.terms))
      for (const item of page.terms) {
        if (
          typeof item?.term !== "string" ||
          typeof item.definition !== "string" ||
          !active(item.status)
        )
          continue;
        const term = item.term.trim();
        const definition = item.definition.trim();
        const avoid = Array.isArray(item.avoid)
          ? item.avoid.filter(
              (word) =>
                typeof word === "string" &&
                word.trim() &&
                visible(hidden, word) &&
                !secret.test(word),
            )
          : [];
        const entry: Term = {
          term,
          definition,
          source: path,
          revision,
          status: item.status,
          avoid: avoid.length ? avoid : undefined,
          title: typeof page.title === "string" ? page.title : undefined,
          url:
            base &&
            base.protocol === "https:" &&
            !base.username &&
            !base.password &&
            !base.hash &&
            !base.search
              ? new URL(path, base).href
              : undefined,
        };
        if (
          term &&
          definition &&
          visible(hidden, entry) &&
          !secret.test(JSON.stringify(entry))
        )
          terms.push(entry);
      }
    for (const ref of Object.values(page?.imports ?? {})) {
      if (typeof ref === "string")
        await read(posix.join(posix.dirname(path), ref), terms, seen);
    }
  }
  const home = (name: string) =>
    `${root}/${Object.hasOwn(aliases, name) ? aliases[name] : name}/glossary.yaml`;
  async function collect(paths: Map<string, string>) {
    const books = new Map<string, Term[]>();
    for (const [name, path] of paths) {
      if (!visible(hidden, name) || secret.test(name)) continue;
      const terms: Term[] = [];
      await read(path, terms, new Set());
      if (terms.length) books.set(name, terms);
    }
    return Object.fromEntries(books);
  }
  return { sb, home, global, files, collect };
}

export async function glossaryBooks(config: Records, names: Set<string>) {
  const library = await glossaryLibrary(config);
  if (!library || !config.glossary) return;
  const { global, home, collect, sb } = library;
  const books = await collect(
    new Map([global, ...names].map((name) => [name, home(name)])),
  );
  const words = { global, books };
  if (Buffer.byteLength(JSON.stringify(words)) >= 1_048_576) {
    for (const id of Object.keys(books).sort(
      (a, b) =>
        Number(a === global) - Number(b === global) ||
        books[b].length - books[a].length,
    )) {
      delete books[id];
      if (Buffer.byteLength(JSON.stringify(words)) < 1_048_576) break;
    }
  }
  try {
    const reasons = await reasonBooks(
      config.glossary,
      config.hidden,
      names,
      sb,
    );
    if (
      reasons &&
      Buffer.byteLength(JSON.stringify({ ...words, reasons })) < 1_048_576
    )
      return { ...words, reasons };
  } catch {
    console.error("Could not refresh reasoning hints.");
  }
  return words;
}
