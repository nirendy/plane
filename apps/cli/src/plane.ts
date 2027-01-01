#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import {
  nativeThread,
  acknowledge,
  reminder,
  reminderCounts,
  sessionKey,
} from "@plane/local/reminders";
import { parseArgs } from "node:util";
import { checklist, outline } from "@plane/application/outline";
import type { Mark } from "@plane/application/marks";
import { decisionEntries } from "@plane/domain/marks";
import { checkStates, type Session } from "@plane/domain/session";
import { feedback, localPath, update, watch } from "@plane/local/marks";
import { relatedTo } from "@plane/local/related";
import { exchange } from "./agent";

const usage = `Keep the path of this conversation while you work. The user and other agents read it.

plane shows the path
plane --session ID ...  Use the session ID from the reminder outside T3
plane unchanged  Confirm that this turn needs no update. This creates no item.
plane review  Show the current path, including every outstanding decision and its evidence
plane reviewed KEY  Record a completed check of that exact path and user turn, not agreement
plane reminders  Count reminders and responses on this computer
plane recover  Find unchecked requests in this conversation if it has no list yet
plane related "what you plan to do"
plane open "question" [--detour] [--under ID]
plane close ID "what you chose, over what, and why"
plane decision ID "decision title" ENTRIES_JSON
plane decisions [ID]  Read decision history with its sources
plane park ID "what would bring it back"
plane return ID
plane handoff ID "what the user must do" ASSESSMENT_JSON
plane assess ID ASSESSMENT_JSON
plane feedback [--all]  Count explicit feedback by month and judgment in this chat or across permitted local paths
plane revise ID "clearer question" "same action with context" ASSESSMENT_JSON
plane withdraw ID "evidence that the user no longer needs to act"
plane delegate ID THREAD "what to bring back"
plane project "Project / Part"
plane step ID main|side|other open|done "short label" "result or remaining work"
plane goal "what the user wants from this conversation"
plane want "what the user asked for"
plane check NUMBER ${checkStates.join("|")} "where the user can see it, what is missing, or why it was dropped"
Run related before you plan a change or choose an approach. It takes about 20 seconds and lists connected chats, open pull requests, earlier answers, decisions and patterns. Check what you use, and tell the user what changed your plan.
Open the main question of the conversation first. State the goal again when a request no longer fits it, and show the user the new words. A new question goes under the current one, so add --under root for a separate one.
Mark a new question, a choice, a detour or something the user must do. Skip routine tool calls.
Check the latest reply and live result first. Apply Pareto: hand off only actions the user alone must take. Use now only if an important outcome stops or waiting costs something. Use later if work can continue. For a safe default within your authority, assess an agent topic as agent instead. No assessment means not triaged, never urgent by default.
Before finishing a turn, check whether new evidence changes an outstanding decision. Update its requested action, recommendation, prepared replies, priority, trade-offs and applicable tenets together. Explain missing evidence. Never invent ratings or supporting principles.
Use review to inspect open decisions. Use revise for a corrected request and assessment together. Do not leave an instruction to merge when the recommendation is to wait. Name the blocker and who can clear it. Check shared and project tenets, not only rules naming this exact action. Update finished work and the current step before confirming the check. Only use reviewed with the key from review after comparing the path with the latest messages and results. An edit, reminder or unchanged is not a review.
Give the assessment with a new handoff, or assess an existing one without asking again. Changing urgency does not change the owner or grant approval.
ASSESSMENT_JSON: {"level":"now|later|agent","priority":"high|normal|low","judgment":{"level":"essential|helpful|low","reason":"what only the user knows or controls"},"reply":"exact suggested answer","blocked":"which outcome stops","delay":"cost of waiting","recommendation":"preferred choice","fallback":"without a reply","alternative":"other choice","tradeoffs":[{"axis":"what matters","recommended":"gain or cost","alternative":"gain or cost"}],"tenets":[{"id":"checked ID","stance":"supports|conflicts","reason":"why","source":"where to verify"}],"gap":"what the tenets leave open"}
Estimate judgment separately from priority and timing. Essential: a personal fact, preference or permission is indispensable. Helpful: the user's input could improve a safe default. Low: existing evidence usually settles it. Leave it out if unknown. A low estimate never grants permission.
For every user decision, give an exact editable "reply" recommending one action. For merges, recommend a specific merge or waiting. Use the same repository and number as the request. Recheck the draft after any revision. When only the user knows the answer, omit "reply" and give at least two neutral choices in "answers". Agreement covers only those words. Reconsider the suggestion after disagreement. Rework or withdraw a bad question. Neither means consent or the opposite choice.
Cite accepted tenets on both sides. Omit gap if none. If none apply use an empty list and explain the gap. Never invent a conflict.
For a diagram, compare at least two distinct benefits. Add "levels":{"recommended":"high","alternative":"low"} to each trade-off row, using low, medium or high for each option. High is always better: name the benefit (save money, not cost). Explain each rating in its cell. If the evidence does not support a comparison, omit levels on every row. Never score the user or infer consent.
Compare competing principles directly when they matter. Use the benefit as the axis, add "tenet" with the exact cited ID and rate how well each option serves it. On the citation, give "statement" for the verified wording, "reason" for this case and a direct source URL. Do not invent an opposing principle.
For user decisions, offer exact editable drafts in "answers":["Try one kiosk first.","Keep the current version."]. Give one to four distinct single lines of up to 500 characters each. Include meaningful alternatives when possible. Never turn an estimate into a personal claim, claim completion or broaden permission. Do not preselect a personal fact. A draft is not consent.
Make references clickable with optional "links":[{"label":"repo #4","url":"https://example.org/repo/pull/4"}]. Match the words in the question or request. Verify the destination; never guess a repository from its name.
Revise wording without asking again. For a different action, hand off again. Withdraw a mistaken or obsolete ask back to the agent, never an unanswered decision. Withdrawal is not approval. Close only what needs nothing more from anyone.
Start a handoff with the action. Ask for a merge in a sentence of its own, "Merge REPOSITORY #NUMBER.", so a reader can tell when it is done.
Add each thing the user asks you to build or change, in their words. It works only when they can use it today. An answer, a plan or an unmerged change is not enough. A rule for agents works only after you saw them follow it. Drop a request only when the user changed their mind.
The main agent maintains the path. Record the project, requests, corrections, decisions and remaining work as they change. No background reader fills gaps.
Use decision for a choice the user may need to revisit. Keep the same ID and title. Append material changes as they happen, or recover them from verified sources on request. Order entries by when they happened. State why the choice changed. Use decision and correction entries only for the user's own words. Record an agent recommendation as an option. Cite the exact turn or document for each entry. Use decisions to recover why a choice changed. In T3, get the message ID, source time and a short exact excerpt from the original message. Use a citation such as t3-citation://v1/ENV/THREAD/MESSAGE?text=Use+buttons&start=0&end=11&prefix=&suffix=. URL-encode each ID and query value. Set the entry time and text to the source time and exact excerpt.
ENTRIES_JSON: [{"at":"2026-01-02T16:30:00Z","kind":"goal|option|objection|correction|decision|evidence","by":"user|agent|external","text":"what changed and why","sources":[{"label":"source title","url":"https://example.org/discussion#turn-1"}]}]
Use a step for a major change of focus. It includes the current topic. Reuse the ID when you return. Check each request against the live result before you finish.`;

