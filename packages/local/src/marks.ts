import { createHash } from "node:crypto";
import type { Database } from "bun:sqlite";
import { activeStep, reconcilePulls, type Work } from "@plane/application/work";
import { connectionsOf } from "@plane/application/connections";
import { paths, ticketFor, type Mark } from "@plane/application/marks";
import { recoverRequests } from "@plane/application/reader";
import {
  groupedRequests,
  pathView,
  waitingView,
} from "@plane/application/view";
import { projectsView, type Project } from "@plane/application/tasks";
import { consultations } from "./adapters/t3/consultations";
import {
  standaloneDecisionEntries,
  verifyDecisionEntries,
  readDecisionHistory,
} from "./adapters/t3/decision-history";
import { userMessages } from "./adapters/t3/chats";
import { smallModel } from "./adapters/codex";
import { glossaryBooks } from "./adapters/glossary";
import { sharedFiles } from "./adapters/files";
import {
  decisionReadAccess,
  decisionRequests,
} from "./adapters/decision-requests";
import { often } from "./adapters/forges";
import { askToRead } from "./adapters/permit";
import { describedProjects } from "./adapters/projects";
import { openStore, sqliteMemory, sqliteSessions } from "./adapters/sqlite";
import { records, visible } from "./adapters/records";
import {
  feedbackReport,
  lastHeard,
  endedSince,
  lastVisit,
  userTurns,
} from "./adapters/t3/runs";
import { discovery } from "./discovery";
import { promptTime } from "./reminders";
import { eachOf, workKeeper, type WorkKeeper } from "./work";

function evidence(
  sessions: ReturnType<ReturnType<typeof sqliteSessions>["sessions"]>,
  work: WorkKeeper,
) {
  const raw = sessions.flatMap((session) => {
    try {
      const found = work.of(session);
      return found ? [{ session, work: found }] : [];
    } catch (e) {
      console.error(`${session.threadId}: ${String(e)}`);
      return [];
    }
  });
  return reconcilePulls(raw);
}

type Review = { at: string; key: string };
const reviewKey = (id: string, revision: number, turn: string, work?: Work) =>
  createHash("sha256")
    .update(JSON.stringify([id, revision, turn, work?.links ?? []]))
    .digest("hex")
    .slice(0, 20);
const day = 86_400_000;
const quarter = 900_000;

export function localPath(thread: string, standalone = false) {
  const db = openStore(standalone ? "standalone" : "maps");
  const store = sqliteSessions(db);
  const path = paths(store);
  return {
    session: () => path.at(thread),
    history: () => readDecisionHistory(path.at(thread), standalone),
    async recordDecision(m: Extract<Mark, { type: "decision" }>) {
      const entries = standalone
        ? standaloneDecisionEntries(m.entries)
        : await verifyDecisionEntries(thread, m.title, m.entries);
      const saved = path.save(
        thread,
        { ...m, entries },
        {
          at: new Date().toISOString(),
          heard: null,
        },
      );
      if (!standalone) publishSaved(db);
      return saved;
    },
    review(expected?: string) {
      const memory = sqliteMemory(db);
      const result = db
        .transaction(() => {
          const session = path.at(thread);
          if (!session)
            throw Error(
              "No path to review. Do not create one just to record a check.",
            );
          if (session.control && session.control.mode !== "open")
            throw Error("This path is paused.");
          const turn = standalone
            ? promptTime(thread)
            : userTurns([thread]).get(thread);
          if (!turn)
            throw Error(
              "Cannot verify the latest user turn. No review recorded.",
            );
          const work = standalone
            ? undefined
            : evidence(store.sessions(), workKeeper(db)).find(
                (row) => row.session.id === session.id,
              )?.work;
          const key = reviewKey(session.id, session.revision, turn, work);
          if (expected !== undefined) {
            if (expected !== key)
              throw Error(
                "The path or user message changed. Run review again.",
              );
            memory.set(`review ${session.id}`, {
              key,
              at: new Date().toISOString(),
            });
          }
          const decisions = waitingView(session, work).map(
            ({ topic, request, attention }) =>
              JSON.stringify({ topic, request, attention: attention ?? null }),
          );
          return { session, key, decisions, links: work?.links ?? [] };
        })
        .immediate();
      if (expected !== undefined && !standalone) publishSaved(db);
      return result;
    },
    async recover() {
      const s = path.at(thread);
      if (!s) throw Error("Open the main question first.");
      if (s.requirements || s.agreedAt)
        throw Error("This path already has a list.");
      if (s.control && s.control.mode !== "open")
        throw Error("This path is paused.");
      await askToRead(thread);
      const next = await recoverRequests(s, userMessages(thread), smallModel);
      db.transaction(() => {
        if (store.latest(s.id)?.revision !== s.revision)
          throw Error("The path changed while it was read.");
        store.write(next, s);
      }).immediate();
      if (!standalone) publishSaved(db);
    },
    save(m: Mark) {
      const at = new Date().toISOString();
      const visit =
        !standalone && m.type === "steps"
          ? lastVisit({ thread, until: at })
          : null;
      if (m.type === "steps" && visit) {
        const visited = path
          .at(thread)
          ?.steps?.some(
            (step) => step.visits.at(-1)?.message === visit.message,
          );
        const start = visited ? { ...visit, at } : visit;
        m = {
          ...m,
          steps: m.steps.map((step) => ({ ...step, visits: [start] })),
        };
      }
      const saved = path.save(thread, m, {
        at,
        heard: standalone
          ? promptTime(thread)
          : lastHeard({
              thread,
              until: at,
              ...("id" in m ? ticketFor(path.at(thread), m.id) : {}),
            }),
      });
      if (!standalone) publishSaved(db);
      return saved;
    },
  };
}

