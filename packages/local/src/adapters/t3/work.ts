import { Database } from "bun:sqlite";
import type { ChatLink } from "@plane/application/connections";
import type { Link, Use } from "@plane/application/work";
import type { Records, Rule } from "../records";
import { statePath } from "./activity";
import { chatLinks } from "./chats";

type Words = Record<string, string>;
export type Pull = {
  host: string;
  repository: string;
  number: number;
  url: string;
  at: string;
  linked: Pick<Link, "title" | "state" | "ready"> | null;
  printed?: true;
  attached?: true;
};
export type FoundUse = Pick<Use, "kind" | "name" | "how" | "thread"> & {
  at: string;
  rule: string;
  words: Words;
};
export type Found = {
  title: string;
  began: string;
  pulls: Pull[];
  issues: { rule: string; at: string; words: Words }[];
  uses: FoundUse[];
  chats?: ChatLink[];
};
type Linked = {
  host: string;
  repository: string;
  number: number;
  url: string;
  linkedAt: string;
  source: string;
  snapshot:
    | (Pick<Link, "title" | "state"> & {
        isDraft: boolean;
        mergeability?: string;
        rebaseRequired?: boolean;
        checksState?: string | null;
        reviewDecision?: string | null;
      })
    | null;
};

const reads =
  /^(?:\S*sh\s+-\w*c\s+['"])?(?:sudo\s+)?(?:\w+=\S*\s+)*(?:timeout\s+\S+\s+)?(?:cat(?!\s*>)|head|tail|less|bat|sed\s+-n|sb\s|mkt\s)/;
const skillFile =
  /(?<![\w${}.-])([\w./~-]*\/)?(?!source\/SKILL)([\w][\w.-]*)\/(?:source\/)?SKILL\.md\b/g;
const plain = (groups: Words = {}): Words =>
  Object.fromEntries(
    Object.entries(groups).map(([name, value]) => [
      name,
      value.replace(/^(['"])(.*)\1$/s, "$2").replaceAll(`'\\''`, "'"),
    ]),
  );

export function chatWork(
  thread: string,
  { forges, owners, hidden, issues, uses: rules }: Records,
  path = statePath(),
): Found | null {
  const db = new Database(path, { readonly: true });
  try {
    const chat = linkedPulls(db, thread);
    if (!chat) return null;
    const replies = db
      .query<{ at: string; text: string | null }, [string]>(
        `SELECT created_at "at", json_extract(payload_json,'$.text') text
      FROM orchestration_v2_projection_messages
      WHERE thread_id=? AND role='assistant' ORDER BY created_at`,
      )
      .all(thread);
    const all = db
      .query<
        {
          at: string;
          tool: string | null;
          input: string | null;
          output: string | null;
        },
        [string]
      >(
        `SELECT coalesce(json_extract(payload_json,'$.startedAt'),updated_at) "at",
        json_extract(payload_json,'$.toolName') tool,
        json_extract(payload_json,'$.input') input,
        CASE WHEN json_extract(payload_json,'$.toolName') IN ('Skill','Read')
          THEN NULL ELSE json_extract(payload_json,'$.output') END output
      FROM orchestration_v2_projection_turn_items
      WHERE thread_id=? AND status='completed'
        AND type IN ('command_execution','dynamic_tool')
        AND coalesce(json_extract(payload_json,'$.exitCode'),0)=0
        AND (type='command_execution'
          OR json_extract(payload_json,'$.toolName') IN ('Skill','Read')
          OR json_extract(payload_json,'$.toolName') LIKE '%pull_request_create')
      ORDER BY 1`,
      )
      .all(thread);
    const commands = all.filter(({ input }) => shown([input]).length);
    const helpers = db
      .query<Omit<FoundUse, "words"> & { url: string | null }, [string]>(
        `SELECT 'subagent' kind, 'used' how, '' rule, child_thread_id thread,
        coalesce(started_at,updated_at) "at",
        coalesce(json_extract(payload_json,'$.title'),
          substr(json_extract(payload_json,'$.prompt'),1,70),'') name,
        't3-thread://v2/'||json_extract(payload_json,'$.remoteChild.environmentId')
          ||'/'||json_extract(payload_json,'$.remoteChild.threadId') url
      FROM orchestration_v2_projection_subagents WHERE thread_id=?`,
      )
      .all(thread);
    const said = (rule: { find: string }, at: string, text: string) =>
      [...text.matchAll(new RegExp(rule.find, "g"))].map((match) => ({
        at,
        rule: rule.find,
        words: plain(match.groups),
      }));
    const named = (from: Rule["in"], at: string, text: string) =>
      rules
        .filter((rule) => rule.in === from)
        .flatMap(({ find, kind, how }) =>
          said({ find }, at, text).map((found) => ({
            ...found,
            kind,
            how,
            name: found.words.name,
            thread: null,
          })),
        );
    return {
      ...chat,
      chats: shown(chatLinks(db, thread, chat.began)),
      pulls: shown([
        ...chat.pulls,
        ...replies.flatMap(({ at, text }) => mentioned(at, text ?? "")),
        ...commands.flatMap(({ at, output }) =>
          mentioned(at, output ?? "").map((pull) => ({
            ...pull,
            printed: true as const,
          })),
        ),
      ]),
      issues: shown(
        commands.flatMap(({ at, tool, input, output }) =>
          tool
            ? []
            : issues.flatMap((rule) =>
                said(rule, at, input ?? "").map((found) => ({
                  ...found,
                  words: {
                    ...found.words,
                    ...plain(
                      new RegExp(rule.result).exec(output ?? "")?.groups,
                    ),
                  },
                })),
              ),
        ),
      ),
      uses: shown([
        ...helpers.map(
          ({ url, ...helper }): FoundUse => ({
            ...helper,
            words: url ? { url } : {},
          }),
        ),
        ...replies.flatMap(({ at, text }) => named("reply", at, text ?? "")),
        ...all.flatMap(({ at, input }) => named("code", at, input ?? "")),
        ...commands.flatMap(({ at, tool, input }) =>
          tool
            ? skillTool(at, tool, input ?? "{}")
            : (input ?? "")
                .split(/[;\n|]|&&/)
                .map((part) => part.trim())
                .filter((part) => reads.test(part))
                .flatMap((part) => [
                  ...skillsRead(at, part),
                  ...named("command", at, part),
                ]),
        ),
      ]),
    };
  } finally {
    db.close();
  }

  function shown<T>(items: T[]) {
    return without(hidden, items);
  }

  function mentioned(at: string, text: string): Pull[] {
    return [
      ...text.matchAll(
        /https:\/\/([\w.-]+)\/([\w-]+)\/([\w.-]+)\/(?:pulls?|issues)\/(\d+)/g,
      ),
    ]
      .filter(([, host, owner]) => forges[host] && owners.includes(owner))
      .map(([url, host, owner, name, number]) => ({
        url,
        host,
        repository: `${owner}/${name}`,
        number: Number(number),
        at,
        linked: null,
      }));
  }
}

const skill = (
  at: string,
  name: string,
  how: Use["how"],
  file: string,
): FoundUse => ({
  kind: "skill",
  name,
  how,
  at,
  rule: "skill",
  thread: null,
  words: { file },
});

const skillsRead = (at: string, text: string) =>
  [...text.matchAll(skillFile)].map(([file, , name]) =>
    skill(at, name, "read", file),
  );

function skillTool(at: string, tool: string, input: string) {
  const { skill: name, file_path: file } = JSON.parse(input) as Words;
  if (tool === "Skill") return name ? [skill(at, name, "used", "")] : [];
  return skillsRead(at, file ?? "");
}

const without = <T>(hidden: string[], items: T[]) =>
  items.filter((item) => {
    const text = JSON.stringify(item).toLowerCase();
    return !hidden.some((name) => text.includes(name.toLowerCase()));
  });

export function linked(thread: string, hidden: string[], path = statePath()) {
  const db = new Database(path, { readonly: true });
  try {
    const chat = linkedPulls(db, thread);
    return chat && { ...chat, pulls: without(hidden, chat.pulls) };
  } finally {
    db.close();
  }
}

function linkedPulls(db: Database, thread: string) {
  const chat = db
    .query<{ title: string; began: string; pulls: string | null }, [string]>(
      `SELECT title, created_at began,
      json_extract(payload_json,'$.pullRequests') pulls
    FROM orchestration_v2_projection_threads WHERE thread_id=?`,
    )
    .get(thread);
  if (!chat) return null;
  const pulls = (JSON.parse(chat.pulls ?? "[]") as Linked[])
    .filter((p) => ["agent", "created"].includes(p.source))
    .map(
      ({ linkedAt, snapshot, host, repository, number, url }): Pull => ({
        host,
        repository,
        number,
        url,
        at: linkedAt,
        attached: true,
        linked: snapshot && {
          title: snapshot.title,
          state: snapshot.state,
          ready: readiness(snapshot),
        },
      }),
    );
  return { ...chat, pulls };
}

function readiness(s: NonNullable<Linked["snapshot"]>) {
  if (
    s.state === "closed" ||
    s.state === "merged" ||
    s.isDraft ||
    s.mergeability === "conflicting" ||
    s.rebaseRequired ||
    (s.checksState != null && s.checksState !== "passing") ||
    (s.reviewDecision != null && s.reviewDecision !== "approved")
  )
    return false;
  return s.state === "open" &&
    s.mergeability === "mergeable" &&
    s.isDraft === false
    ? true
    : undefined;
}