const args = process.argv.slice(2);
const explicit = args[0] === "--session";
const session = sessionKey(
  explicit
    ? args[1]
    : (process.env.PLANE_SESSION_ID ?? process.env.CODEX_THREAD_ID),
);
const [verb, ...rest] = args.slice(explicit ? 2 : 0);
try {
  if (explicit && !session) throw Error("Invalid session ID.");
  if (verb === "hook") {
    try {
      const result = reminder(JSON.parse(readFileSync(0, "utf8")));
      if (result) console.log(JSON.stringify(result));
    } catch {}
  } else if (verb === "reminders")
    console.log(JSON.stringify(reminderCounts()));
  else if (["read", "publish", "resume", "finish"].includes(verb))
    await exchange([verb, ...rest]);
  else if (verb === "watch") await watch();
  else if (verb === "update") await update(rest);
  else if (verb === "feedback") {
    const { values } = parseArgs({
      args: rest,
      options: { all: { type: "boolean" } },
    });
    console.log(
      JSON.stringify(
        await feedback(
          values.all ? undefined : (process.env.T3CODE_THREAD_ID ?? ""),
        ),
      ),
    );
  } else if (verb === "--help") console.log(usage);
  else {
    const t3 =
      process.env.T3CODE_THREAD_ID ||
      (explicit && session ? nativeThread(session) : undefined);
    const thread = t3 || session;
    if (!thread) throw Error("Use --session ID outside T3.");
    if (verb === "unchanged" && !rest.length) {
      acknowledge(session, t3, "unchanged");
      process.exit();
    }
    if (!t3 && (verb === "recover" || verb === "related"))
      throw Error("This command needs T3.");
    if (verb === "related") {
      console.log(await relatedLines(thread, rest.join(" ")));
      process.exit();
    }
    const path = localPath(thread, !t3);
    if (verb === "decisions") {
      if (rest.length > 1) throw Error(usage);
      const history = await path.history();
      const [id] = rest;
      const found = id ? history.filter((row) => row.id === id) : history;
      if (id && !found.length) throw Error(`Unknown decision: ${id}`);
      console.log(JSON.stringify(found, null, 2));
      process.exit();
    }
    if (verb === "review") {
      if (rest.length) throw Error(usage);
      const { session: current, key, decisions, links } = path.review();
      console.log(
        [
          current.title,
          ...outline(current),
          ...checklist(current),
          ...(current.steps ?? []).map(
            (step) =>
              `${step.id} | ${step.state} | ${step.label}: ${step.note}`,
          ),
          ...decisions,
          ...links.map((link) => `Recorded link: ${JSON.stringify(link)}`),
          `Review key: ${key}`,
        ].join("\n"),
      );
      process.exit();
    }
    if (verb === "reviewed") {
      if (rest.length !== 1) throw Error(usage);
      path.review(rest[0]);
      acknowledge(session, t3, "updated");
      console.log("Path review recorded. No decision was made.");
      process.exit();
    }
    if (verb === "recover") {
      if (rest.length) throw Error(usage);
      await path.recover();
    }
    const m = verb && verb !== "recover" ? parse(path.session()) : null;
    const s =
      m?.type === "decision"
        ? await path.recordDecision(m)
        : m
          ? path.save(m)
          : path.session();
    if (verb) {
      try {
        acknowledge(session, t3, "updated");
      } catch {}
    }
    console.log(
      s
        ? [
            `Project: ${s.group || "none"}`,
            ...outline(s),
            ...(s.steps ?? []).map((step) =>
              [step.id, step.role, step.state, step.label, step.note].join(
                " | ",
              ),
            ),
            ...checklist(s),
          ].join("\n")
        : usage,
    );
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

async function relatedLines(thread: string, words: string) {
  const { related, searched, problems } = await relatedTo(thread, words);
  return [
    `${related.length || "None"} of ${searched} fit, the most useful first.`,
    ...related.map(({ kind, text, where, why }) =>
      [`- ${why}`, `  ${kind}: ${text.slice(0, 300)}`, `  ${where}`].join("\n"),
    ),
    ...problems.map((problem) => `Not searched: ${problem.slice(0, 200)}`),
  ].join("\n");
}

function parse(s: Session | undefined): Mark {
  const { values, positionals: words } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: { under: { type: "string" }, detour: { type: "boolean" } },
  });
  if (verb !== "open" && Object.keys(values).length) throw Error(usage);
  const [first, second, third, fourth] = words;
  switch (`${verb} ${words.length}`) {
    case "open 1":
      return {
        type: "open",
        id: shortId(s, first),
        question: first,
        under: values.under ?? s?.focus ?? "root",
        detour: values.detour ?? false,
      };
    case "close 2":
      return { type: "close", id: first, outcome: second };
    case "decision 3":
      return {
        type: "decision",
        decision: first,
        title: second,
        entries: decisionEntries(JSON.parse(third) as unknown),
      };
    case "park 2":
      return { type: "park", id: first, until: second };
    case "return 1":
      return { type: "return", id: first };
    case "assess 2":
      return {
        type: "assess",
        id: first,
        attention: JSON.parse(second) as unknown,
      };
    case "handoff 3":
      return {
        type: "handoff",
        id: first,
        bring: second,
        attention: JSON.parse(third) as unknown,
      };
    case "handoff 2":
    case "revise 3":
      throw Error(
        'Include ASSESSMENT_JSON with an exact recommended "reply" or at least two neutral "answers" for facts only the user knows. See plane --help.',
      );
    case "revise 4":
      return {
        type: "revise",
        id: first,
        question: second,
        bring: third,
        attention: JSON.parse(fourth) as unknown,
      };
    case "withdraw 2":
      return { type: "withdraw", id: first, reason: second };
    case "delegate 3":
      return { type: "delegate", id: first, thread: second, bring: third };
    case "project 1":
      return { type: "project", name: first };
    case "step 5": {
      const [id, role, state, label, note] = words;
      if (
        !s ||
        !/^[a-z0-9-]{1,60}$/.test(id) ||
        (role !== "main" && role !== "side" && role !== "other") ||
        (state !== "open" && state !== "done") ||
        !label.trim() ||
        !note.trim()
      )
        throw Error(usage);
      const from = s.steps?.find((step) => step.id === id)?.from ?? null;
      const topics = s.focus === "root" ? [] : [s.focus];
      return {
        type: "steps",
        steps: [{ id, role, state, label, note, from, topics, visits: [] }],
      };
    }
    case "goal 1":
      return { type: "goal", goal: first };
    case "want 1":
      return { type: "want", label: first };
    case "check 3": {
      const state = checkStates.find((known) => known === second);
      if (!state) throw Error(`Use one of: ${checkStates.join(", ")}.`);
      return {
        type: "check",
        number: Number(first),
        check: { state, note: third },
      };
    }
    default:
      throw Error(usage);
  }
}

function shortId(s: Session | undefined, question: string) {
  const words = question.toLowerCase().match(/[a-z0-9]+/g) ?? ["topic"];
  const id = words.slice(0, 4).join("-").slice(0, 50);
  const taken = new Set(s?.topics.map((t) => t.id));
  let free = id;
  for (let n = 2; taken.has(free); n++) free = `${id}-${n}`;
  return free;
}