export async function feedback(thread?: string) {
  if (thread === "")
    throw Error("Run this inside a T3 conversation or use --all.");
  if (!(process.env.PLANE_MAY_READ ?? records().mayRead)?.trim())
    throw Error("Configure a reading permit before counting feedback.");
  const db = openStore();
  try {
    const paths = sqliteSessions(db)
      .sessions()
      .filter((s) => s.threadId && (!thread || s.threadId === thread));
    const report = feedbackReport();
    let checked = 0;
    await eachOf(paths, async ({ threadId, control }) => {
      if (!threadId || (control && control.mode !== "open")) return;
      try {
        await askToRead(threadId);
      } catch {
        return;
      }
      report.include(threadId);
      checked++;
    });
    if (thread && !checked) throw Error("Cannot read feedback for this path.");
    return {
      checked,
      skipped: paths.length - checked,
      counts: report.counts(),
    };
  } finally {
    db.close();
  }
}

export async function watch() {
  const db = openStore();
  const work = workKeeper(db);
  await Promise.all([
    keepLinks(db, work),
    keepGlossaries(db),
    keepFiles(db, work),
    keepDecisionReads(db),
    keepStates(work),
  ]);
}

export async function update(threads: string[]) {
  const db = openStore();
  const store = sqliteSessions(db);
  const work = workKeeper(db);
  const until = new Date().toISOString();
  const count = { updated: 0, failed: 0 };
  await eachOf(store.sessions(), async ({ threadId: thread }) => {
    if (!thread || (threads.length && !threads.includes(thread))) return;
    try {
      await askToRead(thread);
      work.collect(thread, until);
      count.updated++;
    } catch (e) {
      count.failed++;
      console.error(`${thread}: ${String(e)}`);
    }
  });
  for (const problem of await work.refresh()) console.error(problem);
  await refreshProjects(db);
  const names = filesKeeper(db, work)();
  await publishGlossary(names);
  await discovery(db)(threads);
  console.log(JSON.stringify(count));
}

async function keepDecisionReads(db: Database) {
  const read = decisionRequests(db);
  for (;;) {
    await read().catch(() =>
      console.error("Could not process decision history requests."),
    );
    await Bun.sleep(1_000);
  }
}

async function keepStates(work: WorkKeeper) {
  for (;;) {
    for (const problem of await work.refresh()) console.error(problem);
    await Bun.sleep(often);
  }
}

const descriptions = "project descriptions";
async function refreshProjects(db: Database) {
  if (!process.env.PLANE_PROJECTS) return;
  const projects = await describedProjects();
  sqliteMemory(db).set(descriptions, projects);
}

export function publishSaved(db: Database) {
  try {
    filesKeeper(db)();
  } catch (e) {
    console.error(
      `Saved in Plane, but could not refresh shared views: ${String(e)}`,
    );
  }
}

async function publishGlossary(names: Set<string>) {
  const save = sharedFiles();
  try {
    const glossary = await glossaryBooks(records(), names);
    save.glossary(JSON.stringify(glossary));
  } catch {
    save.glossary();
    console.error("Could not refresh glossary hints.");
  }
}

async function keepFiles(db: Database, work: WorkKeeper) {
  const save = filesKeeper(db, work);
  let again = 0;
  let published = "";
  let publishing = false;
  for (;;) {
    if (Date.now() >= again) {
      again = Date.now() + quarter;
      await refreshProjects(db).catch((e: unknown) =>
        console.error(`Projects: ${String(e)}`),
      );
    }
    try {
      const names = save();
      const key = JSON.stringify([again, ...[...names].sort()]);
      if (!publishing && published !== key) {
        publishing = true;
        published = key;
        void publishGlossary(names)
          .catch((e: unknown) => console.error(String(e)))
          .finally(() => {
            publishing = false;
          });
      }
    } catch (e) {
      console.error(`Shared views: ${String(e)}`);
    }
    await Bun.sleep(3_000);
  }
}

