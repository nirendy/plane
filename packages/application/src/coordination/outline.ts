import type { Session } from "@plane/domain/session";

export function outline(s: Session, under: string | null = null, depth = 0) {
  return s.topics
    .filter((t) => t.parent === under)
    .flatMap((t): string[] => {
      const waits = t.state === "open" && s.routes?.[t.id]?.owner === "user";
      const line = [
        `${"  ".repeat(depth)}${t.id}`,
        ...(t.id === s.focus ? ["current"] : []),
        t.parent ? t.state : "main question",
        ...(waits ? [`waits for the user: ${t.next}`] : []),
        t.question,
      ].join(" | ");
      return [line, ...outline(s, t.id, depth + 1)];
    });
}
