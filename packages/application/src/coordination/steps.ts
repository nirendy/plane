import type { Step } from "@plane/domain/session";
import type { Said } from "../ports";

const text = { type: "string" };
const words = {
  id: text,
  label: text,
  note: text,
  role: { type: "string", enum: ["main", "side", "other"] },
  from: text,
  state: { type: "string", enum: ["done", "open"] },
  visits: { type: "array", items: { type: "integer" } },
  topics: { type: "array", items: text },
};
export const stepSchema = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: Object.keys(words),
    properties: words,
  },
};
type Answered = Omit<Step, "visits"> & { visits: number[] };

export const stepRules = `Steps are the few large parts of the conversation, so the user sees at once how it went. Each step holds many messages and topics.
- role main: a step toward the one goal of the conversation. A sub-goal is not a new goal: it is a main step. A long conversation has 4 to 8 main steps, a short one has 1 to 3. Join neighbours that led to one result. When the goal is not reached, the last main step names what is still left: a decision, a try or a part that nobody started. It is open.
- role side: a side way that left the main line, such as a repair, a cleanup or another idea. from is the id of the main step it left. It is done when it was finished. It is open when it was left, set aside or still waits for someone. Name only side ways the user would remember, usually 0 to 4. When the user raised things that nobody picked up, gather them in one open side step.
- role other: a goal of its own that does not serve the goal of the conversation. It is rare. Before you use it, ask whether the user would have asked for it in a new conversation.
- A conversation without a goal is fine. Its steps are what it was about.
- label names the thing itself in 1 to 3 simple words that the user would use, such as "New hose". Do not start it with a verb. Never use "and", "phase", "work" or a general word such as "Improvements".
- note says in one short sentence, at most 100 characters, what came out of it or what still waits. Address the user as "you", but do not start every note with it. Quote a few of their words when those words turned the conversation.
- from is an empty text for main and other.
- visits are the numbers of the user messages where the conversation turned to this step: the first one, and each later return after another step. It has no numbers only when the step was not reached yet.
- id is a short name such as pick-a-hose.
- A main step is done as soon as the conversation moved on to the next one. Only the last main step can be open. Something large that still waits from an earlier step is a side way.`;

export const stepsNow = (steps: Step[] = []) =>
  steps
    .map((s) =>
      [
        s.id,
        s.role,
        ...(s.from ? [`from ${s.from}`] : []),
        s.state,
        `last at message ${s.visits.at(-1)?.message ?? "none"}`,
        s.label,
        s.note,
        `topics: ${s.topics.join(", ")}`,
      ].join(" | "),
    )
    .join("\n") || "None yet.";

export function stepsIn(answer: unknown, said: Said[]): Step[] {
  if (!answer || typeof answer !== "object" || !("steps" in answer)) return [];
  if (!Array.isArray(answer.steps) || !answer.steps.every(isAnswered))
    throw Error("The small model did not answer with steps.");
  const times = new Map(said.map(({ number, at }) => [number, at]));
  return answer.steps
    .map((step) => ({
      ...step,
      visits: step.visits.flatMap((message) => {
        const at = times.get(message);
        return at ? [{ message, at }] : [];
      }),
    }))
    .filter((step) => step.visits.length || step.state === "open");
}

function isAnswered(value: unknown): value is Answered {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.entries(words).every(([name, { type }]) => {
      const word: unknown = Reflect.get(value, name);
      return type === "array" ? Array.isArray(word) : typeof word === type;
    })
  );
}
