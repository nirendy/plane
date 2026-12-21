# Using Plane

## Try a session

1. Pick an existing T3 thread and give its map a guiding question and group, or make an offline draft. Linking reads no transcript and sends nothing. The server reads project thread metadata with `t3 thread list` and omits child threads. Each thread has at most one map.
2. Explore a question. Looking around is distinct from choosing the focus. Correct an interpretation, move it to its actual parent, give it more or less importance, park it or confirm it. Undo is for the most recent local edit, not a model call. A human edit locks that topic against agent rewrites.
3. **Asking sends a real message to the linked T3 conversation**, using its existing model and permissions. It sends the selected question and nearby map context. For a first turn try: “Restate our purpose, separate the open questions and give each a next step. Which part are you unsure about?” The instruction is discussion-only, not a sandbox. Avoid simultaneous use of that thread in T3. The bridge checks for busy or waiting threads before sending. T3 can interpret a send as an answer if a new request appears between check and send.
4. The same agent returns an answer and a structured batch of changes using T3's `--output-schema` (requires `t3_submit_output`). No observer model. The map updates on each publish or completed response, not each token. The app rejects stale revisions, invalid branches and agent-confirmed decisions. Check T3 if the turn stalls or requires input. No automatic retries. The app does not watch ordinary messages sent outside Plane.

## Publishing from inside a linked T3 session

For a turn outside the app, an agent can use these local tools while the server is running. Use the current thread's own ID. Read the selected map first. Do not send a second prompt or use this alongside automatic structured submission on a Plane ask.

```sh
plane-agent read "$THREAD_ID"
# Replace revision with the revision just read; target is an existing topic id.
printf '%s' '{"revision":0,"target":"root","result":{"answer":"Which part needs clarification?","topics":[]}}' | plane-agent publish "$THREAD_ID"
```

`result` follows [output.json](../src/adapters/t3/output.json). Use stable, unique topic IDs. Supply full records for new or changed topics only. Never invent acceptance. State the source or identify the inference. Keep the original root and attach reframes as proposed ideas. Group by the question being answered, not by chronological order. Separate a tactic from a goal. Keep tangents parked when returning. If a revision conflicts, read again before proposing changes. The thread ID selects a map; it is not a credential.

## Privacy and storage

Binds only to 127.0.0.1. Trusted local processes can access the API. No remote access, user accounts, background startup, telemetry, or server-side model credentials. Only run on a trusted machine. SQLite stores the maps and local history unencrypted in `~/.local/share/plane/maps.sqlite`, outside the repo. T3 and the selected provider retain sent prompts according to their own settings. Stop the server before moving the database. `PLANE_HOME` selects a different data directory and `PLANE_PORT` a different port. Use the same port for the agent tool. The project folder for thread discovery is `PLANE_PROJECT` or the server working directory.

## Choosing the next move

Use a map for “why are we here?” and a list for “what needs my attention?” A question can need a personal answer, a fact check can belong to the agent, and a promising idea can remain outside the current goal. Scope inherits from the parent unless set explicitly; owner and revisit notes apply to one topic only. A local answer records a response, not agreement or authorization. Returning later is a saved condition, not a calendar reminder. Resuming an outside topic does not expand the goal. Explicitly change scope if you mean to include it.

- **Goal:** state the desired result and boundary. Define checks before comparing iterations. A check requires recorded evidence; only a person can credit one. A count of checks is not a percentage of the value achieved. Compare only runs with the same checks.
- **Coverage:** list requests from source messages independently of the map. Link each to the topic that represents it, or leave a gap. This measures links in a selected checklist, not automatic transcript recall, correctness, or completion. Empty lists are unmeasured. Maintain the checklist when scope changes. An answer can propose initial checklists, not replace existing ones.
- **Feedback loop:** test the same cases after one change. Check that suggestions do not become decisions, and that the main question survives a detour. Do not treat extra nodes as a win.

Adapted from Matt Pocock’s Wayfinder and Grilling (destination, scope, answerable questions) and Poteto’s Hillclimb and Explain the Number (explicit measurement and repeatable checks). Plane does not file a ticket for every thought, force a question round, schedule work, or start another model to rate answers.

## Orientation, replies and measurement agreements

Use `brief` in a map result for the active phase topic ID, a short status and one next move. Never infer a phase from the first open topic. `decisions` attach two or three options and their tradeoffs to a topic, with a zero-based recommendation. They do not create additional topic types. Ask the person only for judgment, not research. Keep a short answer up front and expand only on demand.

`reply` is an explicit send to an open user-owned ticket on a linked thread. It includes the selected ticket, map and exact reply. An agent answer is a receipt, not user approval or closure. Check the linked T3 thread before retrying a failed send. Offline drafts do not transmit replies.

A person agrees to the saved goal, scope, milestone labels and coverage definitions before entering evidence. Topic links and evidence can change without changing the baseline. To change definitions after agreement, start a revision: the previous evidence and definitions remain in history and new checks start uncredited. Ratings must come from the person. Agree on anchors and a review point in advance. A checklist link is not a quality judgment.

