import { posix } from "node:path";
import { command, inTemporaryFolder } from "./command";
import { reasonBooks } from "./reasons";
import { visible, type Records } from "./records";

type Term = { term: string; definition: string };
type Page = {
  terms?: (Term & { status?: string })[];
  imports?: Record<string, string>;
};
const active = (status?: string) =>
  status === undefined || status === "active" || status === "accepted";

export async function glossaryBooks(
  { glossary, hidden }: Records,
  names: Set<string>,
) {
  if (!glossary || !visible(hidden, glossary.global)) return;
  const { space, root, global, aliases = {} } = glossary;
  const sb = (...args: string[]) =>
    inTemporaryFolder((dir) =>
      command(["sb", "-s", space, "fs", ...args], { dir, timeout: 15_000 }),
    );
  const allowed = (path: string) =>
    path.startsWith(root + "/") &&
    visible(hidden, path) &&
    /^[\w-]+\/(?:[\w-]+\/)*(?:glossary|glossary\/[\w-]+)\.yaml$/.test(
      path.slice(root.length + 1),
    );
  const listed: { entries: { path: string }[] } = JSON.parse(
    await sb("ls", root, "-r", "--glob", `${root}/*/glossary.yaml`, "--json"),
  );
  const roots = new Set(listed.entries.map((item) => item.path));
  const cache = new Map<string, Page>();
  async function read(
    path: string,
    terms: Map<string, Term>,
    seen: Set<string>,
  ) {
    if (!allowed(path) || seen.has(path) || seen.size >= 32) return;
    seen.add(path);
    if (!cache.has(path)) {
      try {
        cache.set(path, Bun.YAML.parse(await sb("read", path)) as Page);
      } catch {
        console.error(`Cannot load glossary: ${path}`);
        cache.set(path, {});
      }
    }
    const page = cache.get(path);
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
        const key = term.toLowerCase();
        if (
          term &&
          definition &&
          visible(hidden, [term, definition]) &&
          !terms.has(key)
        )
          terms.set(key, { term, definition });
      }
    for (const ref of Object.values(page?.imports ?? {})) {
      if (typeof ref === "string")
        await read(posix.join(posix.dirname(path), ref), terms, seen);
    }
  }
  const books = new Map<string, Term[]>();
  for (const name of new Set([global, ...names])) {
    if (!visible(hidden, name)) continue;
    const id = Object.hasOwn(aliases, name) ? aliases[name] : name;
    const path = `${root}/${id}/glossary.yaml`;
    if (!roots.has(path) || !allowed(path)) continue;
    const terms = new Map<string, Term>();
    await read(path, terms, new Set());
    if (terms.size) books.set(name, [...terms.values()]);
  }
  const words = { global, books: Object.fromEntries(books) };
  try {
    const reasons = await reasonBooks(glossary, hidden, names, sb);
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
