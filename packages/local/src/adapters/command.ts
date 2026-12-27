import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function inTemporaryFolder<T>(work: (dir: string) => Promise<T>) {
  const dir = mkdtempSync(join(tmpdir(), "plane-"));
  try {
    return await work(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function command(
  args: string[],
  {
    dir,
    timeout,
    input = "",
  }: { dir: string; timeout: number; input?: string },
) {
  const said = Bun.file(join(dir, "stdout"));
  const problem = Bun.file(join(dir, "stderr"));
  const run = Bun.spawn(args, {
    cwd: dir,
    stdin: new Blob([input]),
    stdout: said,
    stderr: problem,
    timeout,
    killSignal: "SIGKILL",
  });
  if (await run.exited)
    throw Error(
      `${args[0]} failed: ${(await problem.text()).trim().slice(-300)}`,
    );
  return said.text();
}
