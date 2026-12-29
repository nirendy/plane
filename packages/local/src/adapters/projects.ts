import type { Project } from "@plane/application/tasks";
import { command, inTemporaryFolder } from "./command";

export const knownProjects = async () =>
  (await listed()).filter((line) => part.test(line));

export async function describedProjects(): Promise<Project[]> {
  const lines = await listed();
  const parts = lines.flatMap((line) => {
    const [, project, name, about] = part.exec(line) ?? [];
    return project ? [{ project, name, about }] : [];
  });
  return [...Map.groupBy(parts, (p) => p.project)].map(([name, own]) => {
    const start = `${name} · `;
    const goal = lines.find((line) => line.startsWith(start)) ?? start;
    return {
      name,
      goal: goal.slice(start.length),
      parts: own.map(({ name, about }) => ({ name, about })),
    };
  });
}

const part = /^([^:]+) \/ ([^:]+): (.+)$/;

async function listed() {
  const list = process.env.PLANE_PROJECTS;
  if (!list) return [];
  const text = await inTemporaryFolder((dir) =>
    command(["sh", "-c", list], { dir, timeout: 20_000 }),
  );
  return text.split("\n").map((line) => line.trim());
}
