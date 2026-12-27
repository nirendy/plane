export async function knownProjects(command = process.env.PLANE_PROJECTS) {
  if (!command) return [];
  const run = Bun.spawn(["sh", "-c", command], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 20_000,
  });
  const [text] = await Promise.all([
    new Response(run.stdout).text(),
    run.exited,
  ]);
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[^:]+ \/ [^:]+: /.test(line));
}
