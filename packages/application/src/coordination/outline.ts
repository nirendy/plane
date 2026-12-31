import type { Session } from "@plane/domain/session";

export function outline(s: Session, under: string | null = null, depth = 0) {
  return s.topics
    .filter((t) => t.parent === under)
    .flatMap((t): string[] => {
      const waits = t.state === "open" && s.routes?.[t.id]?.owner === "user";
      const last =
        !waits &&
        t.state === "open" &&
        s.history.findLast(
          (h) => h.topic === t.id && !h.text.startsWith("[project] "),
        )?.text;
      const line = [
        `${"  ".repeat(depth)}${t.id}`,
        ...(t.id === s.focus ? ["current"] : []),
        t.parent ? t.state : "main question",
        ...(waits ? [`waits for the user: ${t.next}`] : []),
        ...(s.routes?.[t.id]?.attention?.level === "agent"
          ? ["agent handles"]
          : []),
        ...(last && last.startsWith("[withdraw] ") ? [last] : []),
        t.question,
      ].join(" | ");
      return [line, ...outline(s, t.id, depth + 1)];
    });
}

export function checklist({ requirements: rows = [] }: Session) {
  if (!rows.length) return [];
  const count = (state: string) =>
    rows.filter((r) => r.check?.state === state).length;
  return [
    `Asked for: ${count("works")} of ${rows.length - count("dropped")} work`,
    ...rows.map((r, i) =>
      [
        i + 1,
        r.check?.state ?? "not checked",
        r.label,
        ...(r.check ? [r.check.note] : []),
      ].join(" | "),
    ),
  ];
}
