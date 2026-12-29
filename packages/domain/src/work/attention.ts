import type { Attention, Route, TradeoffLevel } from "../session";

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
  const gap = data.gap === undefined ? undefined : text("gap", data.gap);
  if (!gap && !references.some((t) => t.stance === "supports"))
    throw Error("Cite a supporting tenet or describe the gap.");
  return {
    level,
    priority,
    ...(level === "now" ? { raised: route.attention?.raised ?? at } : {}),
    blocked: text("blocked", data.blocked),
    delay: text("delay", data.delay),
    recommendation: text("recommendation", data.recommendation),
    fallback: text("fallback", data.fallback),
    alternative: text("alternative", data.alternative),
    tradeoffs: comparisons(tradeoffs),
    tenets: references,
    ...(gap ? { gap } : {}),
  };
}

function rating(value: unknown): TradeoffLevel {
  if (value === "low" || value === "medium" || value === "high") return value;
  throw Error("Use low, medium or high for each trade-off rating.");
}

function comparisons(items: unknown[]): Attention["tradeoffs"] {
  const rows = items.map((item) => {
    const t = record(item);
    const row = {
      axis: text("axis", t.axis),
      recommended: text("recommended", t.recommended),
      alternative: text("alternative", t.alternative),
    };
    if (t.levels === undefined) return row;
    const levels = record(t.levels);
    return {
      ...row,
      levels: {
        recommended: rating(levels.recommended),
        alternative: rating(levels.alternative),
      },
    };
  });
  if (rows.some((row) => "levels" in row)) {
    const axes = new Set(
      rows.map((row) => row.axis.toLowerCase().replace(/\s+/g, " ")),
    );
    if (
      rows.length < 2 ||
      axes.size !== rows.length ||
      rows.some((row) => !("levels" in row))
    )
      throw Error(
        "For a diagram, rate both options on every row with at least two distinct headings. Otherwise omit levels.",
      );
  }
  return rows;
}
