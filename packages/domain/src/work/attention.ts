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
        ...(t.statement === undefined
          ? {}
          : { statement: text("tenet statement", t.statement) }),
      };
    },
  );
  if (level === "agent" && data.reply !== undefined)
    throw Error("Do not suggest a user reply for an agent action.");
  const choices =
    data.answers === undefined ? undefined : answers(data.answers, level);
  if (
    level !== "agent" &&
    data.reply === undefined &&
    (choices?.length ?? 0) < 2
  )
    throw Error(
      'Give an exact recommended "reply" or at least two neutral "answers" for facts only the user knows. A draft is not consent.',
    );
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
    tradeoffs: comparisons(tradeoffs, references),
    ...(data.links === undefined ? {} : { links: links(data.links) }),
    ...(choices ? { answers: choices } : {}),
    tenets: references,
    ...(gap ? { gap } : {}),
  };
}

function rating(value: unknown): TradeoffLevel {
  if (value === "low" || value === "medium" || value === "high") return value;
  throw Error("Use low, medium or high for each trade-off rating.");
}

function links(value: unknown) {
  if (!Array.isArray(value)) throw Error("Give a list of decision links.");
  const labels = new Set<string>();
  return value.map((v: unknown) => {
    const item = record(v);
    const label = text("link label", item.label);
    const url = text("link URL", item.url);
    if (!/^https?:\/\/[^\s@\\/?#]+(?:[/?#][^\s\\]*)?$/i.test(url))
      throw Error("Give an HTTP or HTTPS link without credentials.");
    if (labels.has(label.toLowerCase()))
      throw Error("Use distinct link labels.");
    labels.add(label.toLowerCase());
    return { label, url };
  });
}

function comparisons(
  items: unknown[],
  references: Attention["tenets"],
): Attention["tradeoffs"] {
  const rows = items.map((item) => {
    const t = record(item);
    const tenet =
      t.tenet === undefined ? undefined : text("axis tenet", t.tenet);
    if (tenet && references.filter((ref) => ref.id === tenet).length !== 1)
      throw Error("Match each principle axis to exactly one cited tenet ID.");
    const row = {
      ...(tenet ? { tenet } : {}),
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

function answers(value: unknown, level: Attention["level"]) {
  if (level === "agent")
    throw Error("Only prepare answers for a user decision.");
  if (!Array.isArray(value) || !value.length || value.length > 4)
    throw Error("Give one to four prepared answers.");
  const seen = new Set<string>();
  return value.map((item: unknown) => {
    const answer = text("answer", item);
    if (answer !== item || /[\p{Cc}\u2028\u2029]/u.test(answer))
      throw Error("Keep each answer on one line without outer spaces.");
    const key = answer.toLowerCase().replace(/\s+/gu, " ");
    if (seen.has(key)) throw Error("Give distinct answers.");
    seen.add(key);
    return answer;
  });
}
