import { spawn } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import type { ReadingPermit } from "@plane/application/ports";
import { command, inTemporaryFolder } from "./command";
import { records } from "./records";

export const askToRead: ReadingPermit = async (thread) => {
  const check = process.env.PLANE_MAY_READ ?? records().mayRead;
  if (check)
    await inTemporaryFolder((dir) =>
      command(["sh", "-c", `${check} "$1" >/dev/null`, "sh", thread], {
        dir,
        timeout: 90_000,
      }),
    );
};

export async function permittedTurns(thread: string, check: string) {
  const raw = await inTemporaryFolder(async (cwd) => {
    const child = spawn("sh", ["-c", `${check} "$1" --json`, "sh", thread], {
      cwd,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 90_000,
      killSignal: "SIGKILL",
    });
    const [output, [status]] = await Promise.all([
      text(child.stdout),
      once(child, "close"),
    ]);
    if (status !== 0) throw Error("Unable to verify visible turns");
    return JSON.parse(output) as unknown;
  });
  const path = raw as {
    thread: string;
    by_agent: boolean;
    stops: { id: string; at: string; hidden: boolean }[];
  };
  if (path.thread !== thread || path.by_agent !== false) return [];
  return path.stops
    .filter(
      (stop) =>
        stop.hidden === false &&
        typeof stop.id === "string" &&
        typeof stop.at === "string",
    )
    .map(({ id, at }) => ({ id, at }));
}
