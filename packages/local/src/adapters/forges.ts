import type { Link } from "@plane/application/work";
import type { Memory } from "./sqlite";

type Item = Pick<Link, "kind" | "title" | "state"> & { opened: string };
type Repository = {
  checked: string;
  again: number;
  items: Record<string, Item>;
};
type Answer = {
  number: number;
  title: string;
  state: "open" | "closed";
  created_at: string;
  pull_request: { merged_at: string | null } | null;
}[];

const pages = 10;
const hour = 3_600_000;
export const often = hour / 6;

export function forges(addresses: Record<string, string>, memory: Memory) {
  const key = (host: string, name: string) => `repository ${host}/${name}`;
  const held = new Map<string, Repository | null>();
  const known = (host: string, name: string) => {
    const at = key(host, name);
    if (!held.has(at)) held.set(at, memory.get<Repository>(at));
    return held.get(at);
  };
  return {
    known,
    async refresh(this: void, host: string, name: string) {
      const old = known(host, name) ?? { checked: "", again: 0, items: {} };
      const now = Date.now();
      if (now < old.again) return;
      const items = { ...old.items };
      let again = now + often;
      let checked = new Date(now).toISOString();
      for (let page = 1; page <= pages; page++) {
        const answer = await fetch(
          `${addresses[host]}/repos/${name}/issues?state=all&limit=50&per_page=50&page=${page}${old.checked && `&since=${old.checked}`}`,
          { signal: AbortSignal.timeout(20_000) },
        );
        if (!answer.ok) {
          checked = old.checked;
          again = now + (answer.status === 404 ? 24 * hour : hour);
          break;
        }
        const found = (await answer.json()) as Answer;
        for (const { number, title, state, created_at, pull_request } of found)
          items[number] = {
            kind: pull_request ? "pr" : "issue",
            title,
            state: pull_request?.merged_at ? "merged" : state,
            opened: new Date(created_at).toISOString(),
          };
        if (found.length < 50) break;
      }
      held.delete(key(host, name));
      memory.set(key(host, name), { checked, again, items });
    },
  };
}
