import { helping, type Helper } from "@plane/domain/marks";
import type { Session } from "@plane/domain/session";

export function outline(
  s: Session,
  helpers: Helper[],
  under: string | null = null,
  depth = 0,
) {
  return s.topics
    .filter((t) => t.parent === under)
    .flatMap((t): string[] => {
      const waits = t.state === "open" && s.routes?.[t.id]?.owner === "user";
      const line = [
        `${"  ".repeat(depth)}${t.id}`,
        ...(t.id === s.focus ? ["current"] : []),
        t.parent ? t.state : "main question",
        ...(waits ? [`waits for the user: ${t.next}`] : []),
        ...(t.state === "open" ? helping(s, t.id, helpers) : []).map(
          (h) =>
            `helper "${h.title}" ${h.running ? "still works" : "finished"}`,
        ),
        t.question,
      ].join(" | ");
      return [line, ...outline(s, helpers, t.id, depth + 1)];
    });
}
