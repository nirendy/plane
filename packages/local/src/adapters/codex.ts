import { join } from "node:path";
import type { SmallModel } from "@plane/application/ports";
import { command, inTemporaryFolder } from "./command";

const isolated = [
  "--ephemeral",
  "--ignore-user-config",
  "--skip-git-repo-check",
  "--no-subagents",
  ...["--web-search", "disabled"],
  ...["--sandbox", "read-only"],
  ...["shell_tool", "apps", "plugins"].flatMap((name) => ["--disable", name]),
  ...["--config", "project_doc_max_bytes=0"],
];

export const smallModel: SmallModel = (prompt, schema) =>
  inTemporaryFolder(async (dir) => {
    const shape = join(dir, "schema.json");
    const answer = join(dir, "answer.json");
    await Bun.write(shape, JSON.stringify(schema));
    await command(
      [
        "codex",
        "exec",
        ...isolated,
        ...["--model", "gpt-6.2-sol", "--effort", "low"],
        ...["--output-schema", shape, "--output-last-message", answer],
        "-",
      ],
      { dir, timeout: 90_000, input: prompt },
    );
    return (await Bun.file(answer).json()) as unknown;
  });
