import type { Attention, Route } from "../session";

function record(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected a decision, trade-off or tenet record.");
  return value as Record<string, unknown>;
}

function text(field: string, value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 500)
    throw Error(`Give ${field} in 1 to 500 characters.`);
  return value.trim();
}

function judgment(value: unknown): NonNullable<Attention["judgment"]> {
  const { level, reason } = record(value);
  if (level !== "essential" && level !== "helpful" && level !== "low")
    throw Error("Estimate personal judgment as essential, helpful or low.");
  return { level, reason: text("judgment reason", reason) };
}

export function assess(value: unknown, route: Route, at: string): Attention {
  const data = record(value);
  const { level, priority, tradeoffs, tenets } = data;
  if (level !== "now" && level !== "later" && level !== "agent")
    throw Error("Choose now, later or agent.");
  if (route.owner !== (level === "agent" ? "agent" : "user"))
    throw Error(
      "Assess the current owner. Hand off a user decision first. Withdraw a mistaken request with evidence before assigning it to an agent.",
    );
  if (priority !== "high" && priority !== "normal" && priority !== "low")
    throw Error("Choose high, normal or low priority independently of timing.");
  if (!Array.isArray(tradeoffs) || !tradeoffs.length || !Array.isArray(tenets))
    throw Error("Compare the options and list the tenets you checked.");
  const references = tenets.map(
    (item: unknown): Attention["tenets"][number] => {
      const t = record(item);
      if (t.stance !== "supports" && t.stance !== "conflicts")
        throw Error("Use supports or conflicts for each tenet.");
      return {
        id: text("id", t.id),
        stance: t.stance,
        reason: text("reason", t.reason),
        source: text("source", t.source),
      };
    },
  );
  if (level === "agent" && data.reply !== undefined)
    throw Error("Do not suggest a user reply for an agent action.");
  const gap = data.gap === undefined ? undefined : text("gap", data.gap);
  if (!gap && !references.some((t) => t.stance === "supports"))
    throw Error("Cite a supporting tenet or describe the gap.");
  return {
    level,
    priority,
    ...(data.reply === undefined ? {} : { reply: text("reply", data.reply) }),
    ...(data.judgment === undefined
      ? {}
      : { judgment: judgment(data.judgment) }),
    ...(level === "now" ? { raised: route.attention?.raised ?? at } : {}),
    blocked: text("blocked", data.blocked),
    delay: text("delay", data.delay),
    recommendation: text("recommendation", data.recommendation),
    fallback: text("fallback", data.fallback),
    alternative: text("alternative", data.alternative),
    tradeoffs: tradeoffs.map((item: unknown) => {
      const t = record(item);
      return {
        axis: text("axis", t.axis),
        recommended: text("recommended", t.recommended),
        alternative: text("alternative", t.alternative),
      };
    }),
    tenets: references,
    ...(gap ? { gap } : {}),
  };
}
