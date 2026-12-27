import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heardMarks } from "@plane/application/listener";

export async function askSmallModel(prompt: string): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "plane-listen-"));
  try {
    const schema = join(dir, "schema.json");
    const answer = join(dir, "answer.json");
    await Bun.write(schema, JSON.stringify(heardMarks));
    const run = Bun.spawn(
      [
        "codex",
        "exec",
        "--ephemeral",
        "--ignore-user-config",
        "--skip-git-repo-check",
        "--no-subagents",
        "--web-search",
        "disabled",
        "--sandbox",
        "read-only",
        "--disable",
        "shell_tool",
        "--disable",
        "apps",
        "--disable",
        "plugins",
        "--config",
        "project_doc_max_bytes=0",
        "--model",
        process.env.PLANE_LISTENER || "gpt-6.2-sol",
        "--effort",
        "low",
        "--output-schema",
        schema,
        "--output-last-message",
        answer,
        "-",
      ],
      {
        cwd: dir,
        stdin: new Blob([prompt]),
        stdout: "ignore",
        stderr: "pipe",
        timeout: 90_000,
      },
    );
    const [problem, code] = await Promise.all([
      new Response(run.stderr).text(),
      run.exited,
    ]);
    if (code) throw Error(`Path not updated: ${problem.trim().slice(-300)}`);
    return (await Bun.file(answer).json()) as unknown;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
