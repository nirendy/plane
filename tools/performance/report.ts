import { tree, moves } from "@plane/ui/navigation";
import { context } from "@plane/application/checkpoints";
import { newSession } from "@plane/domain/topics";
function fixture(count: number) {
  const session = newSession("fixture", "Plan an event", "benchmark", "sample");
  const [root] = session.topics;
  for (let i = 1; i < count; i++) {
    const parent = session.topics[Math.floor((i - 1) / 4)];
    session.topics.push({
      ...root,
      id: `q${i}`,
      parent: parent.id,
      question: `Question ${i}`,
      state: i % 9 ? "open" : "parked",
    });
  }
  return session;
}
function median(run: () => unknown) {
  for (let i = 0; i < 5; i++) run();
  const times = [];
  for (let i = 0; i < 21; i++) {
    const start = performance.now();
    run();
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[10].toFixed(3);
}
console.log(
  "| Topics | Tree + moves (ms) | Scoped read (ms) | Scoped bytes |\n| ---: | ---: | ---: | ---: |",
);
for (const count of [100, 1000, 5000]) {
  const session = fixture(count);
  const params = new URLSearchParams({ topic: session.topics.at(-1)!.id });
  const read = () => JSON.stringify(context(session, params));
  console.log(
    `| ${count} | ${median(() => moves(session, tree(session)))} | ${median(read)} | ${Buffer.byteLength(read())} |`,
  );
}
