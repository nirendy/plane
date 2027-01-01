import { existsSync, readFileSync } from "node:fs";
import { dataFolder } from "./sqlite";

export type Rule = {
  kind: "workflow" | "skill" | "pattern" | "tenet";
  how: "used" | "read";
  in: "command" | "code" | "reply" | "tool";
  find: string;
  read?: string;
  url?: string;
};
export type Offer = { kind: string; list: string };
export type Records = {
  controls?: { inbox: string; devices: string[] };
  glossary?: {
    space: string;
    root: string;
    global: string;
    discover?: boolean;
    lookups?: Record<string, string>;
    reasons?: { shared: string; url?: string };
    aliases?: Record<string, string>;
  };
  owners: string[];
  hidden: string[];
  projects: Record<string, string>;
  shared: string[];
  forges: Record<string, string>;
  issues: { find: string; result: string; state: string; url?: string }[];
  uses: Rule[];
  offers: Offer[];
  mayRead: string;
};

export function records(): Records {
  const file = process.env.PLANE_RECORDS ?? `${dataFolder()}/records.json`;
  const known: Partial<Records> = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : {};
  return {
    owners: [],
    hidden: [],
    projects: {},
    shared: [],
    forges: {},
    issues: [],
    uses: [],
    offers: [],
    mayRead: "",
    ...known,
  };
}

export function visible(hidden: string[], value: unknown) {
  const text = JSON.stringify(value).toLowerCase();
  return !hidden.some((name) => text.includes(name.toLowerCase()));
}