## Tickets and workstreams

Answer together sends a single turn to the parent. Only checked tickets are included; review their drafts before sending. A checked ticket without text shares the main answer. Replies can queue behind a running T3 turn; Plane allows one outstanding delivery per map and refuses known pending input requests. Only a response confirms receipt. A timeout does not prove rejection. Never automatically resend. If an agent has independently read a failed single reply, it can publish an acknowledgement with the exact `recoveredReply` text at the current revision and target. This is marked manual, not an automatic delivery.

CURRENT follows `brief.phase`, not selection or the number of running tasks. Work shows the status of the main thread and its non-archived descendants, not inferred phase assignments. The CLI omits delegated tasks. Optional local activity uses T3's version-dependent SQLite projection read-only, selecting titles, lineage and latest run status for linked roots every 10 seconds with clients connected. An unavailable projection does not block messaging. No child receives a parent ticket directly.

## Guided requests

The agent can supply one `brief.request` with `question`, `why`, `together` (other open user tickets) and optional `effort` for a task trial. `brief.nextTicket` is the lead. Next moves shows a single shared input above the collapsed backlog. Only the new response goes into the batch; other drafts are never read by the guided form. Effort is self-reported (1 effortless to 5 very difficult) separately from success. Trial history is a local observation, not milestone evidence, automatic approval or a score inferred from topic count. Submission records the trial before sending; if delivery fails, check the thread before retrying the saved ticket. Phase next steps are descriptions, not scheduled jobs.

Ticket replies use reply.json: only the goal, boundary, phase and selected questions/answers are sent. Shared answers are sent once. The response updates history and the brief, not the topic tree. Full map edits use Ask or explicit publish.

## Involvement

The session selector affects subsequent Plane asks and replies. Hands-on surfaces preferences; Checkpoints (default) defers preferences; Blockers only defers both preferences and checkpoints. A guided request marked blocker always surfaces. Deferred cards remain in Next moves. This changes conversation policy only, not execution permissions or T3 scheduling.

## Session handoff and safe points

While working through Plane, publish short results at milestones, rather than stopping to give a chat recap. Before the next unit of work and before a handoff, read the latest revision. No background runner or permission change is implied. Read only as much as needed:

```sh
plane-agent read "$THREAD_ID"                    # orientation + unread signals
plane-agent read "$THREAD_ID" since=12           # changes after revision 12
plane-agent read "$THREAD_ID" topic=steering     # one topic and immediate children
plane-agent read "$THREAD_ID" history=1          # newest 20 Plane events, not T3 transcript
plane-agent read "$THREAD_ID" history=1 before=20
plane-agent read "$THREAD_ID" --full             # only for full map reconciliation
```

Advance `since` to the last returned change revision while `more` is true. `reset` means the cursor predates change logging; take a fresh snapshot. Owners map topic IDs to responsible T3 thread IDs. Inherit the nearest explicit assignment, else the main conversation. Assigning ownership neither messages a child nor launches work. The main thread coordinates and receives steering.

Steer and Pause save the request locally first. T3 CLI queues a notification for a running turn; this is not an interrupt. An agent checking the context at a safe point can see it before that turn ends. A queued notification later seeing an already acknowledged signal must not repeat work. On delivery failure, read Plane from the linked conversation; no automatic resend. Check T3 for pending requests before sending (the CLI check is not atomic).

Publish `ack` with just the IDs actually read, and a short `result.answer` stating the effect. If pausing, stop opening work, finish or safely suspend the current unit, account for pending children, save artifacts, record gaps and a concrete restart step. Only then include `checkpoint` alongside `ack` and `result`:

```json
{
  "revision": 12,
  "target": "root",
  "ack": ["SIGNAL_ID"],
  "checkpoint": {
    "done": "Saved draft",
    "gaps": "Review outstanding",
    "next": "Review the draft"
  },
  "result": { "answer": "Saved for review.", "topics": [] }
}
```

Pause is cooperative, not a kill switch for T3 or its children. The server requires all pending signals read and a checkpoint to mark paused. Resume reopens the session without scheduling work. An ordinary ask uses the selected path and nearby questions, not the whole history.

## Continue across turns

Continue authorized work in the current turn first. A progress update is not a reason to stop. To cross a turn boundary, include a **top-level** `followUp: {"topic":"replay","task":"Compare the source detour to the mapped return path."}` in an agent publish. This is a real request to the same T3 thread, not an assignment to a child. Never schedule speculative, unapproved or repeated work. Only an open, in-scope agent topic is eligible. The server checks every 10 seconds even without a browser and dispatches only after T3 reports completion or idle. Pending permissions, errors, interruption and ambiguous delivery hold the task without retry. The local claim is durable, but T3's check and send are not atomic.

