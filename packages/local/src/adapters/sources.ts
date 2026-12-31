import {
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename } from "node:path";
import { command, inTemporaryFolder } from "./command";
import type { Rule } from "./records";
import { dataFolder } from "./sqlite";

const age = 6 * 3_600_000;
export const secret =
  /-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk-|ghp_|gho_|github_pat_|xox[baprs]-|AKIA|AIza|glpat-|eyJ)[\w-]{14,}|(?:password|passphrase|token|api[_-]?key|secret)["']?\s*[:=]\s*["']?[\w+/-]{16,}/i;

export function sources() {
  const made = `${dataFolder()}/sources`;
  mkdirSync(made, { recursive: true, mode: 0o700 });
  const folder = realpathSync(made);
  const again = new Map<string, number>();
  const at = ({ kind }: Rule, name: string) =>
    `${folder}/${kind}-${name.replace(/[^\w.-]+/g, "-")}.md`;
  return {
    file(this: void, rule: Rule, name: string) {
      const file = at(rule, name);
      return existsSync(file) ? file : null;
    },
    async refresh(
      this: void,
      rule: Rule,
      name: string,
      path: string,
      seen: string,
    ) {
      const file = at(rule, name);
      if (!rule.read) return;
      if (existsSync(file) && Date.now() - statSync(file).mtimeMs < age) return;
      const source = `${file} ${seen}`;
      if (Date.now() < (again.get(source) ?? 0)) return;
      again.set(source, Date.now() + age);
      const text = await reads(rule.read, path, seen);
      if (!text.trim()) return;
      if (secret.test(text)) return rmSync(file, { force: true });
      rmSync(`${file}.new`, { force: true });
      writeFileSync(`${file}.new`, text, { mode: 0o600 });
      renameSync(`${file}.new`, file);
    },
  };
}

export const reads = (how: string, ...words: string[]) =>
  inTemporaryFolder((dir) =>
    command(["sh", "-c", how, "sh", ...words], { dir, timeout: 30_000 }),
  );

export function skillFile(name: string, read = "") {
  const own = name.replace(/^.*:/, "");
  const home = homedir();
  return (
    [
      read.replace(/^~/, home),
      `${home}/.claude/skills/${own}/SKILL.md`,
      `${home}/.agents/skills/${own}/SKILL.md`,
    ].find(
      (file) =>
        file.startsWith("/") &&
        basename(file) === "SKILL.md" &&
        existsSync(file),
    ) ?? null
  );
}
