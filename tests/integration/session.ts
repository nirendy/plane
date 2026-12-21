import type { Session } from "@plane/protocol";
import { expect } from "bun:test";
import { serve, type LocalOptions } from "@plane/local";
import { Database } from "bun:sqlite";
export function isolatedSession(
  threadId: string,
  readActivity: LocalOptions["readActivity"] = () => null,
  receipt?: Promise<void>,
) {
  const sent: string[] = [];
  const app = serve({
    port: 0,
    db: new Database(":memory:"),
    readActivity,
    bridge: {
      threads: async () => [{ id: threadId, title: "Fixture" }],
      ask: async () => {
        throw Error("Unexpected reply");
      },
      async signal({ main, recipient, message }) {
        expect({ main, recipient }).toEqual({
          main: threadId,
          recipient: threadId,
        });
        sent.push(message);
        if (receipt) await receipt;
        return "queued";
      },
    },
  });
  return { ...app, sent };
}
export async function sessionResponse(response: Response) {
  const value: unknown = await response.json();
  if (
    response.ok &&
    (!value ||
      typeof value !== "object" ||
      !("id" in value) ||
      !("revision" in value))
  )
    throw Error("Expected session");
  return value as Session;
}
