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
