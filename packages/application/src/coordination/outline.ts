import { trail } from "@plane/domain/marks";
import type { Session } from "@plane/domain/session";

export function outline(s: Session) {
  return s.topics
    .map((t) => {
      const waits = t.state === "open" && s.routes?.[t.id]?.owner === "user";
      return [
        `${"  ".repeat(trail(s, t.id).length - 1)}${t.id}`,
        ...(t.id === s.focus ? ["current"] : []),
        t.parent ? t.state : "main question",
        ...(waits ? [`waits for the user: ${t.next}`] : []),
        t.question,
      ].join(" | ");
    })
    .join("\n");
}
