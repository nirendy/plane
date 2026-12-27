import { agentClient } from "@plane/agent-client";
export async function exchange([command, threadId, ...rest]: string[]) {
  const client = agentClient(Number(process.env.PLANE_PORT || 47371));
  if (command === "resume" || command === "finish") {
    const token = threadId;
    if (!token) throw Error("Expected continuation token.");
    const job = await client.resume(token);
    if (!job) {
      console.log("Stop: task inactive, blocked or stale.");
      process.exit(command === "resume" ? 0 : 1);
    }
    if (command === "resume") {
      const { brief } = job;
      console.log(JSON.stringify(brief));
      console.log(
        `Existing permissions only. Recheck resume at safe points. Report in Plane, not chat: plane finish ${token} via stdin {revision,answer,status,next${brief.review ? ",workReview:[{topic,state:verified|waiting|blocked,reason}] for each review ID, or followUp:{topic,task} if work remains" : ""}}.`,
      );
      process.exit(0);
    }
    const data = await job.finish(await Bun.stdin.json());
    console.log(
      `Saved r${data.revision}. ${data.followUp ? "Next task scheduled." : "Review saved."}`,
    );
    process.exit(0);
  }
  if (!["read", "publish"].includes(command) || !threadId) {
    console.error(
      "Usage: plane read|publish THREAD_ID (publish reads JSON from stdin)",
    );
    process.exit(1);
  }
  const params = new URLSearchParams({ thread: threadId });
  for (const arg of rest) {
    const [key, ...parts] = arg.split("=");
    if (["topic", "history", "since", "before"].includes(key))
      params.set(key, parts.join("=") || "1");
  }
  const response =
    command === "read"
      ? await client.read(params, rest.includes("--full"))
      : await client.publish(threadId, await Bun.stdin.json());
  if (!response.ok) {
    console.error(response.error);
    process.exit(1);
  }
  console.log(JSON.stringify(response.value));
}
