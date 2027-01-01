import { posix } from "node:path";
import { glossaryLibrary } from "./glossary";
import type { Records } from "./records";
import { termKey, type Edit } from "./revise";

type Item = { term: string; aliases?: string[]; related?: string[] };
type Page = { terms: Item[]; imports?: Record<string, string> };
const keys = (item: Item) => [item.term, ...(item.aliases ?? [])].map(termKey);

export async function glossaryConflict(
  config: Records,
  action: Extract<Edit, { term: string }>,
) {
  const library = await glossaryLibrary(config);
  const blocked =
    "Cannot verify the glossary imports. Refresh before trying again.";
  if (!library?.files.has(action.source) || library.files.size > 256)
    return blocked;
  const pages = new Map<string, Page>();
  const files = [...library.files];
  while (files.length) {
    const result = JSON.parse(
      await library.sb("read", ...files.splice(0, 16), "--json"),
    );
    for (const { path, content } of result.files ?? [result])
      if (library.files.has(path))
        pages.set(path, Bun.YAML.parse(content) as Page);
  }
  const target = pages
    .get(action.source)
    ?.terms.find((t) => t.term.trim() === action.term);
  const removed = new Set(target ? keys(target) : []);
  for (const path of library.files) {
    const group = new Set([path]);
    for (const name of group) {
      const page = pages.get(name);
      if (!page) continue;
      for (const ref of Object.values(page.imports ?? {}))
        group.add(posix.join(posix.dirname(name), ref));
    }
    if (!group.has(action.source)) continue;
    for (const name of group) {
      const page = pages.get(name);
      if (!page) return blocked;
      for (const item of page.terms ?? []) {
        if (
          action.kind === "request" &&
          keys(item).includes(termKey(action.term))
        )
          return "This term or alias already belongs to the same glossary or its imports.";
        if (
          item !== target &&
          item.related?.some((r) => removed.has(termKey(r)))
        )
          return "Another glossary entry refers to this word. Update that link before removing it.";
      }
    }
  }
  return;
}
