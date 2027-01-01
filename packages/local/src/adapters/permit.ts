import { execFile } from "node:child_process";
import { promisify } from "node:util";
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
    const { stdout } = await promisify(execFile)(
      "sh",
      ["-c", `${check} "$1" --json`, "sh", thread],
      {
        cwd,
        timeout: 90_000,
        killSignal: "SIGKILL",
        maxBuffer: 32 * 1024 * 1024,
      },
    ).catch(() => {
      throw Error("Unable to verify visible turns");
    });
    return JSON.parse(stdout) as unknown;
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