function filesKeeper(db: Database, work?: WorkKeeper) {
  const store = sqliteSessions(db);
  const save = sharedFiles();
  const seen = new Map<string, string>();
  const { hidden } = records();
  const permitted = (name: string) => visible(hidden, name);
  const scopes = new Map<string, string[]>();
  let names = new Set<string>();
  const memory = sqliteMemory(db);
  let shown = "";
  let waitingFor = "";
  return db.transaction(publish).immediate;
  function publish() {
    const projects = memory.get<Project[]>(descriptions) ?? [];
    const catalog = JSON.stringify(projects);
    const sessions = store.sessions();
    try {
      const byThread = new Map(sessions.map((s) => [s.threadId, s]));
      const links = consultations().map((link) => {
        const source = byThread.get(link.source);
        return { ...link, step: source ? activeStep(source)(link.at) : null };
      });
      save.consultations(JSON.stringify(links));
    } catch (e) {
      console.error(`Consultations: ${String(e)}`);
    }
    const reviews = new Map(
      sessions.flatMap((s) => {
        const review = memory.get<Review>(`review ${s.id}`);
        return review && s.threadId ? [[s.threadId, review] as const] : [];
      }),
    );
    const turns = userTurns([...reviews.keys()]);
    const decisionReads = decisionReadAccess();
    const mailbox = decisionReads ? JSON.stringify(decisionReads) : "";
    const versionOf = (s: (typeof sessions)[number]) =>
      `${s.revision} ${work?.version() ?? 0} ${reviews.get(s.threadId ?? "")?.at ?? ""} ${turns.get(s.threadId ?? "") ?? ""} ${s.decisionHistory?.length ? mailbox : ""}`;
    const stale = sessions.filter(
      (s) => s.threadId && seen.get(s.id) !== versionOf(s),
    );
    const current = sessions
      .filter((s) => s.threadId)
      .map((s) => s.id + ":" + versionOf(s))
      .join(" ");
    if (current === waitingFor && shown === catalog && !stale.length)
      return names;
    const chats = evidence(sessions, workKeeper(db));
    const workOf = new Map(chats.map((chat) => [chat.session.id, chat.work]));
    try {
      save.waiting(
        JSON.stringify([
          ...groupedRequests(chats).flatMap(({ asks }) =>
            asks.map(({ ticket }) => ticket),
          ),
          ...sessions.flatMap((s) => (workOf.has(s.id) ? [] : waitingView(s))),
        ]),
      );
      waitingFor = current;
    } catch (e) {
      console.error(`What waits for the user: ${String(e)}`);
    }
    const connections = connectionsOf(chats);
    for (const s of stale) {
      const thread = s.threadId ?? "";
      const review = reviews.get(thread);
      const turn = turns.get(thread);
      const view = {
        ...pathView(s, workOf.get(s.id), connections(thread)),
        ...(s.decisionHistory?.length && decisionReads
          ? { decisionReads }
          : {}),
        ...(review
          ? {
              reviewedAt: review.at,
              reviewOutdated: turn
                ? review.key !==
                  reviewKey(s.id, s.revision, turn, workOf.get(s.id))
                : undefined,
            }
          : {}),
      };
      try {
        view.glossary.project = view.glossary.project.filter(permitted);
        for (const visit of view.glossary.visits)
          visit.scopes = visit.scopes.filter(permitted);
        save.path(thread, JSON.stringify(view));
        scopes.set(s.id, [
          ...view.glossary.project,
          ...view.glossary.visits.flatMap((v) => v.scopes),
        ]);
        seen.set(s.id, versionOf(s));
      } catch (e) {
        console.error(`${thread}: ${String(e)}`);
      }
    }
    try {
      const pending = sessions.flatMap((session) =>
        workOf.has(session.id) || !waitingView(session).length
          ? []
          : [
              {
                session,
                work: {
                  title: session.topics[0].question,
                  links: [],
                  uses: [],
                  chats: [],
                },
              },
            ],
      );
      save.projects(
        JSON.stringify(projectsView([...chats, ...pending], projects)),
      );
      shown = catalog;
    } catch (e) {
      console.error(`Open tasks: ${String(e)}`);
    }
    names = new Set(
      sessions.flatMap((s) =>
        s.threadId && (!s.control || s.control.mode === "open")
          ? (scopes.get(s.id) ?? [])
          : [],
      ),
    );
    return names;
  }
}

async function keepLinks(db: Database, work: WorkKeeper) {
  const store = sqliteSessions(db);
  const failed = new Map<string, { again: number; wait: number }>();
  for (;;) {
    const tracked = new Set(store.sessions().map((s) => s.threadId));
    for (const turn of endedSince(new Date(Date.now() - day).toISOString())) {
      if (!tracked.has(turn.thread) || work.until(turn.thread) === turn.until)
        continue;
      const last = failed.get(turn.thread);
      if (last && Date.now() < last.again) continue;
      try {
        await askToRead(turn.thread);
        work.collect(turn.thread, turn.until);
        failed.delete(turn.thread);
      } catch (e) {
        console.error(`${turn.thread}: ${String(e)}`);
        const wait = Math.min((last?.wait ?? 30_000) * 2, day);
        failed.set(turn.thread, { again: Date.now() + wait, wait });
      }
    }
    await Bun.sleep(10_000);
  }
}

async function keepGlossaries(db: Database) {
  const discover = discovery(db);
  for (;;) {
    await discover().catch(() =>
      console.error("Cannot refresh glossary reads."),
    );
    await Bun.sleep(10_000);
  }
}
