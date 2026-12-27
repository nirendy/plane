#!/usr/bin/env bun
import { outline } from "@plane/application/outline";
import { savedPath, watch } from "@plane/local/marks";
import { exchange } from "./agent";

const usage = `plane shows the project and path of this T3 conversation. The path updates itself after each reply.
plane watch keeps the paths of this computer up to date.`;

const [verb, ...rest] = process.argv.slice(2);
try {
  if (["read", "publish", "resume", "finish"].includes(verb))
    await exchange([verb, ...rest]);
  else if (verb === "watch") await watch();
  else if (["help", "-h", "--help"].includes(verb)) console.log(usage);
  else if (verb) {
    console.log(`Unknown command: ${verb}\n${usage}`);
    process.exitCode = 2;
  } else {
    const thread = process.env.T3CODE_THREAD_ID;
    if (!thread) throw Error("Run this inside a T3 conversation.");
    const s = savedPath(thread);
    console.log(
      s
        ? `Project: ${s.group || "none"}\n${outline(s).join("\n")}`
        : "No path yet. It appears after the first reply.",
    );
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