On wake, read the compact context and verify the current token and mode before acting. Finish via `publish` with `finishToken` at top level, target the scheduled topic, and report evidence or an exact blocker in `result`. Regular status publishes do not consume the task. A distinct successor can be armed in that same publish. A steering or pause request supersedes a pending wake; preserve remaining work in your checkpoint. Cancel clears tracking, not already running work. A sent notification does not prove completion. No automatic launch from arbitrary next-step text or deferred ideas.

### Queue and final review

An initial `followUp` can include a sibling `queue` array of up to 11 distinct additional `{topic,task}` pairs. Name only authorized in-scope agent work. Each receipt consumes its token and promotes the next eligible item automatically, including after a server restart. Pause, steering and cancellation leave outstanding work visible as set aside, never silently rearmed. If a route changes, rescope it before running; do not mistake paused or unrelated ideas for authorized work.

Before consuming the last token, read `remainingAgentTopics`. If independent work remains, do it or schedule the next scoped task. Otherwise the publish must include top-level `workReview`: one `{topic,state,reason}` per open in-scope agent topic. Use `verified` with evidence, `waiting` with an external event, or `blocked` with a concrete dependency. These are reports, not user approvals. The service validates coverage and presence of reasons, not the truth of a claim. The review is visible in the Agent strip. No automatic retry of a missing or uncertain report.

### Review loose ends

Use **Review loose ends** in the overview, or `v=moves&review=1` in the hash. This is a local inspection of all non-rejected open and parked topics (including parents), not just leaves. Suggestions use recorded evidence, replies, scope, responsibility and queue state. Inspect, draft a clarification or delegation, park with a revisit condition, or explicitly mark just that topic done. Opening review never asks a model, delegates, approves, or schedules anything. Drafts require a separate send. A parked topic is local backlog, not a GitHub issue.

When publishing a conversational blocker, `result.brief.request.independentTopics` can explicitly name unrelated in-scope agent topics allowed to continue. Unlisted queued work is set aside for reassessment. Default: no exception. The decision stays visible when the unrelated job finishes. This never overrides a T3 permission request, pending steering, pause or execution error.

### Needs you inbox

Publish a `brief.nextTicket` plus `brief.request` when a human decision is necessary. Use an open in-scope user-owned topic, a specific question, `why` explaining what depends on it, and `together: []` or related ticket IDs. Use `timing: "blocker"` only when the work cannot safely proceed. Test setup and agent-owned waiting states are not requests. The sidebar shows the head card per linked session, with blockers first. Opening a card switches to its originating conversation without sending anything. Within each session, a new lead ID queues a distinct decision; the same ID updates that card. A progress-only publish does not clear a pending decision. Confirmed delivery advances the queue without approval or resolution. This is not the T3 permissions inbox.

### Compact continuation

The notification contains only `plane-agent resume TOKEN`. The service validates the token, status, permissions-related session guards and scope before returning the task. The CLI shows only the next task, scope, revision, queue count or final review IDs. Recheck at safe points. Pipe JSON with `revision`, `answer`, `status`, `next` and when applicable `workReview` or `followUp` to `plane-agent finish TOKEN`. Stale or cancelled jobs cannot publish through this command. Detailed context is still available through `read` on demand.

### Path and context draft

`#s=SESSION&t=TOPIC&v=path` opens a route through existing parent links, not a second graph or a chronological reconstruction. Explore and Return change the preview endpoint; selecting a title changes inspection only. `end` records a different preview endpoint in the URL. Neither operation changes the agent focus. Choose **Path to here** in the tree inspector to anchor a route on a specific topic.

The map inspector and Path side exits share local branch choices. Auto keeps the route, current focus and scheduled items. It shows a brief for nearby branches and leaves parked, rejected and outside branches out by default. Keep includes descendants; Summarize substitutes the saved summary (or next step) for a subtree; Leave out omits the subtree. Descendant overrides and protected nodes take precedence. Controls, pending decisions and outstanding work remain in the draft. The preview is a topic-based draft, not a privacy filter or a token estimate; inspect it before copying. Choices stay in memory until reload. Nothing rewrites Freehand, starts a fork, sends a message or deletes history.

### Read-only Path export

In **Path → Context preview → Export JSON**, the browser downloads `plane-path-rREVISION.json` locally. The `plane.path.v1` snapshot contains `planeSessionId`, the map `revision`, nullable `threadId`, the root-to-destination `route`, actual `focus`, `topics` (only `id` and effective `mode`), and the exact preview `text`. The route is not a transcript cut point. Draft choices are browser-local, so different exports can share a map revision. Omitted topic IDs remain visible; review the text for sensitive references before sharing. The snapshot is not authorization to run work or edit context.

`fixtures/path-v1.json` is synthetic and generated from the actual download in the isolated UI test. From the project root, run `bun test tests/ui/navigation.test.ts -t 'path v1'` to compare it. Only set `WRITE_PATH_FIXTURE=1` to deliberately regenerate the fixture.
