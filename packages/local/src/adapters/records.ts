import { readFileSync } from "node:fs";

export type Rule = {
  kind: "workflow" | "skill" | "pattern" | "tenet";
  how: "used" | "read";
  in: "command" | "code" | "reply" | "tool";
  find: string;
  read?: string;
  url?: string;
};
export type Records = {
  owners: string[];
  hidden: string[];
  projects: Record<string, string>;
  shared: string[];
  forges: Record<string, string>;
  issues: { find: string; result: string; state: string; url?: string }[];
  uses: Rule[];
};

export function records(): Records {
  const file = process.env.PLANE_RECORDS;
  const known: Partial<Records> = file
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
    ...known,
  };
}
