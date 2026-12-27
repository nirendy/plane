import { command, inTemporaryFolder } from "./command";

export async function knownProjects() {
  const list = process.env.PLANE_PROJECTS;
  if (!list) return [];
  const text = await inTemporaryFolder((dir) =>
    command(["sh", "-c", list], { dir, timeout: 20_000 }),
  );
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[^:]+ \/ [^:]+: /.test(line));
}
