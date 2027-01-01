import { createHash } from "node:crypto";

export const contentRevision = (text: string) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;

let version = 0;
export const changes = () => version;
export const refreshBooks = () => ++version;
