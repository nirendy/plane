import type { Database } from "bun:sqlite";
import {
  projectOf,
  type Link,
  type Use,
  type Work,
} from "@plane/application/work";
import { forges } from "./adapters/forges";
import { records, type Rule } from "./adapters/records";
import { reads, skillFile, sources } from "./adapters/sources";
import { sqliteMemory, sqliteSessions } from "./adapters/sqlite";
import {
  chatWork,
  linked,
  type Found,
  type FoundUse,
  type Pull,
} from "./adapters/t3/work";

const hour = 3_600_000;
const second = 1_000;
const tellingTime = 4 * hour;
type Located = Work["links"][number] & { attachedAt?: string };
type Issue = Found["issues"][number];
type Checked = { state: Link["state"]; again: number };
export type WorkKeeper = ReturnType<typeof workKeeper>;

export function workKeeper(db: Database) {
  const memory = sqliteMemory(db);
  const known = records();
  const repositories = forges(known.forges, memory);
  const copies = sources();
  const rules = new Map(known.uses.map((rule) => [rule.find, rule]));
  const threads = () =>
    sqliteSessions(db)
      .sessions()
      .flatMap(({ threadId }) => (threadId ? [threadId] : []));
  const found = (thread: string) =>
    memory.get<{ until: string; found: Found }>(`work ${thread}`);
  let version = 0;
  let made = { version: -1, by: new Map<string, string[]>() };

  return {
    version: () => version,
    until: (thread: string) => found(thread)?.until ?? "",
    collect(thread: string, until: string) {
      const work = chatWork(thread, known);
      if (!work) return;
      memory.set(`work ${thread}`, { until, found: work });
      version++;
    },
    of(s: { threadId?: string | null; group: string }): Work | null {
      const thread = s.threadId ?? "";
      const work = found(thread)?.found;
      if (!work) return null;
      const own = projectOf(s);
      const project = (name: string) =>
        (known.shared.includes(name) && own) || known.projects[name] || name;
      const links: Located[] = [
        ...pulls(thread, work),
        ...work.issues.map(issue),
      ];
      return {
        title: work.title,
        repositories: links.map(({ project, at, attachedAt }) => ({
          project,
          at: attachedAt ?? at,
        })),
        links: links
          .map(({ attachedAt: _attachedAt, ...link }) => ({
            ...link,
            project: project(link.project),
          }))
          .sort((a, b) => a.at.localeCompare(b.at)),
        uses: work.uses.map(use),
        chats: work.chats ?? [],
      };
    },
    async refresh() {
      const all = threads().flatMap((thread) => found(thread) ?? []);
      for (const thread of threads()) {
        const old = found(thread);
        const now = old && linked(thread, known.hidden);
        if (now)
          memory.set(`work ${thread}`, {
            ...old,
            found: {
              ...old.found,
              title: now.title,
              pulls: [
                ...now.pulls,
                ...old.found.pulls.filter(
                  (pull) => !pull.linked && !pull.attached,
                ),
              ],
            },
          });
      }
      const work = all.map((x) => x.found);
      const places = unique(
        work.flatMap((x) => x.pulls.filter((pull) => !pull.printed)),
        place,
      ).filter(({ host }) => known.forges[host]);
      const issues = unique(
        work.flatMap((x) => x.issues),
        issueKey,
      );
      const pages = unique(
        work.flatMap((x) => x.uses).filter((x) => rules.has(x.rule)),
        ({ rule, name, words }) => [rule, name, words.file].join(" "),
      );
      const jobs = [
        ...places.map(
          ({ host, repository }) =>
            () =>
              repositories.refresh(host, repository),
        ),
        ...issues.map((x) => () => check(x)),
        ...pages.map(({ rule, kind, name, words }) => async () => {
          const source = rules.get(rule);
          if (source && !ownFile(kind, name, words))
            await copies.refresh(
              source,
              name,
              words.path ?? name,
              words.file ?? "",
            );
        }),
      ];
      const problems: string[] = [];
      await eachOf(jobs, (job) =>
        job().catch((e: unknown) => void problems.push(String(e))),
      );
      version++;
      return problems;
    },
  };

  function item({ host, repository, number }: Pull) {
    return repositories.known(host, repository)?.items[number];
  }

  function makers() {
    if (made.version === version) return made.by;
    const by = new Map<string, string[]>();
    for (const thread of threads())
      for (const pull of found(thread)?.found.pulls ?? []) {
        const opened = item(pull)?.opened;
        if (!pull.printed || !opened) continue;
        const before = Date.parse(opened) - Date.parse(pull.at);
        if (before < -second || before > hour) continue;
        by.set(pullKey(pull), [...(by.get(pullKey(pull)) ?? []), thread]);
      }
    made = { version, by };
    return by;
  }

  function pulls(thread: string, work: Found): Located[] {
    return [...Map.groupBy(work.pulls, pullKey)].flatMap(([key, all]) => {
      const seen = all.toSorted((a, b) => a.at.localeCompare(b.at));
      const told = seen.find((x) => !x.printed);
      const pull = told ?? seen[0];
      const { repository, number, url } = pull;
      const known = item(pull);
      const maker = makers().get(key);
      const snapshot = seen.find((x) => x.linked)?.linked;
      const here = maker
        ? maker.includes(thread)
        : told &&
          (known
            ? known.opened >= work.began &&
              Date.parse(told.at) - Date.parse(known.opened) < tellingTime
            : snapshot);
      const attached = seen.find((x) => x.attached);
      if (!here && !attached) return [];
      const name = repository.split("/")[1];
      return [
        {
          kind: known?.kind ?? "pr",
          project: name,
          label: `${name} #${number}`,
          title: known?.title ?? snapshot?.title ?? "",
          state:
            snapshot?.state === "merged"
              ? "merged"
              : (known?.state ?? snapshot?.state ?? "unknown"),
          ready: snapshot?.ready,
          url,
          at: known?.opened ?? pull.at,
          attachedAt: attached?.at,
        },
      ];
    });
  }

  function issue(found: Issue): Work["links"][number] {
    const { project, title, id } = found.words;
    const url = known.issues.find((x) => x.find === found.rule)?.url;
    return {
      kind: "issue",
      project,
      label: project,
      title,
      url: url && id ? address(url, found.words) : null,
      state: memory.get<Checked>(issueKey(found))?.state ?? "unknown",
      at: found.at,
    };
  }

  async function check(found: Issue) {
    const old = memory.get<Checked>(issueKey(found));
    if (old && (old.state === "closed" || Date.now() < old.again)) return;
    const rule = known.issues.find((x) => x.find === found.rule);
    const { project, id } = found.words;
    if (!rule || !id) return;
    const said = (await reads(rule.state, project, id)).trim();
    const state = said === "open" || said === "closed" ? said : "unknown";
    memory.set(issueKey(found), { state, again: Date.now() + hour });
  }

  function use(found: FoundUse): Work["uses"][number] {
    const { kind, name, how, thread, at, rule, words } = found;
    const source: Rule | undefined = rules.get(rule);
    const file =
      ownFile(kind, name, words) ?? (source ? copies.file(source, name) : null);
    const url = source?.url ? address(source.url, words) : (words.url ?? null);
    return { kind, name, how, file, url, thread, at } satisfies Use & {
      at: string;
    };
  }
}

const ownFile = (kind: Use["kind"], name: string, words: FoundUse["words"]) =>
  kind === "skill" ? skillFile(name, words.file) : null;
const address = (template: string, words: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, word: string) => words[word] ?? "");
const place = ({ host, repository }: Pull) => `${host}/${repository}`;
const pullKey = (pull: Pull) => `${place(pull)}#${pull.number}`;
const issueKey = ({ words, at }: Issue) =>
  `issue ${words.project}:${words.id ?? at}`;
const unique = <T>(items: T[], key: (item: T) => string) => [
  ...new Map(items.map((item) => [key(item), item])).values(),
];

export async function eachOf<T>(
  items: T[],
  work: (item: T) => Promise<unknown>,
) {
  const left = [...items];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let item = left.shift(); item !== undefined; item = left.shift())
        await work(item);
    }),
  );
}
