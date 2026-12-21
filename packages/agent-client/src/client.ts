import {
  publishRequest,
  type Publish,
  savedRevision,
  continuationBrief,
  responseError,
} from "@plane/protocol";

type Report = Pick<Publish, "revision" | "workReview" | "followUp"> & {
  answer: string;
  status: string;
  next: string;
};
export function agentClient(port: number) {
  const base = `http://127.0.0.1:${port}/api`;
  async function save(payload: unknown) {
    const res = await fetch(`${base}/publish?compact=1`, {
      method: "POST",
      headers: { "X-Plane": "1", "Content-Type": "application/json" },
      body: JSON.stringify(publishRequest(payload)),
    });
    if (!res.ok)
      return { ok: false as const, error: responseError(await res.json()) };
    const value = savedRevision(await res.json());
    return { ok: true as const, value };
  }
  return {
    async read(params: URLSearchParams, full = false) {
      const res = await fetch(`${base}/${full ? "map" : "context"}?${params}`);
      if (!res.ok)
        return { ok: false as const, error: responseError(await res.json()) };
      const value: unknown = await res.json();
      return { ok: true as const, value };
    },
    async publish(threadId: string, report: Record<string, unknown>) {
      const result = await save({ ...report, threadId });
      if (!result.ok) return result;
      const { revision, topics } = result.value;
      return { ok: true as const, value: { revision, topics } };
    },
    async resume(token: string) {
      const res = await fetch(
        `${base}/context?${new URLSearchParams({ continuation: token })}`,
      );
      const job = res.ok ? continuationBrief(await res.json()) : null;
      if (!job) return null;
      const { threadId, ...brief } = job;
      return {
        brief,
        async finish({
          revision,
          answer,
          status,
          next,
          workReview,
          followUp,
        }: Report) {
          if (revision !== brief.revision)
            throw Error("Stale revision. Run resume again.");
          const result = await save({
            threadId,
            revision,
            target: brief.topic,
            finishToken: token,
            workReview,
            followUp,
            result: {
              answer,
              topics: [],
              brief: { phase: brief.phase || "", status, next },
            },
          });
          if (!result.ok) throw Error(result.error);
          return result.value;
        },
      };
    },
  };
}
