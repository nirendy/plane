#!/usr/bin/env bun

const [, , command, threadId] = process.argv;
const base = `http://127.0.0.1:${Number(process.env.PLANE_PORT || 47371)}/api`;
if (command === "resume" || command === "finish") {
  const token = threadId;
  if (!token) throw Error("Expected continuation token.");
  const res = await fetch(
    `${base}/context?${new URLSearchParams({ continuation: token })}`,
  );
  const job = await res.json();
  if (!res.ok || job.stop || !job.task) {
    console.log("Stop: task inactive, blocked or stale.");
    process.exit(command === "resume" ? 0 : 1);
  }
  if (command === "resume") {
    const { threadId: _thread, ...brief } = job;
    console.log(JSON.stringify(brief));
    console.log(
      `Existing permissions only. Recheck resume at safe points. Report in Plane, not chat: plane-agent finish ${token} via stdin {revision,answer,status,next${job.review ? ",workReview:[{topic,state:verified|waiting|blocked,reason}] for each review ID, or followUp:{topic,task} if work remains" : ""}}.`,
    );
    process.exit(0);
  }
  const { revision, answer, status, next, workReview, followUp } =
    await Bun.stdin.json();
  if (revision !== job.revision)
    throw Error("Stale revision. Run resume again.");
  const saved = await fetch(`${base}/publish?compact=1`, {
    method: "POST",
    headers: { "X-Plane": "1", "Content-Type": "application/json" },
    body: JSON.stringify({
      threadId: job.threadId,
      revision,
      target: job.topic,
      finishToken: token,
      workReview,
      followUp,
      result: {
        answer,
        topics: [],
        brief: { phase: job.phase || "", status, next },
      },
    }),
  });
  const data = await saved.json();
  if (!saved.ok) throw Error(data.error);
  console.log(
    `Saved r${data.revision}. ${data.followUp ? "Next task scheduled." : "Review saved."}`,
  );
  process.exit(0);
}
if (!["read", "publish"].includes(command) || !threadId) {
  console.error(
    "Usage: plane-agent read|publish THREAD_ID (publish reads JSON from stdin)",
  );
  process.exit(1);
}
const params = new URLSearchParams({ thread: threadId });
for (const arg of process.argv.slice(4)) {
  const [key, ...parts] = arg.split("=");
  if (["topic", "history", "since", "before"].includes(key))
    params.set(key, parts.join("=") || "1");
}
const res =
  command === "read"
    ? await fetch(
        `${base}/${process.argv.includes("--full") ? "map" : "context"}?${params}`,
      )
    : await fetch(`${base}/publish?compact=1`, {
        method: "POST",
        headers: { "X-Plane": "1", "Content-Type": "application/json" },
        body: JSON.stringify({ ...(await Bun.stdin.json()), threadId }),
      });
const data = await res.json();
if (!res.ok) {
  console.error(data.error);
  process.exit(1);
}
console.log(
  JSON.stringify(
    command === "read"
      ? data
      : { revision: data.revision, topics: data.topics.length },
  ),
);
