type Source = { label: string; url: string };
type Authorship =
  | { kind: "decision" | "correction"; by: "user" }
  | {
      kind: "goal" | "option" | "objection" | "evidence";
      by: "user" | "agent" | "external";
    };
export type Entry = Authorship & {
  at: string;
  text: string;
  sources: Source[];
};
type SavedEntry = Entry & { proof?: string };

export type DecisionHistory = {
  id: string;
  title: string;
  entries: SavedEntry[];
};

export function appendDecision(
  histories: DecisionHistory[],
  id: string,
  rawTitle: string,
  entries: SavedEntry[],
) {
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(id))
    throw Error("Use a short decision ID such as choose-a-kiosk.");
  const title = statement("decision title", rawTitle);
  const previous = histories.find((row) => row.id === id);
  if (previous && previous.title !== title)
    throw Error(`Use the saved title for ${id}: ${previous.title}`);
  const before = previous?.entries ?? [];
  const seen = new Set(before.map((entry) => JSON.stringify(entry)));
  const added = entries.filter((entry) => {
    const key = JSON.stringify(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!added.length) return histories;
  const timeline = [...before, ...added].sort((a, b) =>
    a.at.localeCompare(b.at),
  );
  const history = { id, title, entries: timeline };
  return previous
    ? histories.map((row) => (row === previous ? history : row))
    : [...histories, history];
}

export function decisionEntries(value: unknown): Entry[] {
  if (!Array.isArray(value) || value.length === 0)
    throw Error("Give a non-empty list of decision history entries.");
  return value.map(readEntry);
}

function readEntry(value: unknown): Entry {
  const { at, kind, by, text, sources } = object(value);
  if (
    typeof at !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      at,
    ) ||
    !Number.isFinite(Date.parse(at))
  )
    throw Error("Give the source time in ISO 8601 with a time zone.");
  if (!Array.isArray(sources) || sources.length === 0)
    throw Error("Give at least one source for each history entry.");
  return {
    ...authorship(kind, by),
    at: new Date(at).toISOString(),
    text: statement("entry", text),
    sources: sources.map(source),
  };
}

function authorship(kind: unknown, by: unknown): Authorship {
  if (kind === "correction" || kind === "decision") {
    if (by !== "user")
      throw Error(
        "Only a user's correction or decision belongs in these entries.",
      );
    return { kind, by };
  }
  if (
    kind !== "goal" &&
    kind !== "option" &&
    kind !== "objection" &&
    kind !== "evidence"
  )
    throw Error(
      "Use goal, option, objection, correction, decision or evidence.",
    );
  if (by !== "user" && by !== "agent" && by !== "external")
    throw Error("Attribute each entry to user, agent or external.");
  return { kind, by };
}

function source(value: unknown): Source {
  const item = object(value);
  const label = statement("source label", item.label);
  const url = item.url;
  if (typeof url !== "string") throw Error("Give a source link.");
  if (/^t3-citation:\/\/v1\/[^\s]+$/.test(url)) return { label, url };
  if (
    !/^https?:\/\/[^\s@\\/?#]+(?:[/?#][^\s\\]*)?$/i.test(url) ||
    /^https?:\/\/app\.t3\.codes\.?(?:[/:?#]|$)/i.test(url)
  )
    throw Error(
      "Give a T3 message citation or an HTTP(S) document link without credentials.",
    );
  return { label, url };
}

function statement(field: string, value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 500)
    throw Error(`Give ${field} in 1 to 500 characters.`);
  return value.trim();
}

function object(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected a history entry or source object.");
  return value as Record<string, unknown>;
}
