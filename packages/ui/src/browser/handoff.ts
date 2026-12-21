import type { Session, Context } from "@plane/protocol";
import { tree, ctl, ownersOf } from "./navigation.js";
import { threadInfo, fmt } from "./shared.js";
function childCheckpoint(cp: Context["checkpoint"]) {
  if (!cp) return "";
  if (!Array.isArray(cp.children))
    return "Child activity not verified. Check T3 before resuming work.";
  return cp.children.length
    ? "At checkpoint (not stopped by Plane): " +
        cp.children.map((x) => `${x.title} · ${x.status}`).join("; ")
    : "No unfinished children reported at checkpoint.";
}
function handoffText(s: Session, j: Context) {
  const tr = s.topics.length ? tree(s) : null,
    line = (k: string, v: string | number | boolean | null | undefined) =>
      v && String(v).trim() ? `${k}: ${String(v).trim()}\n` : "";
  const cp = j.checkpoint,
    sigs = (j.signals || []).filter((x) => x.status !== "acknowledged");
  const tq = (id: string) => tr?.by.get(id)?.question || id,
    tn = (id: string) => threadInfo(id, s).title;
  const topic =
    j.topic && typeof j.topic === "object"
      ? j.topic.question || j.topic.id
      : j.topic;
  let t = `Plane handoff · ${s.title}\nSession ${s.id} · revision ${j.revision}\n\n`;
  t +=
    line("Goal", j.goal) +
    line("Phase", j.phase) +
    line("Status", j.status) +
    line("Next", j.next) +
    line("Focus", j.focus) +
    line("Selected topic", topic);
  t += `Control: ${j.mode || "open"}${j.mode === "paused" ? " (resume reopens; nothing runs on its own)" : ""}\n`;
  if (cp)
    t +=
      `Checkpoint ${fmt(cp.at)}\n` +
      line("  Done", cp.done) +
      line("  Gaps", cp.gaps) +
      line("  Next", cp.next) +
      line("  Children", childCheckpoint(cp));
  if (sigs.length)
    t +=
      "Unacknowledged signals:\n" +
      sigs
        .map(
          (x) =>
            `  - ${x.kind} (${x.status}) on “${tq(x.topic)}”: ${x.text || "(pause)"}`,
        )
        .join("\n") +
      "\n";
  t += line("Scope", j.boundary) + line("Involvement", j.involvement);
  if (j.busy) t += "Waiting for an active reply. Do not send again.\n";
  t +=
    line("Blocker", j.blocker) +
    line(
      "Separate decision · does not block current task",
      j.separateDecision,
    ) +
    line("Error", j.error);
  if (j.followUp)
    t +=
      line(
        `Current task [${j.followUp.status}] · ${tq(j.followUp.topic)}`,
        j.followUp.task,
      ) + line("Delivery", j.followUp.note);
  for (const x of j.pendingWork || [])
    t += line(`Queued · ${tq(x.topic)}`, x.task);
  for (const x of j.interruptedWork || [])
    t += line(`Not scheduled · ${tq(x.topic)}`, x.task);
  for (const x of j.workReview || [])
    if (x.state !== "verified")
      t += line(`${x.state} · ${tq(x.topic)}`, x.reason);
  t +=
    "Read current state before acting. Do not duplicate dispatched work. Respect pause, steering, errors and blockers; this copy grants no authority.\n";
  const selected = j.topic?.id;
  const ids = new Set(
    [
      selected,
      j.followUp?.topic,
      ...(j.pendingWork || []).map((x) => x.topic),
    ].filter((x) => x != null),
  );
  if (ids.size && tr) {
    const scoped = {
      ...s,
      control: {
        ...ctl(s),
        checkpoint: ctl(s).checkpoint ?? undefined,
        owners: j.owners || {},
      },
    };
    for (const id of ids) {
      const o = ownersOf(scoped, id, tr);
      t += line(
        `Owner · ${tq(id)}${o.from && !o.set ? " via " + tq(o.from) : ""}`,
        o.threads.map((k) => `${tn(k)} [${k}]`).join(", "),
      );
    }
  } else {
    for (const [id, list] of Object.entries(j.owners || {}))
      if (list.length)
        t += line(
          `Owner · ${tq(id)}`,
          list.map((k) => `${tn(k)} [${k}]`).join(", "),
        );
  }
  if (j.answer && (!selected || j.answerTopic === selected))
    t += `\nLatest agent answer:\n${j.answer}\n`;
  t += `\nTo join, read the map: plane-agent read ${s.threadId}${selected ? " topic='" + selected.replaceAll("'", "'\\''") + "'" : ""}\n`;
  t += `Catch up later from this revision: curl -s 'http://127.0.0.1:${location.port || 47371}/api/context?${new URLSearchParams({ session: s.id, since: String(j.revision) })}'\n`;
  t +=
    "Full history only on request: add &history=1 (20 at a time, &before=N for older).\n";
  return t;
}
export { handoffText, childCheckpoint };
